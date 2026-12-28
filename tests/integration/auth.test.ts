// @vitest-environment node
import { and, eq, ne, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '../../src/db/schema';
import {
  account,
  auditLog,
  authRateLimit,
  invitation,
  passwordReset,
  session,
  user,
} from '../../src/db/schema';
import {
  acceptInvitation,
  createInvitation,
  createPasswordReset,
  findInvitationEmail,
  findPasswordResetEmail,
  INVITATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  redeemPasswordReset,
  setPasswordFromLink,
} from '../../src/features/auth/server/links';
import { hashPassword, verifyPassword } from '../../src/features/auth/server/password';
import {
  clientNetwork,
  linkLimits,
  purgeExpiredLimits,
  refundAttempt,
  reserveAttempt,
  signInLimits,
} from '../../src/features/auth/server/rate-limit';
import { endSession, readSession } from '../../src/features/auth/server/session';
import { signIn } from '../../src/features/auth/server/sign-in';
import { trustDevice } from '../../src/features/auth/server/trusted-device';
import { setUserActive, setUserRole } from '../../src/features/auth/server/users';
import { createLocalD1 } from '../helpers/d1';

import type { Db } from '../../src/db';
import type { UserRole } from '../../src/db/enums';
import type { Actor } from '../../src/features/auth/server/audit';

vi.mock('../../src/features/auth/server/password', { spy: true });
// Every step crosses into workerd, and password hashing is slow on purpose.
vi.setConfig({ testTimeout: 60_000 });

const secret = 'integration-test-value-with-enough-length';
const origin = 'https://lumen.test';
const password = 'a long enough phrase';
const nextPassword = 'another long enough phrase';

let db: Db;
let d1: D1Database;
let dispose: () => Promise<void>;
let passwordHash: string;

async function addUser(id: string, role: UserRole = 'editor') {
  const now = new Date();
  const email = `${id}@example.com`;
  await db.batch([
    db.insert(user).values({ id, name: id, email, role, createdAt: now, updatedAt: now }),
    db.insert(account).values({
      id: `account-${id}`,
      accountId: id,
      providerId: 'credential',
      userId: id,
      password: passwordHash,
      createdAt: now,
      updatedAt: now,
    }),
  ]);
  return { id, email };
}

/** An admin with an open session, which every change they make must present. */
async function addAdmin(id: string) {
  const admin = await addUser(id, 'admin');
  return { ...admin, actor: await openSession(id) };
}

async function openSession(userId: string): Promise<Actor> {
  const [{ credentialVersion }] = await db.select().from(user).where(eq(user.id, userId));
  const now = new Date();
  const sessionId = crypto.randomUUID();
  await db.insert(session).values({
    id: sessionId,
    token: crypto.randomUUID(),
    userId,
    credentialVersion,
    expiresAt: new Date(now.getTime() + 60_000),
    createdAt: now,
    updatedAt: now,
  });
  return { userId, sessionId };
}

/** The cookie of a browser that has just proved this account. */
async function deviceCookieOf(userId: string) {
  const [{ credentialVersion }] = await db.select().from(user).where(eq(user.id, userId));
  let cookie = '';
  const jar = {
    get: () => undefined,
    set: (_name: string, written: string) => {
      cookie = written;
    },
  };
  trustDevice(jar, secret, { userId, credentialVersion, id: null }, true);
  return cookie;
}

function attempt(
  email: string,
  attemptPassword = password,
  network: string | null = '203.0.113.1',
  device: string | null = null
) {
  return signIn(
    { db, secret, origin, headers: new Headers(), network, device },
    { email, password: attemptPassword }
  );
}

async function signedInHeaders(email: string, attemptPassword = password) {
  const outcome = await attempt(email, attemptPassword);
  if (outcome.kind !== 'signed-in') throw new Error(`Expected a session, got ${outcome.kind}`);
  return new Headers({ cookie: outcome.setCookies.map((value) => value.split(';')[0]).join('; ') });
}

const current = (headers: Headers) => readSession({ db, secret, origin }, headers);
const signOut = (headers: Headers) => endSession({ db, secret, origin }, headers);
const auditActions = async () =>
  (await db.select({ action: auditLog.action }).from(auditLog)).map(({ action }) => action);

beforeAll(async () => {
  ({ d1, db, dispose } = await createLocalD1());
  passwordHash = await hashPassword(password);
}, 60_000);

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await db.batch([
    db.delete(invitation),
    db.delete(passwordReset),
    db.delete(user),
    db.delete(auditLog),
    db.delete(authRateLimit),
  ]);
});

