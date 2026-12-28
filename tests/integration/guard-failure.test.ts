// @vitest-environment node
import { env } from 'cloudflare:workers';
import { beforeEach, expect, it, vi } from 'vitest';

import { rememberReturning } from '@/features/auth/server/returning';
import { onRequest } from '@/middleware';

import type { APIContext } from 'astro';

const secret = 'integration-test-value-with-enough-length';

beforeEach(() => {
  env.BETTER_AUTH_SECRET = secret;
  const broken = () => {
    throw new Error('D1 is down');
  };
  env.DB = { prepare: broken, batch: broken } as unknown as D1Database;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

/** A browser with a session cookie, which D1 cannot check. `next` runs the page or the action. */
async function visit(path: string, method: string, returning: boolean) {
  const cookies = new Map([['lumen.session', 'token.signature']]);
  if (returning) {
    const jar = { get: () => undefined, set: (n: string, v: string) => void cookies.set(n, v) };
    rememberReturning(jar, secret, 'somebody', false);
  }
  const url = new URL(path, 'http://127.0.0.1');
  const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  const next = vi.fn(async () => new Response('private'));
  const context = {
    url,
    request: new Request(url, { method, headers: { cookie, origin: url.origin } }),
    routePattern: path.startsWith('/_actions/') ? '/_actions/[...path]' : path,
    params: { path: path.replace('/_actions/', '') },
    locals: {},
    cookies: {
      get: (name: string) => (cookies.has(name) ? { value: cookies.get(name) } : undefined),
    },
    rewrite: async () => new Response('error page', { status: 500 }),
  };
  const response = (await onRequest(context as unknown as APIContext, next)) as Response;
  return { next, status: response.status, body: await response.text() };
}

it.each([
  ['/cms', 'GET'],
  ['/api/x', 'GET'],
  ['/_actions/auth.createInvitation', 'POST'],
])('never runs %s when the session cannot be read', async (path, method) => {
  for (const returning of [false, true]) {
    const { next, status, body } = await visit(path, method, returning);
    expect(next).not.toHaveBeenCalled();
    expect(body).not.toContain('private');
    expect(status).toBe(returning ? 500 : 404);
  }
});

it('still serves the public site', async () => {
  const { next, status } = await visit('/', 'GET', true);
  expect(next).toHaveBeenCalledTimes(1);
  expect(status).toBe(200);
});
