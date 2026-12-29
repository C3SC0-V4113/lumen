// @vitest-environment node
import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { account, user } from '@/db/schema';
import { hashPassword } from '@/features/auth/server/password';
import { rememberReturning } from '@/features/auth/server/returning';
import { signIn } from '@/features/auth/server/sign-in';
import { onRequest } from '@/middleware';

import { createLocalD1 } from '../helpers/d1';

import type { APIContext } from 'astro';

const secret = 'integration-test-value-with-enough-length';

const origin = 'http://127.0.0.1';

/**
 * Astro 7.5 reads the build settings from the request state its pipeline puts on the context, so
 * a hand-made context needs the same entry for `getActionContext` to name the action.
 */
const fetchState = Symbol.for('astro.fetchState');
const manifest = { trailingSlash: 'ignore', buildFormat: 'directory' };
const person = { email: 'person@example.com', password: 'a long enough phrase' };
let local: Awaited<ReturnType<typeof createLocalD1>>;
let sessionCookie: [string, string];

/** Fails every query and remembers it. */
const query = vi.fn<(sql: string) => D1PreparedStatement>(() => {
  throw new Error('D1 is down');
});
const brokenD1 = { prepare: query, batch: query } as unknown as D1Database;

beforeAll(async () => {
  local = await createLocalD1();
  const { db } = local;
  const dates = { createdAt: new Date(), updatedAt: new Date() };
  await db
    .insert(user)
    .values({ id: 'person', name: 'Person', email: person.email, role: 'admin', ...dates });
  await db.insert(account).values({
    id: 'account',
    accountId: 'person',
    providerId: 'credential',
    userId: 'person',
    password: await hashPassword(person.password),
    ...dates,
  });
  const outcome = await signIn(
    { db, secret, origin, headers: new Headers(), network: null, device: null },
    person
  );
  if (outcome.kind !== 'signed-in') throw new Error(`Expected a session, got ${outcome.kind}`);
  const [, name, value] = /^([^=]+)=([^;]+)/.exec(outcome.setCookies[0])!;
  sessionCookie = [name, value];
}, 60_000);

afterAll(() => local.dispose());

beforeEach(() => {
  env.BETTER_AUTH_SECRET = secret;
  env.DB = brokenD1;
  query.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

/** A browser with a live session. `next` runs the page or the action. */
async function visit(path: string, method: string, returning: boolean) {
  const cookies = new Map([sessionCookie]);
  if (returning) {
    const jar = { get: () => undefined, set: (n: string, v: string) => void cookies.set(n, v) };
    rememberReturning(jar, secret, 'person', false);
  }
  const url = new URL(path, origin);
  const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  const next = vi.fn(async () => new Response('private'));
  const locals: Partial<App.Locals> = {};
  const context = {
    url,
    request: new Request(url, { method, headers: { cookie, origin: url.origin } }),
    routePattern: path.startsWith('/_actions/') ? '/_actions/[...path]' : path,
    params: { path: path.replace('/_actions/', '') },
    locals,
    cookies: {
      get: (name: string) => (cookies.has(name) ? { value: cookies.get(name) } : undefined),
    },
    [fetchState]: { manifest },
    rewrite: async (to: string) => new Response(`${to} in ${locals.errorLocale}`),
  };
  const response = (await onRequest(context as unknown as APIContext, next)) as Response;
  return { next, status: response.status, body: await response.text() };
}

const requests = [
  ['/cms', 'GET'],
  ['/api/x', 'GET'],
  ['/_actions/auth.createInvitation', 'POST'],
];

it.each(requests)('never runs %s when the session cannot be read', async (path, method) => {
  for (const returning of [false, true]) {
    query.mockClear();
    const { next, status, body } = await visit(path, method, returning);
    expect(query.mock.calls[0]?.[0]).toMatch(/from "session"/);
    expect(next).not.toHaveBeenCalled();
    expect(body).not.toContain('private');
    expect(status).toBe(returning ? 500 : 404);
  }
});

it('answers with the error page in the language of the address', async () => {
  for (const [path, page] of [
    ['/cms', '/500 in en'],
    ['/es/cms', '/500 in es'],
  ]) {
    const { next, status, body } = await visit(path, 'GET', true);
    expect(next).not.toHaveBeenCalled();
    expect({ status, body }).toEqual({ status: 500, body: page });
  }
});

it('runs them for the same browser when it can', async () => {
  env.DB = local.d1;
  for (const [path, method] of requests) {
    const { next, status } = await visit(path, method, false);
    expect(next).toHaveBeenCalledTimes(1);
    expect(status).toBe(200);
  }
});

it('still serves the public site', async () => {
  const { next, status } = await visit('/', 'GET', true);
  expect(next).toHaveBeenCalledTimes(1);
  expect(status).toBe(200);
});