describe('sign-in', () => {
  it('opens an eight-hour session with a host-only cookie and records it', async () => {
    const { id, email } = await addUser('ana');
    const outcome = await attempt(email);

    expect(outcome.kind).toBe('signed-in');
    const cookie = outcome.kind === 'signed-in' ? outcome.setCookies.join('\n') : '';
    expect(cookie).toMatch(/^__Host-lumen\.session=/);
    expect(cookie).toContain('Max-Age=28800');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Domain');

    const [row] = await db.select().from(session);
    expect(row).toMatchObject({ userId: id, ipAddress: null, userAgent: null });
    expect(await auditActions()).toEqual(['auth.sign_in']);
  });

  it('answers the same for a wrong password, an unknown address and an inactive account', async () => {
    const { email } = await addUser('ana');
    const inactive = await addUser('ben');
    await db.update(user).set({ active: false }).where(eq(user.id, inactive.id));

    expect(await attempt(email, 'not the password')).toEqual({ kind: 'rejected' });
    expect(await attempt('nobody@example.com')).toEqual({ kind: 'rejected' });
    expect(await attempt(inactive.email)).toEqual({ kind: 'rejected' });
    expect(await db.select().from(session)).toEqual([]);
  });

  it('does the same password work whether or not the account exists or is active', async () => {
    const { email } = await addUser('ana');
    const inactive = await addUser('ben');
    await db.update(user).set({ active: false }).where(eq(user.id, inactive.id));
    for (const address of [email, inactive.email, 'nobody@example.com']) {
      vi.mocked(hashPassword).mockClear();
      vi.mocked(verifyPassword).mockClear();
      await attempt(address, 'not the password');
      const calls =
        vi.mocked(hashPassword).mock.calls.length + vi.mocked(verifyPassword).mock.calls.length;
      expect(calls).toBe(1);
    }
  });

  it('runs the same queries for an unknown address as for a wrong password', async () => {
    const { email } = await addUser('ana');
    const inactive = await addUser('ben');
    await db.update(user).set({ active: false }).where(eq(user.id, inactive.id));
    await addUser('cleo');
    const queries: string[] = [];
    const logged = drizzle(d1, { schema, logger: { logQuery: (query) => queries.push(query) } });
    // A cookie that belongs to somebody else says nothing about the address either.
    const device = await deviceCookieOf('cleo');
    const queriesFor = async (address: string) => {
      queries.length = 0;
      const outcome = await signIn(
        {
          db: logged,
          secret,
          origin,
          headers: new Headers(),
          network: '192.0.2.9',
          device,
        },
        { email: address, password: 'not the password' }
      );
      expect(outcome).toEqual({ kind: 'rejected' });
      return [...queries].sort();
    };
    const known = await queriesFor(email);
    expect(await queriesFor('nobody@example.com')).toEqual(known);
    expect(await queriesFor(inactive.email)).toEqual(known);
  });

  it('never writes the attempted address or password anywhere', async () => {
    await attempt('nobody@example.com', 'some secret phrase');
    const stored = JSON.stringify([
      await db.select().from(auditLog),
      await db.select().from(authRateLimit),
    ]);
    expect(stored).not.toContain('nobody');
    expect(stored).not.toContain('some secret phrase');
    expect(stored).not.toContain('203.0.113.1');
  });
});

