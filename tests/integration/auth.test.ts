// @vitest-environment node
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  account,
  auditLog,
  authRateLimit,
  invitation,
  passwordReset,
  session,
  user,
} from '../../src/db/schema';
import { createAuth } from '../../src/features/auth/server/auth';
import {
  acceptInvitation,
  createInvitation,
  createPasswordReset,
  findInvitationEmail,
  findPasswordResetEmail,
  INVITATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  redeemPasswordReset,
} from '../../src/features/auth/server/links';
import { hashPassword, verifyPassword } from '../../src/features/auth/server/password';
import {
  clientNetwork,
  purgeExpiredLimits,
  refundAttempt,
  reserveAttempt,
  signInLimits,
} from '../../src/features/auth/server/rate-limit';
import { readSession } from '../../src/features/auth/server/session';
import { signIn } from '../../src/features/auth/server/sign-in';
import { setUserActive } from '../../src/features/auth/server/users';
import { createLocalD1 } from '../helpers/d1';

import type { Db } from '../../src/db';
import type { UserRole } from '../../src/db/enums';

vi.mock('../../src/features/auth/server/password', { spy: true });
// Every step crosses into workerd, and password hashing is slow on purpose.
vi.setConfig({ testTimeout: 60_000 });

const secret = 'integration-test-value-with-enough-length';
const origin = 'https://lumen.test';
const password = 'a long enough phrase';
const nextPassword = 'another long enough phrase';

let db: Db;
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

function attempt(email: string, attemptPassword = password, network = '203.0.113.1') {
  return signIn(
    { db, secret, origin, headers: new Headers(), network, deviceId: null },
    { email, password: attemptPassword }
  );
}

async function signedInHeaders(email: string, attemptPassword = password) {
  const outcome = await attempt(email, attemptPassword);
  if (outcome.kind !== 'signed-in') throw new Error(`Expected a session, got ${outcome.kind}`);
  return new Headers({ cookie: outcome.setCookies.map((value) => value.split(';')[0]).join('; ') });
}

const current = (headers: Headers) => readSession({ db, secret, origin }, headers);
const auditActions = async () =>
  (await db.select({ action: auditLog.action }).from(auditLog)).map(({ action }) => action);

beforeAll(async () => {
  ({ db, dispose } = await createLocalD1());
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

  it('ends the session on sign-out and clears the cookie with its own attributes', async () => {
    const { email } = await addUser('ana');
    const headers = await signedInHeaders(email);
    const result = await createAuth({ db, secret, origin }).api.signOut({
      headers,
      returnHeaders: true,
    });
    const cleared = result.headers
      .getSetCookie()
      .find((value) => value.startsWith('__Host-lumen.session='));
    expect(cleared).toMatch(/Max-Age=0/);
    expect(cleared).toMatch(/Secure/);
    expect(await db.select().from(session)).toEqual([]);
    expect(await current(headers)).toBeNull();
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
    const { id, email } = await addUser('ana');
    const headers = await signedInHeaders(email);
    const [open] = await db.select().from(session);

    await setUserActive(db, id, false, 'admin');
    expect(await current(headers)).toBeNull();
    await setUserActive(db, id, true, 'admin');
    // A session written by a sign-in that was already under way when the account was closed.
    await db.insert(session).values(open);
    expect(await current(headers)).toBeNull();
    expect((await current(await signedInHeaders(email)))?.user.id).toBe(id);
  });
});

