import { describe, expect, it } from 'vitest';

import { safeReturnPath, signInPath } from '@/features/auth/shared/return-path';

describe('safeReturnPath', () => {
  it.each([
    ['/cms', '/cms'],
    ['/cms/team/kai-moreno', '/cms/team/kai-moreno'],
    ['/cms/team?status=review&page=2', '/cms/team?status=review&page=2'],
    ['/es/cms/team', '/cms/team'],
    ['/cms/', '/cms'],
    ['/es/cms/team/?q=a*b', '/cms/team?q=a*b'],
  ])('accepts %s', (value, english) => {
    expect(safeReturnPath(value, 'en')).toBe(english);
    expect(safeReturnPath(value, 'es')).toBe(`/es${english}`);
  });

  it.each([
    'https://evil.example/cms',
    '//evil.example/cms',
    '/\\evil.example/cms',
    '\\\\evil.example',
    '/cms//evil.example',
    '/cms/../..//evil.example',
    '/cms/%2e%2e/x',
    '/cms/%2f%2fevil.example',
    '/cms\\@evil.example',
    '/cms@evil.example',
    '/cms.evil.example',
    '/cms:80',
    '/cms\n',
    '/cms\t/x',
    ' /cms',
    '/cms?next=https://evil.example',
    '/cms#x',
    'javascript:alert(1)',
    '/',
    '/team',
    '/cmsx',
    '/CMS',
    '/cms//',
    '/cms/login',
    '/cms/login/',
    '/es/cms/login?next=x',
    '/cms/invite',
    '/cms/reset?token=x',
    '/cms/login/x',
    `/cms/${'a'.repeat(600)}`,
    '',
    null,
    undefined,
    ['/cms'],
  ])('refuses %j', (value) => {
    expect(safeReturnPath(value, 'en')).toBeNull();
  });
});

describe('signInPath', () => {
  const from = (path: string) => signInPath(new URL(path, 'https://lumen.test'), 'es');

  it('remembers the page, without the action that was refused', () => {
    expect(from('/es/cms/team?page=2&_action=team.save')).toBe(
      '/es/cms/login?ended=1&next=%2Fes%2Fcms%2Fteam%3Fpage%3D2'
    );
    expect(from('/es/cms/?page=2')).toBe('/es/cms/login?ended=1&next=%2Fes%2Fcms%3Fpage%3D2');
  });

  it('forgets a page it would not return to', () => {
    expect(from('/es/cms/a%2Fb')).toBe('/es/cms/login?ended=1');
  });
});