describe('sessions', () => {
  it('reads role and activation from D1 on every request', async () => {
    const { id, email } = await addUser('ana');
    const headers = await signedInHeaders(email);
    expect((await current(headers))?.user.role).toBe('editor');

    await db.update(user).set({ role: 'translator' }).where(eq(user.id, id));
    expect((await current(headers))?.user.role).toBe('translator');

    await db.update(user).set({ active: false }).where(eq(user.id, id));
    expect(await current(headers)).toBeNull();
  });

  it('ends the session on sign-out and audits it once, however often it is sent', async () => {
    const { email } = await addUser('ana');
    const headers = await signedInHeaders(email);
    await Promise.all([signOut(headers), signOut(headers)]);
    await signOut(headers);
    await signOut(new Headers());
    expect(await db.select().from(session)).toEqual([]);
    expect(await current(headers)).toBeNull();
    expect((await auditActions()).filter((a) => a === 'auth.sign_out')).toHaveLength(1);
  });

  it('reports a sign-out that D1 could not store, and succeeds on the next try', async () => {
    const { id, email } = await addUser('ana');
    const headers = await signedInHeaders(email);
    await db.run(sql`CREATE TRIGGER fail_delete BEFORE DELETE ON session
      BEGIN SELECT RAISE(ABORT, 'unavailable'); END`);
    try {
      await expect(signOut(headers)).rejects.toThrow();
    } finally {
      await db.run(sql`DROP TRIGGER fail_delete`);
    }
    expect((await current(headers))?.user.id).toBe(id);
    expect(await auditActions()).toEqual(['auth.sign_in']);

    await signOut(headers);
    expect(await current(headers)).toBeNull();
    expect(await auditActions()).toEqual(['auth.sign_in', 'auth.sign_out']);
  });

  it('renews after an hour and refuses an expired or tampered session', async () => {
    const { email } = await addUser('ana');
    const headers = await signedInHeaders(email);
    expect((await current(headers))?.setCookies).toEqual([]);

    const sixHours = new Date(Date.now() + 6 * 60 * 60 * 1000);
    await db.update(session).set({ expiresAt: sixHours });
    expect((await current(headers))?.setCookies.join()).toContain('Max-Age=28800');
    const [renewed] = await db.select().from(session);
    expect(renewed.expiresAt.getTime()).toBeGreaterThan(sixHours.getTime());

    const tampered = new Headers({ cookie: `${headers.get('cookie')?.slice(0, -4)}AAAA` });
    expect(await current(tampered)).toBeNull();

    await db.update(session).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(await current(headers)).toBeNull();
  });

  it('keeps sessions void after deactivating and reactivating an account', async () => {
    const admin = await addAdmin('admin');
    const { id, email } = await addUser('ana');
    const headers = await signedInHeaders(email);
    const [open] = await db.select().from(session).where(eq(session.userId, id));

    await setUserActive(db, admin.actor, id, false);
    expect(await current(headers)).toBeNull();
    await setUserActive(db, admin.actor, id, true);
    // A session written by a sign-in that was already under way when the account was closed.
    await db.insert(session).values(open);
    expect(await current(headers)).toBeNull();
    expect((await current(await signedInHeaders(email)))?.user.id).toBe(id);
  });
});

describe('invitations', () => {
  const invite = { email: 'new@example.com', name: 'New Person', role: 'editor' as const };

  it('creates exactly one account when two requests use the same link at once', async () => {
    const admin = await addAdmin('admin');
    const link = await createInvitation(db, admin.actor, invite);
    const token = link?.token ?? '';

    const results = await Promise.all([
      acceptInvitation(db, { token, password }, hashPassword),
      acceptInvitation(db, { token, password: nextPassword }, hashPassword),
    ]);

    const created = await db.select().from(user).where(eq(user.email, invite.email));
    expect(created).toHaveLength(1);
    expect(results.filter(Boolean)).toEqual([{ userId: created[0].id, credentialVersion: 1 }]);
    expect(created[0]).toMatchObject({ role: 'editor', active: true, credentialVersion: 1 });
    expect(await db.select().from(account).where(eq(account.userId, created[0].id))).toHaveLength(
      1
    );
    const winner = results[0] ? password : nextPassword;
    const loser = results[0] ? nextPassword : password;
    expect((await attempt(invite.email, loser)).kind).toBe('rejected');
    expect((await attempt(invite.email, winner)).kind).toBe('signed-in');
    expect((await auditActions()).filter((a) => a === 'auth.invitation_used')).toHaveLength(1);
  });

  it('stores only the hash, and refuses used, expired, replaced and wrong-purpose links', async () => {
    const admin = await addAdmin('admin');
    const first = await createInvitation(db, admin.actor, invite);
    const second = await createInvitation(db, admin.actor, invite);
    const token = second?.token ?? '';
    expect(JSON.stringify(await db.select().from(invitation))).not.toContain(token);

    expect(await findInvitationEmail(db, first?.token ?? '')).toBeNull();
    expect(await findInvitationEmail(db, token, Date.now() + INVITATION_TTL_MS)).toBeNull();
    expect(await findPasswordResetEmail(db, token)).toBeNull();
    expect(await redeemPasswordReset(db, { token, password }, hashPassword)).toBeNull();

    expect(await findInvitationEmail(db, token)).toBe(invite.email);
    expect(await acceptInvitation(db, { token, password }, hashPassword)).not.toBeNull();
    expect(await acceptInvitation(db, { token, password }, hashPassword)).toBeNull();
    expect(await createInvitation(db, admin.actor, invite)).toBeNull();
  });

  it('refuses a link that expires or loses its admin while the password is being hashed', async () => {
    const admin = await addAdmin('admin');
    const link = await createInvitation(db, admin.actor, invite);
    const token = link?.token ?? '';

    let now = Date.now();
    const slowHash = (value: string) => {
      now += INVITATION_TTL_MS;
      return hashPassword(value);
    };
    expect(await acceptInvitation(db, { token, password }, slowHash, () => now)).toBeNull();

    const demotingHash = async (value: string) => {
      await db.update(user).set({ role: 'editor' }).where(eq(user.id, admin.id));
      return hashPassword(value);
    };
    expect(await acceptInvitation(db, { token, password }, demotingHash)).toBeNull();
    expect(await db.select().from(user).where(eq(user.email, invite.email))).toEqual([]);
  });

  it('rolls back completely when the address already got an account', async () => {
    const admin = await addAdmin('admin');
    const link = await createInvitation(db, admin.actor, { ...invite, email: 'ana@example.com' });
    await addUser('ana');

    const token = link?.token ?? '';
    expect(await acceptInvitation(db, { token, password: nextPassword }, hashPassword)).toBeNull();
    const [row] = await db.select().from(invitation);
    expect(row).toMatchObject({ usedAt: null, claimId: null });
    expect((await attempt('ana@example.com')).kind).toBe('signed-in');
  });
});