describe('invitations', () => {
  const invite = { email: 'new@example.com', name: 'New Person', role: 'editor' as const };

  it('creates exactly one account when two requests use the same link at once', async () => {
    const admin = await addUser('admin', 'admin');
    const link = await createInvitation(db, invite, admin.id);
    const token = link?.token ?? '';

    const results = await Promise.all([
      acceptInvitation(db, { token, password }, hashPassword),
      acceptInvitation(db, { token, password: nextPassword }, hashPassword),
    ]);

    expect(results.filter(Boolean)).toEqual([invite.email]);
    const created = await db.select().from(user).where(eq(user.email, invite.email));
    expect(created).toHaveLength(1);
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
    const admin = await addUser('admin', 'admin');
    const first = await createInvitation(db, invite, admin.id);
    const second = await createInvitation(db, invite, admin.id);
    const token = second?.token ?? '';
    expect(JSON.stringify(await db.select().from(invitation))).not.toContain(token);

    expect(await findInvitationEmail(db, first?.token ?? '')).toBeNull();
    expect(await findInvitationEmail(db, token, Date.now() + INVITATION_TTL_MS)).toBeNull();
    expect(await findPasswordResetEmail(db, token)).toBeNull();
    expect(await redeemPasswordReset(db, { token, password }, hashPassword)).toBeNull();

    expect(await findInvitationEmail(db, token)).toBe(invite.email);
    expect(await acceptInvitation(db, { token, password }, hashPassword)).toBe(invite.email);
    expect(await acceptInvitation(db, { token, password }, hashPassword)).toBeNull();
    expect(await createInvitation(db, invite, admin.id)).toBeNull();
  });

  it('refuses a link that expires or loses its admin while the password is being hashed', async () => {
    const admin = await addUser('admin', 'admin');
    const link = await createInvitation(db, invite, admin.id);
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
    const admin = await addUser('admin', 'admin');
    const link = await createInvitation(db, { ...invite, email: 'ana@example.com' }, admin.id);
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
    const admin = await addUser('admin', 'admin');
    const ana = await addUser('ana');
    const headers = await signedInHeaders(ana.email);
    const adminHeaders = await signedInHeaders(admin.email);
    const link = await createPasswordReset(db, ana.id, admin.id);
    const token = link?.token ?? '';

    const results = await Promise.all([
      redeemPasswordReset(db, { token, password: nextPassword }, hashPassword),
      redeemPasswordReset(db, { token, password: nextPassword }, hashPassword),
    ]);

    expect(results.filter(Boolean)).toEqual([ana.email]);
    expect(await current(headers)).toBeNull();
    expect((await current(adminHeaders))?.user.id).toBe(admin.id);
    expect(await db.select().from(session).where(eq(session.userId, ana.id))).toEqual([]);
    expect((await attempt(ana.email)).kind).toBe('rejected');
    expect((await attempt(ana.email, nextPassword)).kind).toBe('signed-in');
    const [row] = await db.select().from(user).where(eq(user.id, ana.id));
    expect(row.credentialVersion).toBe(2);
  });

  it('voids the session of a sign-in that was under way during the reset', async () => {
    const admin = await addUser('admin', 'admin');
    const ana = await addUser('ana');
    const link = await createPasswordReset(db, ana.id, admin.id);
    const headers = await signedInHeaders(ana.email);
    const [stale] = await db.select().from(session);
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
    const admin = await addUser('admin', 'admin');
    const ana = await addUser('ana');
    for (let round = 0; round < 4; round += 1) {
      const oldPassword = round % 2 === 0 ? password : nextPassword;
      const newPassword = round % 2 === 0 ? nextPassword : password;
      const link = await createPasswordReset(db, ana.id, admin.id);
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
    const admin = await addUser('admin', 'admin');
    const ana = await addUser('ana');
    const first = await createPasswordReset(db, ana.id, admin.id);
    const second = await createPasswordReset(db, ana.id, admin.id);
    const token = second?.token ?? '';

    expect(await findPasswordResetEmail(db, first?.token ?? '')).toBeNull();
    expect(await findPasswordResetEmail(db, token, Date.now() + PASSWORD_RESET_TTL_MS)).toBeNull();
    expect(await acceptInvitation(db, { token, password }, hashPassword)).toBeNull();
    expect(await findPasswordResetEmail(db, token)).toBe(ana.email);

    await setUserActive(db, ana.id, false, admin.id);
    expect(await findPasswordResetEmail(db, token)).toBeNull();
    expect(await createPasswordReset(db, ana.id, admin.id)).toBeNull();
    await setUserActive(db, ana.id, true, admin.id);

    await setUserActive(db, admin.id, false, 'other');
    expect(await redeemPasswordReset(db, { token, password }, hashPassword)).toBeNull();
  });
});

describe('attempt limits', () => {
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
    const { email } = await addUser('ana');
    const limits = signInLimits(secret, { email, network: 'x', deviceId: null });
    const accountLimit = limits.slice(-1);
    for (let index = 0; index < 41; index += 1) await reserveAttempt(db, accountLimit);

    expect((await attempt(email)).kind).toBe('limited');
    const known = await signIn(
      { db, secret, origin, headers: new Headers(), network: '192.0.2.4', deviceId: 'known' },
      { email, password }
    );
    expect(known.kind).toBe('signed-in');
  });

  it('reopens after the window, refunds successes and purges old rows', async () => {
    const limits = [{ key: 'window', max: 1 }];
    const start = Date.now();
    expect((await reserveAttempt(db, limits, start)).allowed).toBe(true);
    expect((await reserveAttempt(db, limits, start)).allowed).toBe(false);
    const later = start + 15 * 60 * 1000;
    expect((await reserveAttempt(db, limits, later)).allowed).toBe(true);
    await refundAttempt(db, limits);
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
    expect(clientNetwork(null)).toBe('unknown');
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
