import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { APIContext } from 'astro';

vi.mock('astro:env/server', () => ({
  SITE_ENV: 'production',
  SITE_URL: 'https://lumen.example',
}));

const { onRequest } = await import('@/middleware');

type Locals = { errorLocale?: string; errorPageFailed?: boolean };

/** A public page that fails. The guard lets it through, so the error is always the page's own. */
async function visit(
  address: string,
  message: string,
  rewrite: (path: string) => Promise<Response>,
  locals: Locals = {}
) {
  const url = new URL(address);
  const next = vi.fn(async (): Promise<Response> => {
    throw new Error(message);
  });
  const context = {
    url,
    request: new Request(url),
    routePattern: url.pathname,
    params: {},
    locals,
    cookies: { get: () => undefined },
    rewrite,
  };
  const response = (await onRequest(context as unknown as APIContext, next)) as Response;
  expect(next).toHaveBeenCalledTimes(1);
  return response;
}

describe('middleware failure path', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('records the language of a failed Spanish request before it rewrites to /500', async () => {
    const locals: Locals = {};
    const seen: Array<string | undefined> = [];
    const rewrite = vi.fn(async (path: string) => {
      seen.push(locals.errorLocale);
      return new Response(`rendered ${path}`, { status: 200 });
    });
    const response = await visit(
      'https://lumen.example/es/driftlight',
      'database unavailable',
      rewrite,
      locals
    );
    expect(rewrite).toHaveBeenCalledWith('/500');
    expect(seen).toEqual(['es']);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('rendered /500');
  });

  it('answers in Spanish when even the rewrite fails', async () => {
    const response = await visit('https://lumen.example/es/jobs', 'first failure', async () => {
      throw new Error('layout failed');
    });
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Error interno del servidor');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('keeps the first language when the rewrite re-enters the middleware and fails again', async () => {
    const locals: Locals = {};
    const reenter = () =>
      visit(
        'https://lumen.example/500',
        'the error page failed too',
        async () => new Response('unreachable'),
        locals
      );
    const response = await visit(
      'https://lumen.example/es/driftlight',
      'first failure',
      reenter,
      locals
    );
    expect(locals.errorLocale).toBe('es');
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Error interno del servidor');
    expect(response.headers.get('content-language')).toBe('es');
  });
});