describe('password resets', () => {
  it('lets one of two concurrent uses win and signs the user out everywhere', async () => {
    const admin = await addAdmin('admin');
    const ana = await addUser('ana');
    const headers = await signedInHeaders(ana.email);
    const adminHeaders = await signedInHeaders(admin.email);
    const link = await createPasswordReset(db, admin.actor, ana.id);
    const token = link?.token ?? '';

    const results = await Promise.all([
      redeemPasswordReset(db, { token, password: nextPassword }, hashPassword),
      redeemPasswordReset(db, { token, password: nextPassword }, hashPassword),
    ]);

    expect(results.filter(Boolean)).toEqual([{ userId: ana.id, credentialVersion: 2 }]);
    expect(await current(headers)).toBeNull();
    expect((await current(adminHeaders))?.user.id).toBe(admin.id);
    expect(await db.select().from(session).where(eq(session.userId, ana.id))).toEqual([]);
    expect((await attempt(ana.email)).kind).toBe('rejected');
    expect((await attempt(ana.email, nextPassword)).kind).toBe('signed-in');
    const [row] = await db.select().from(user).where(eq(user.id, ana.id));
    expect(row.credentialVersion).toBe(2);
  });

  it('voids the session of a sign-in that was under way during the reset', async () => {
    const admin = await addAdmin('admin');
    const ana = await addUser('ana');
    const link = await createPasswordReset(db, admin.actor, ana.id);
    const headers = await signedInHeaders(ana.email);
    const [stale] = await db.select().from(session).where(eq(session.userId, ana.id));
    await redeemPasswordReset(
      db,
      { token: link?.token ?? '', password: nextPassword },
      hashPassword
    );
    // The old password was verified first, but its session row lands after the reset commits.
    await db.insert(session).values(stale);
    expect(await current(headers)).toBeNull();
  });

  it('never leaves a usable old-password session when both run together', async () => {
    const admin = await addAdmin('admin');
    const ana = await addUser('ana');
    for (let round = 0; round < 4; round += 1) {
      const oldPassword = round % 2 === 0 ? password : nextPassword;
      const newPassword = round % 2 === 0 ? nextPassword : password;
      const link = await createPasswordReset(db, admin.actor, ana.id);
      const [outcome] = await Promise.all([
        attempt(ana.email, oldPassword),
        redeemPasswordReset(db, { token: link?.token ?? '', password: newPassword }, hashPassword),
      ]);
      const cookie =
        outcome.kind === 'signed-in'
          ? outcome.setCookies.map((value) => value.split(';')[0]).join('; ')
          : '';
      expect(await current(new Headers({ cookie }))).toBeNull();
    }
  });

  it('refuses expired, replaced, wrong-purpose, removed-admin and inactive-user links', async () => {
    const admin = await addAdmin('admin');
    const ana = await addUser('ana');
    const first = await createPasswordReset(db, admin.actor, ana.id);
    const second = await createPasswordReset(db, admin.actor, ana.id);
    const token = second?.token ?? '';

    expect(await findPasswordResetEmail(db, first?.token ?? '')).toBeNull();
    expect(await findPasswordResetEmail(db, token, Date.now() + PASSWORD_RESET_TTL_MS)).toBeNull();
    expect(await acceptInvitation(db, { token, password }, hashPassword)).toBeNull();
    expect(await findPasswordResetEmail(db, token)).toBe(ana.email);

    await setUserActive(db, admin.actor, ana.id, false);
    expect(await findPasswordResetEmail(db, token)).toBeNull();
    expect(await createPasswordReset(db, admin.actor, ana.id)).toBeNull();
    await setUserActive(db, admin.actor, ana.id, true);

    const third = await createPasswordReset(db, admin.actor, ana.id);
    await setUserActive(db, admin.actor, admin.id, false);
    expect(
      await redeemPasswordReset(db, { token: third?.token ?? '', password }, hashPassword)
    ).toBeNull();
  });
});

