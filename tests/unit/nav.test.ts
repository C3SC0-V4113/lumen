import { describe, expect, it } from 'vitest';

import { navCurrent } from '@/lib/nav';

describe('navCurrent', () => {
  it('marks the exact page', () => {
    expect(navCurrent('/team', '/team')).toBe('page');
    expect(navCurrent('/es/team', '/team')).toBe('page');
    expect(navCurrent('/es/team', '/es/team')).toBe('page');
  });

  it('ignores trailing slashes, query strings and hashes', () => {
    expect(navCurrent('/team/', '/team')).toBe('page');
    expect(navCurrent('/team//', '/team')).toBe('page');
    expect(navCurrent('/team?x=1', '/team')).toBe('page');
    expect(navCurrent('/driftlight', '/driftlight#wishlist')).toBe('page');
  });

  it('marks nested routes as section, not page', () => {
    expect(navCurrent('/team/ada-lovelace', '/team')).toBe('section');
    expect(navCurrent('/es/team/ada/', '/team')).toBe('section');
  });

  it('does not match siblings that share a prefix', () => {
    expect(navCurrent('/teammates', '/team')).toBeUndefined();
    expect(navCurrent('/press-kit', '/team')).toBeUndefined();
  });

  it('does not treat the home page as current for any link', () => {
    expect(navCurrent('/', '/team')).toBeUndefined();
    expect(navCurrent('/es', '/team')).toBeUndefined();
    expect(navCurrent('/team', '/')).toBeUndefined();
  });
});
