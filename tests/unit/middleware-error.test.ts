import { describe, expect, it, vi } from 'vitest';

vi.mock('astro:env/server', () => ({ SITE_ENV: 'production' }));
vi.mock('astro:middleware', () => ({ defineMiddleware: <T>(handler: T) => handler }));

const { onRequest } = (await import('../../src/middleware')) as unknown as {
  onRequest: (
    context: {
      url: URL;
      locals: { errorLocale?: string; errorPageFailed?: boolean };
      rewrite: (path: string) => Promise<Response>;
    },
    next: () => Promise<Response>
  ) => Promise<Response>;
};

describe('middleware failure path', () => {
  it('records the language of a failed Spanish request before it rewrites to /500', async () => {
    const locals: { errorLocale?: string; errorPageFailed?: boolean } = {};
    const seen: Array<string | undefined> = [];
    const rewrite = vi.fn(async (path: string) => {
      seen.push(locals.errorLocale);
      return new Response(`rendered ${path}`, { status: 200 });
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await onRequest(
      { url: new URL('https://lumen.example/es/driftlight'), locals, rewrite },
      async () => {
        throw new Error('database unavailable');
      }
    );
    logged.mockRestore();
    expect(rewrite).toHaveBeenCalledWith('/500');
    expect(seen).toEqual(['es']);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('rendered /500');
  });

  it('keeps the English language and answers in Spanish when even the rewrite fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await onRequest(
      {
        url: new URL('https://lumen.example/es/jobs'),
        locals: {},
        rewrite: async () => {
          throw new Error('layout failed');
        },
      },
      async () => {
        throw new Error('first failure');
      }
    );
    logged.mockRestore();
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Error interno del servidor');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('keeps the first language when the rewrite re-enters the middleware and fails again', async () => {
    const locals: { errorLocale?: string; errorPageFailed?: boolean } = {};
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reenter = async (): Promise<Response> =>
      onRequest(
        {
          url: new URL('https://lumen.example/500'),
          locals,
          rewrite: async () => new Response('unreachable'),
        },
        async () => {
          throw new Error('the error page failed too');
        }
      );
    const response = await onRequest(
      {
        url: new URL('https://lumen.example/es/driftlight'),
        locals,
        rewrite: reenter,
      },
      async () => {
        throw new Error('first failure');
      }
    );
    logged.mockRestore();
    expect(locals.errorLocale).toBe('es');
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Error interno del servidor');
    expect(response.headers.get('content-language')).toBe('es');
  });
});