describe('admin changes', () => {
  const invite = { email: 'new@example.com', name: 'New Person', role: 'editor' as const };
  const everything = async () => ({
    invitations: await db.select().from(invitation),
    resets: await db.select().from(passwordReset),
    audit: await db.select().from(auditLog),
  });

  /** Links old enough for the clean-up that comes with creating a new one. */
  async function addForgottenLinks(createdBy: string, userId: string) {
    const expiresAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const link = { createdBy, issuerVersion: 1, createdAt: expiresAt, expiresAt };
    await db.batch([
      db
        .insert(invitation)
        .values({ ...link, ...invite, id: 'old', tokenHash: 'old', email: 'old@example.com' }),
      db
        .insert(passwordReset)
        .values({ ...link, id: 'old', tokenHash: 'old', userId, targetVersion: 1 }),
    ]);
  }
  const forgottenLinks = async () => [
    ...(await db.select().from(invitation).where(eq(invitation.id, 'old'))),
    ...(await db.select().from(passwordReset).where(eq(passwordReset.id, 'old'))),
  ];

  it('remove links that expired a month ago when a new one is created', async () => {
    const admin = await addAdmin('admin');
    const ana = await addUser('ana');
    await addForgottenLinks(admin.id, ana.id);
    await createInvitation(db, admin.actor, invite);
    expect(await forgottenLinks()).toHaveLength(1);
    await createPasswordReset(db, admin.actor, ana.id);
    expect(await forgottenLinks()).toEqual([]);
  });

  // Each one commits after the action has checked the session and before it writes.
  const lostAccess: Array<[string, (admin: Actor, boss: Actor) => Promise<unknown>]> = [
    ['signed out', (admin) => db.delete(session).where(eq(session.id, admin.sessionId))],
    [
      'reset their password',
      async (admin, boss) => {
        const link = await createPasswordReset(db, boss, admin.userId);
        return redeemPasswordReset(db, { token: link?.token ?? '', password }, hashPassword);
      },
    ],
    ['was demoted', (admin, boss) => setUserRole(db, boss, admin.userId, 'editor')],
    ['was deactivated', (admin, boss) => setUserActive(db, boss, admin.userId, false)],
    [
      'has an expired session',
      (admin) =>
        db
          .update(session)
          .set({ expiresAt: new Date(Date.now() - 1) })
          .where(eq(session.id, admin.sessionId)),
    ],
  ];

  it.each(lostAccess)('change nothing once the admin %s', async (_case, loseAccess) => {
    const boss = await addAdmin('boss');
    const admin = await addUser('admin', 'admin');
    const ana = await addUser('ana');
    const checked = await current(await signedInHeaders(admin.email));
    if (!checked) throw new Error('Expected a session');
    const pendingInvitation = await createInvitation(db, boss.actor, invite);
    const pendingReset = await createPasswordReset(db, boss.actor, ana.id);

    await loseAccess(checked.actor, boss.actor);
    await addForgottenLinks(boss.id, ana.id);
    const before = await everything();

    expect(await createInvitation(db, checked.actor, invite)).toBeNull();
    expect(await createPasswordReset(db, checked.actor, ana.id)).toBeNull();
    expect(await setUserActive(db, checked.actor, ana.id, false)).toBe(false);
    expect(await setUserRole(db, checked.actor, ana.id, 'admin')).toBe(false);

    expect(await everything()).toEqual(before);
    expect(await findInvitationEmail(db, pendingInvitation?.token ?? '')).toBe(invite.email);
    expect(await findPasswordResetEmail(db, pendingReset?.token ?? '')).toBe(ana.email);
  });

  it('refuse a session that is not the named admin’s', async () => {
    const admin = await addAdmin('admin');
    await addUser('ana');
    const other = await openSession('ana');
    const mixed = { userId: admin.id, sessionId: other.sessionId };
    expect(await createInvitation(db, mixed, invite)).toBeNull();
    expect(await createInvitation(db, other, invite)).toBeNull();
    expect(await auditActions()).toEqual([]);
  });

  it('keep the pending link when the address or the user stops being eligible', async () => {
    const admin = await addAdmin('admin');
    const ana = await addUser('ana');
    await createInvitation(db, admin.actor, { ...invite, email: 'ben@example.com' });
    await createPasswordReset(db, admin.actor, ana.id);
    await addUser('ben');
    // A bare update, so that only the check at the time of writing can notice it.
    await db.update(user).set({ active: false }).where(eq(user.id, ana.id));
    await addForgottenLinks(admin.id, ana.id);
    const before = await everything();

    expect(
      await createInvitation(db, admin.actor, { ...invite, email: 'ben@example.com' })
    ).toBeNull();
    expect(await createPasswordReset(db, admin.actor, ana.id)).toBeNull();
    expect(await everything()).toEqual(before);
  });

  it('act and leave a record only when something really changes', async () => {
    const admin = await addAdmin('admin');
    const ana = await addUser('ana');
    const headers = await signedInHeaders(ana.email);
    await db.delete(auditLog);

    expect(await setUserActive(db, admin.actor, ana.id, true)).toBe(false);
    expect(await setUserRole(db, admin.actor, ana.id, 'editor')).toBe(false);
    expect(await setUserActive(db, admin.actor, 'nobody', false)).toBe(false);
    expect((await current(headers))?.user.id).toBe(ana.id);
    expect(await auditActions()).toEqual([]);

    const twice = [1, 2].map(() => setUserActive(db, admin.actor, ana.id, false));
    expect((await Promise.all(twice)).filter(Boolean)).toHaveLength(1);
    expect(await auditActions()).toEqual(['auth.user_deactivated']);
    const [row] = await db.select().from(user).where(eq(user.id, ana.id));
    expect(row).toMatchObject({ active: false, credentialVersion: 2 });
  });

  it.each([
    [
      'demoted and promoted again',
      async (id: string, boss: Actor) => {
        await setUserRole(db, boss, id, 'editor');
        await setUserRole(db, boss, id, 'admin');
      },
    ],
    [
      'deactivated and reactivated',
      async (id: string, boss: Actor) => {
        await setUserActive(db, boss, id, false);
        await setUserActive(db, boss, id, true);
      },
    ],
    [
      'given a new password',
      async (id: string, boss: Actor) => {
        const link = await createPasswordReset(db, boss, id);
        await redeemPasswordReset(db, { token: link?.token ?? '', password }, hashPassword);
      },
    ],
  ])('end the links of an admin who is %s', async (_case, change) => {
    const boss = await addAdmin('boss');
    const admin = await addAdmin('admin');
    const ana = await addUser('ana');
    const invited = await createInvitation(db, admin.actor, invite);
    const reset = await createPasswordReset(db, admin.actor, ana.id);
    await change(admin.id, boss.actor);

    const [row] = await db.select().from(user).where(eq(user.id, admin.id));
    expect(row).toMatchObject({ active: true, role: 'admin' });
    const spent = [
      await acceptInvitation(db, { token: invited?.token ?? '', password }, hashPassword),
      await redeemPasswordReset(db, { token: reset?.token ?? '', password }, hashPassword),
    ];
    expect(spent).toEqual([null, null]);
  });

  it('end the resets of a user who is deactivated, even after reactivation', async () => {
    const admin = await addAdmin('admin');
    const ana = await addUser('ana');
    const reset = await createPasswordReset(db, admin.actor, ana.id);
    await setUserActive(db, admin.actor, ana.id, false);
    await setUserActive(db, admin.actor, ana.id, true);
    expect(await findPasswordResetEmail(db, reset?.token ?? '')).toBeNull();
  });
});

