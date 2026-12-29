// @vitest-environment node
import { type ActionError, defineAction } from 'astro:actions';
import { env } from 'cloudflare:workers';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { server } from '@/actions';
import { defineCmsAction, permissionOf } from '@/actions/define-cms-action';
import { userRoles, type UserRole } from '@/db/enums';
import { auditLog, invitation, passwordReset, session, teamMember, user } from '@/db/schema';
import { publicActions } from '@/features/auth/server/access';
import { claimWithPermission, type Actor } from '@/features/auth/server/audit';
import { getCurrentSession } from '@/features/auth/server/request';
import { isReturning, rememberReturning } from '@/features/auth/server/returning';
import { can, permissions, type Permission } from '@/features/auth/shared/permissions';

import { createLocalD1 } from '../helpers/d1';

import type { Db } from '@/db';

vi.mock('@/features/auth/server/request', { spy: true });
vi.setConfig({ testTimeout: 60_000 });

const secret = 'integration-test-value-with-enough-length';
const origin = 'https://lumen.test';
let db: Db;
let dispose: () => Promise<void>;
const actors = {} as Record<UserRole, Actor>;

beforeAll(async () => {
  const local = await createLocalD1();
  ({ db, dispose } = local);
  env.DB = local.d1;
  env.BETTER_AUTH_SECRET = secret;
  const now = new Date();
  await db.insert(teamMember).values(
    ['mine', 'other'].map((id) => ({
      id,
      slug: id,
      discipline: 'art' as const,
      sortOrder: 0,
      status: 'draft' as const,
      createdAt: now,
      updatedAt: now,
    }))
  );
  for (const role of userRoles) {
    await db.insert(user).values({
      id: role,
      name: role,
      email: `${role}@example.com`,
      role,
      teamMemberId: 'mine',
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(session).values({
      id: `session-${role}`,
      token: `token-${role}`,
      userId: role,
      credentialVersion: 1,
      expiresAt: new Date(now.getTime() + 600_000),
      createdAt: now,
      updatedAt: now,
    });
    actors[role] = { userId: role, sessionId: `session-${role}` };
  }
}, 60_000);

afterAll(() => dispose());

/** Runs a protected action as a role, or as nobody. `meanwhile` happens after the first check. */
async function run(
  action: unknown,
  role: UserRole | null,
  input: unknown = {},
  meanwhile?: () => Promise<void>
) {
  const as = (current: UserRole) => ({
    user: { id: current, name: current, email: '', role: current, teamMemberId: 'mine' },
    actor: actors[role ?? current],
  });
  vi.mocked(getCurrentSession).mockReset();
  if (role && meanwhile) {
    vi.mocked(getCurrentSession).mockImplementationOnce(async () => {
      await meanwhile();
      return as(role);
    });
    const now = async () => (await db.select().from(user).where(eq(user.id, role)).get())!;
    vi.mocked(getCurrentSession).mockImplementation(async () => as((await now()).role));
  } else {
    vi.mocked(getCurrentSession).mockResolvedValue(role && as(role));
  }
  const context = {
    request: new Request(`${origin}/_actions/x`, { method: 'POST', headers: { origin } }),
    url: new URL(`${origin}/_actions/x`),
    params: {},
    cookies: {},
  };
  return (action as (input: unknown) => Promise<{ data?: unknown; error?: ActionError }>).call(
    // Astro recognizes an action context by this symbol.
    Object.assign(context, { [Symbol.for('astro.actionAPIContext')]: true }),
    input
  );
}

function leaves(tree: object, path: string[] = []): [string[], object][] {
  return Object.entries(tree).flatMap(([key, value]: [string, object]) =>
    typeof value === 'function'
      ? [[[...path, key], value] as [string[], object]]
      : leaves(value, [...path, key])
  );
}

/** Step by step, because a key with a dot in it would look like a public action once joined. */
const isPublic = (path: string[]) =>
  [...publicActions].some((name) => JSON.stringify(name.split('.')) === JSON.stringify(path));
const unprotected = (tree: object) =>
  leaves(tree)
    .filter(([path, action]) => !isPublic(path) && !permissionOf(action))
    .map(([path]) => path);

describe('every CMS action checks a permission', () => {
  const actions = leaves(server);
  const guarded = actions.filter(([, action]) => permissionOf(action));

  it('finds the actions, and a public one is never also protected', () => {
    expect(actions.length).toBeGreaterThanOrEqual(6);
    expect(guarded.length).toBeGreaterThanOrEqual(2);
    expect(guarded.filter(([path]) => isPublic(path))).toEqual([]);
    expect(actions.filter(([path]) => isPublic(path))).toHaveLength(publicActions.size);
  });

  it('has none without a check', () => {
    expect(unprotected(server)).toEqual([]);
  });

  it('would notice one', () => {
    const forgotten = defineAction({ handler: () => 'done' });
    expect(unprotected({ ...server, team: { remove: forgotten } })).toEqual([['team', 'remove']]);
    expect(unprotected({ ...server, 'auth.signIn': forgotten })).toEqual([['auth.signIn']]);
  });

  it('runs the handler only for the roles of the permission, for every permission', async () => {
    for (const permission of permissions) {
      const handler = vi.fn(async () => 'done');
      const resource = () => ({ locale: 'en', memberId: 'other' });
      const action = defineCmsAction({
        step: 'test',
        permission: permission as 'content.edit',
        input: z.object({}),
        resource: resource as () => { locale: 'en' },
        handler,
      });
      const nobody = await run(action, null);
      expect(nobody.error).toMatchObject({ code: 'UNAUTHORIZED' });
      for (const role of userRoles) {
        handler.mockClear();
        const allowed = can({ role, teamMemberId: 'mine' }, permission as 'profile.edit', {
          locale: 'en',
          memberId: 'other',
        });
        const outcome = await run(action, role);
        expect(outcome.error?.code, `${role} ${permission}`).toBe(
          allowed ? undefined : 'FORBIDDEN'
        );
        expect(handler).toHaveBeenCalledTimes(allowed ? 1 : 0);
      }
    }
  });

  it('refuses the real admin actions to everybody else, before writing', async () => {
    const inputs = {
      createInvitation: { email: 'new@example.com', name: 'New', role: 'editor' },
      createPasswordReset: { userId: 'editor' },
    } as const;
    for (const [name, input] of Object.entries(inputs)) {
      const action = server.auth[name as keyof typeof inputs];
      expect((await run(action, null, input)).error?.code).toBe('UNAUTHORIZED');
      for (const role of ['editor', 'translator', 'contributor'] as const)
        expect((await run(action, role, input)).error?.code).toBe('FORBIDDEN');
    }
    expect(await db.$count(invitation)).toBe(0);
    expect(await db.$count(passwordReset)).toBe(0);

    const { data } = await run(server.auth.createInvitation, 'admin', inputs.createInvitation);
    expect(data).toMatchObject({ url: expect.stringContaining('/cms/invite?token=') as string });
  });

  it('writes nothing when the actor loses the role after the first check', async () => {
    const admin = eq(user.id, 'admin');
    const written = async () =>
      Promise.all([invitation, passwordReset, auditLog].map((table) => db.$count(table)));
    const before = await written();
    try {
      for (const [action, input] of [
        [server.auth.createInvitation, { email: 'late@example.com', name: 'Late', role: 'editor' }],
        [server.auth.createPasswordReset, { userId: 'editor' }],
      ] as const) {
        await db.update(user).set({ role: 'admin' }).where(admin);
        // The first check still sees an admin; by the time of the batch the role is gone.
        const afterwards = async () => {
          await db.update(user).set({ role: 'editor' }).where(admin);
        };
        expect((await run(action, 'admin', input, afterwards)).error?.code).toBe('FORBIDDEN');
        expect(await written()).toEqual(before);
      }
    } finally {
      await db.update(user).set({ role: 'admin' }).where(admin);
    }
    const { data } = await run(server.auth.createPasswordReset, 'admin', { userId: 'editor' });
    expect(data).toMatchObject({ url: expect.stringContaining('/cms/reset?token=') as string });
  });

  it('reports a target that is not eligible as such, not as a lack of permission', async () => {
    const taken = { email: 'editor@example.com', name: 'Taken', role: 'editor' };
    const { error } = await run(server.auth.createInvitation, 'admin', taken);
    expect(error?.code).toBe('CONFLICT');
  });
});

describe('claimWithPermission', () => {
  const claimed = async (actor: Actor, permission: Permission, resource?: object) => {
    const claim = claimWithPermission(
      db,
      actor,
      { action: 'auth.user_activated', entityType: 'user', entityId: crypto.randomUUID() },
      sql`1`,
      permission as 'content.edit',
      resource as { locale: 'en' }
    );
    return (await claim.statement).length === 1;
  };

  it('decides in the database exactly what can() decides', async () => {
    const resources = (['en', 'es'] as const).flatMap((locale) =>
      ['mine', 'other'].map((memberId) => ({ locale, memberId }))
    );
    for (const permission of permissions)
      for (const role of userRoles)
        for (const resource of [...resources, undefined]) {
          const label = `${role} ${permission} ${JSON.stringify(resource)}`;
          const allowed = can(
            { role, teamMemberId: 'mine' },
            permission as 'profile.edit',
            resource as (typeof resources)[number]
          );
          expect([label, await claimed(actors[role], permission, resource)]).toEqual([
            label,
            allowed,
          ]);
        }
  });

  it('refuses a session that lost its role, account or time meanwhile', async () => {
    const editor = actors.editor;
    const set = (values: Partial<typeof user.$inferInsert>) =>
      db.update(user).set(values).where(eq(user.id, 'editor'));
    expect(await claimed(editor, 'content.publish')).toBe(true);

    await set({ role: 'contributor' });
    expect(await claimed(editor, 'content.publish')).toBe(false);
    await set({ role: 'editor', active: false });
    expect(await claimed(editor, 'content.publish')).toBe(false);
    await set({ active: true, credentialVersion: 2 });
    expect(await claimed(editor, 'content.publish')).toBe(false);
    await set({ credentialVersion: 1 });
    expect(await claimed(editor, 'content.publish')).toBe(true);

    await db
      .update(session)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(eq(session.id, editor.sessionId));
    const before = await db.$count(auditLog);
    expect(await claimed(editor, 'content.publish')).toBe(false);
    expect(await db.$count(auditLog)).toBe(before);
  });
});

describe('isReturning', () => {
  const now = Date.now();
  const cookieFor = (userId: string, key = secret) => {
    let cookie = '';
    const jar = {
      get: () => undefined,
      set: (_name: string, value: string) => {
        cookie = value;
      },
    };
    rememberReturning(jar, key, userId, true, now);
    return cookie;
  };
  const ask = (value: string | undefined, at = now, database = db) =>
    isReturning(
      { db: database, secret, secure: true },
      { get: () => (value === undefined ? undefined : { value }) },
      at
    );

  it('knows a person who signed in here, until the cookie ends', async () => {
    expect(await ask(cookieFor('translator'))).toBe(true);
    expect(await ask(cookieFor('translator'), now + 91 * 24 * 60 * 60 * 1000)).toBe(false);
  });

  it('refuses forged cookies without reading the database', async () => {
    const unreachable = new Proxy({} as Db, {
      get: () => {
        throw new Error('The database was read');
      },
    });
    const real = cookieFor('translator');
    for (const value of [
      undefined,
      '',
      'translator',
      real.replace('translator', 'admin'),
      real.replace(/\.\d+\./, '.9999999999.'),
      cookieFor('translator', `${secret}-other`),
    ])
      expect(await ask(value, now, unreachable)).toBe(false);
    await expect(ask(real, now, unreachable)).rejects.toThrow('The database was read');
  });

  it('treats a deactivated or deleted person as a stranger', async () => {
    const cookie = cookieFor('contributor');
    await db.update(user).set({ active: false }).where(eq(user.id, 'contributor'));
    expect(await ask(cookie)).toBe(false);
    expect(await ask(cookieFor('nobody'))).toBe(false);
  });
});
