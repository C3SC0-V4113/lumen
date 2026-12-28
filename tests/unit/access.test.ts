import { describe, expect, it } from 'vitest';

import { needsSession } from '@/features/auth/server/access';

const page = (routePattern: string, pathname = routePattern) =>
  needsSession({ routePattern, pathname, action: undefined });
const action = (name: string, routePattern = '/_actions/[...path]') =>
  needsSession({ routePattern, pathname: '/', action: name });

describe('needsSession', () => {
  it.each(['/cms', '/es/cms', '/cms/team', '/es/cms/team/[slug]', '/cms/login/more', '/api/x'])(
    'closes the route %s',
    (route) => expect(page(route)).toBe(true)
  );

  it.each([
    '/CMS',
    '/cms/',
    '/Es/Cms/Team',
    '//cms',
    '/es//cms/team',
    '/%63ms',
    '/%2563ms',
    '/cms%2Fteam',
    '/%5Ccms',
    '/cms/nothing-here',
    '/API/auth/get-session',
    '/es/api',
    '/es/API/x',
  ])('closes %s even when no route matched', (path) => {
    expect(page('/404', path)).toBe(true);
  });

  it.each(['/cms/login', '/cms/invite', '/cms/reset'])('leaves %s open', (route) => {
    expect(page(route)).toBe(false);
    expect(page(`/es${route}`)).toBe(false);
    expect(page(route, `${route}/`)).toBe(false);
    // Only the route counts: an address that merely looks like it stays closed.
    expect(page('/404', route)).toBe(true);
  });

  it.each(['/', '/es', '/team', '/404', '/cmsx', '/team/cms'])('leaves %s open', (route) => {
    expect(page(route)).toBe(false);
  });

  it('opens only the listed actions, with the one slash that Astro ignores', () => {
    expect(action('auth.signIn')).toBe(false);
    expect(action('auth.signIn/')).toBe(false);
    for (const name of [
      'auth.createInvitation',
      'auth.signIn//',
      'auth.%73ignIn',
      'auth.signin',
      'nothing',
      '',
    ]) {
      expect([name, action(name)]).toEqual([name, true]);
    }
  });

  it('closes a protected action posted to a public page', () => {
    expect(action('auth.createInvitation', '/cms/login')).toBe(true);
    expect(action('auth.createInvitation', '/')).toBe(true);
  });
});