describe('attempt limits', () => {
  const changes: Array<[string, (admin: Actor, id: string) => Promise<unknown>]> = [
    [
      'a reset',
      async (admin, id) => {
        const link = await createPasswordReset(db, admin, id);
        return redeemPasswordReset(db, { token: link?.token ?? '', password }, hashPassword);
      },
    ],
    [
      'a deactivation',
      async (admin, id) => {
        await setUserActive(db, admin, id, false);
        return setUserActive(db, admin, id, true);
      },
    ],
    ['a role change', (admin, id) => setUserRole(db, admin, id, 'translator')],
  ];

  it.each(changes)('return known browsers to the shared limits after %s', async (_case, change) => {
    const admin = await addAdmin('admin');
    const { id, email } = await addUser('ana');
    const old = await deviceCookieOf(id);
    for (let index = 0; index < 9; index += 1) await attempt(email, 'wrong');
    expect((await attempt(email, password, undefined, old)).kind).toBe('signed-in');

    await change(admin.actor, id);
    expect((await attempt(email, password, undefined, old)).kind).toBe('limited');
    const fresh = await deviceCookieOf(id);
    expect((await attempt(email, password, undefined, fresh)).kind).toBe('signed-in');
  });

  it('trust a browser at the version its password proved, not at a newer one', async () => {
    const admin = await addAdmin('admin');
    const { id, email } = await addUser('ana');
    // The reset commits while the old password is being checked.
    vi.mocked(verifyPassword).mockImplementationOnce(async () => {
      const link = await createPasswordReset(db, admin.actor, id);
      const input = { token: link?.token ?? '', password: nextPassword };
      await redeemPasswordReset(db, input, hashPassword);
      return true;
    });
    const outcome = await attempt(email);
    expect(outcome).toMatchObject({ device: { userId: id, credentialVersion: 1 } });
  });

  it.each([['198.51.100.1'], [null]])(
    'let a known browser and a usable link through a saturated network (%s)',
    async (network) => {
      const admin = await addAdmin('admin');
      const ana = await addUser('ana');
      const reset = await createPasswordReset(db, admin.actor, ana.id);
      const guess = () =>
        setPasswordFromLink(
          { db, secret, network },
          'password-reset',
          { token: 'made-up', password: nextPassword },
          hashPassword
        );
      const signInLimit = signInLimits(secret, { email: '', network, deviceId: null }).slice(0, 1);
      for (let index = 0; index < 31; index += 1) await reserveAttempt(db, signInLimit);
      for (let index = 0; index < 20; index += 1)
        expect(await guess()).toEqual({ kind: 'invalid' });
      expect(await guess()).toEqual({ kind: 'limited' });
      expect((await attempt(ana.email, password, network)).kind).toBe('limited');

      expect((await attempt(ana.email, password, network, await deviceCookieOf(ana.id))).kind).toBe(
        'signed-in'
      );
      const saved = await setPasswordFromLink(
        { db, secret, network },
        'password-reset',
        { token: reset?.token ?? '', password: nextPassword },
        hashPassword
      );
      expect(saved).toEqual({
        kind: 'saved',
        account: { userId: ana.id, credentialVersion: 2 },
      });
      // Requests without an address never use up a real network's attempts, or the reverse.
      const elsewhere = network ? null : '198.51.100.1';
      expect((await attempt(ana.email, nextPassword, elsewhere)).kind).toBe('signed-in');
    }
  );

  it('still limit a known browser and a usable link on their own counters', async () => {
    const { id, email } = await addUser('ana');
    const device = await deviceCookieOf(id);
    for (let index = 0; index < 10; index += 1) await attempt(email, 'wrong', null, device);
    expect((await attempt(email, password, null, device)).kind).toBe('limited');
    expect(linkLimits(secret, { tokenHash: 'x', network: null })).toMatchObject([{ max: 10 }]);
  });

  it('stop writing to a full counter, and still remove expired rows', async () => {
    const { email } = await addUser('ana');
    const stale = { count: 1, resetAt: new Date(Date.now() - 1000) };
    for (let index = 0; index < 9; index += 1) await attempt(email, 'wrong');
    const counters = () =>
      db
        .select()
        .from(authRateLimit)
        .orderBy(authRateLimit.key)
        .where(ne(authRateLimit.key, 'old'));
    // The network counter is not full yet, so fill it: then nothing at all is left to write.
    for (let index = 0; index < 30; index += 1) await attempt(email, 'wrong');
    const full = await counters();
    await db.insert(authRateLimit).values({ key: 'old', ...stale });

    expect((await attempt(email)).kind).toBe('limited');
    expect(await counters()).toEqual(full);
    expect(await db.select().from(authRateLimit)).toEqual(expect.arrayContaining(full));
    expect(await db.select().from(authRateLimit)).toHaveLength(full.length);
    // One for the full pair counter and one for the full network counter.
    expect((await auditActions()).filter((a) => a === 'auth.sign_in_limited')).toHaveLength(2);
  });

  it('refund only in the window that counted the attempt', async () => {
    const limits = [{ key: 'window', max: 5 }];
    const start = Date.now();
    const first = await reserveAttempt(db, limits, start);
    const later = start + 15 * 60 * 1000;
    const second = await reserveAttempt(db, limits, later);
    const count = async () => (await db.select().from(authRateLimit))[0].count;

    await refundAttempt(db, first.allowed ? first.reservations : []);
    expect(await count()).toBe(1);
    await refundAttempt(db, second.allowed ? second.reservations : []);
    expect(await count()).toBe(0);
  });

  it('admits exactly the maximum under parallel requests', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () => reserveAttempt(db, [{ key: 'burst', max: 5 }]))
    );
    expect(results.filter(({ allowed }) => allowed)).toHaveLength(5);
    expect(results.filter((result) => !result.allowed && result.firstRefusal)).toHaveLength(1);
  });

  it('refuses the correct password after eight failures from one network, and audits it once', async () => {
    const { email } = await addUser('ana');
    for (let index = 0; index < 8; index += 1) await attempt(email, 'wrong password');
    expect(await attempt(email)).toEqual({ kind: 'limited' });
    expect(await attempt(email)).toEqual({ kind: 'limited' });
    expect((await auditActions()).filter((a) => a === 'auth.sign_in_limited')).toHaveLength(1);
    // Someone elsewhere is not affected.
    expect((await attempt(email, password, '198.51.100.7')).kind).toBe('signed-in');
  });

  it('keeps a known device able to sign in while the account counter is exhausted', async () => {
    const { id, email } = await addUser('ana');
    const limits = signInLimits(secret, { email, network: 'x', deviceId: null });
    const accountLimit = limits.slice(-1);
    for (let index = 0; index < 41; index += 1) await reserveAttempt(db, accountLimit);

    expect((await attempt(email)).kind).toBe('limited');
    expect((await attempt(email, password, '192.0.2.4', await deviceCookieOf(id))).kind).toBe(
      'signed-in'
    );
  });

  it('reopens after the window, refunds successes and purges old rows', async () => {
    const limits = [{ key: 'window', max: 1 }];
    const start = Date.now();
    expect((await reserveAttempt(db, limits, start)).allowed).toBe(true);
    expect((await reserveAttempt(db, limits, start)).allowed).toBe(false);
    const later = start + 15 * 60 * 1000;
    const reopened = await reserveAttempt(db, limits, later);
    await refundAttempt(db, reopened.allowed ? reopened.reservations : []);
    expect((await reserveAttempt(db, limits, later)).allowed).toBe(true);

    await purgeExpiredLimits(db, later);
    expect(await db.select().from(authRateLimit)).toHaveLength(1);
    await purgeExpiredLimits(db, later + 15 * 60 * 1000);
    expect(await db.select().from(authRateLimit)).toEqual([]);
  });

  it('counts IPv6 clients by their /64', () => {
    expect(clientNetwork('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2');
    expect(clientNetwork('2001:0db8:0001:0002:ffff:0:0:9')).toBe('2001:db8:1:2');
    expect(clientNetwork('2001:db8::1')).toBe('2001:db8:0:0');
    expect(clientNetwork('::ffff:192.0.2.1')).toBe('192.0.2.1');
    expect(clientNetwork('192.0.2.1')).toBe('192.0.2.1');
    expect(clientNetwork(null)).toBeNull();
  });
});

describe('schema', () => {
  it('rejects unknown roles and addresses that are not normalized', async () => {
    const now = new Date();
    const values = { name: 'x', createdAt: now, updatedAt: now };
    await expect(
      db.insert(user).values({ ...values, id: 'a', email: 'a@x.io', role: 'owner' as UserRole })
    ).rejects.toThrow();
    await expect(
      db.insert(user).values({ ...values, id: 'b', email: 'B@x.io', role: 'editor' })
    ).rejects.toThrow();
    expect(
      await db
        .select()
        .from(user)
        .where(and(eq(user.name, 'x')))
    ).toEqual([]);
  });
});
