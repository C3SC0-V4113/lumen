import { describe, expect, it } from 'vitest';

import { isPrivateRequest } from '@/lib/cms-path';
import { hardenResponse } from '@/lib/security-headers';

const url = (path: string) => new URL(path, 'https://lumen.test');

describe('private responses', () => {
  it.each([
    '/cms',
    '/cms/',
    '/cms/login',
    '/es/cms/invite?token=x',
    '//cms/login',
    '/%63ms/login',
    '/_actions/auth.signIn',
    '/?_action=auth.signIn',
  ])('treats %s as private', (path) => {
    expect(isPrivateRequest(new URL(`https://lumen.test${path}`))).toBe(true);
  });

  it.each(['/CMS', '/es/Cms/x', '/%2563ms', '/api/x'])('treats %s as private too', (path) => {
    expect(isPrivateRequest(url(path))).toBe(true);
  });

  it.each(['/', '/es', '/cmsx', '/apis', '/team/cms', '/%'])('treats %s as public', (path) => {
    expect(isPrivateRequest(url(path))).toBe(false);
  });

  it('forbids storing, indexing and leaking the URL, on refusals and redirects too', () => {
    for (const status of [200, 303, 404, 500]) {
      const { headers } = hardenResponse(
        new Response(null, { status, headers: { 'Cache-Control': 'public' } }),
        url('/cms/reset?token=x'),
        'production'
      );
      expect(headers.get('Cache-Control')).toBe('no-store');
      expect(headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(headers.get('Referrer-Policy')).toBe('same-origin');
      expect(headers.get('X-Frame-Options')).toBe('DENY');
    }
  });

  it('treats every 404 like a refused CMS page', () => {
    const headersOf = (path: string) => [
      ...hardenResponse(new Response('x', { status: 404 }), url(path), 'production').headers,
    ];
    expect(headersOf('/nope')).toEqual(headersOf('/cms'));
    expect(headersOf('/nope')).toContainEqual(['cache-control', 'no-store']);
  });

  it('leaves public pages alone', () => {
    const { headers } = hardenResponse(new Response('ok'), url('/'), 'production');
    expect(headers.get('Cache-Control')).toBeNull();
    expect(headers.get('X-Robots-Tag')).toBeNull();
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });
});
