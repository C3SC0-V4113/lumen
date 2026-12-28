import { describe, expect, it } from 'vitest';

import { countedSections, navigationFor } from '@/features/cms/shared/navigation';

import type { UserRole } from '@/db/enums';

const counts = { pages: 1, team: 2, games: 3, jobs: 4, media: 5, people: 6 };
const items = (role: UserRole) => navigationFor(role, counts).flatMap((group) => group.items);

describe('navigationFor', () => {
  const content = ['overview', 'pages', 'team', 'games', 'jobs', 'press'];

  it.each([
    ['admin', [...content, 'media', 'people', 'settings']],
    ['editor', [...content, 'media']],
    ['translator', content],
    ['contributor', ['overview', 'profile']],
  ] as const)('shows %s only the sections it can use', (role, expected) => {
    expect(items(role).map(({ id }) => id)).toEqual(expected);
  });

  it('drops groups that end up empty', () => {
    expect(navigationFor('editor', counts).map(({ id }) => id)).toEqual(['content']);
  });

  it('never sends a count of a section the role cannot use', () => {
    expect(items('contributor').map(({ count }) => count)).toEqual([null, null]);
    expect(items('editor').some(({ count }) => count === counts.people)).toBe(false);
  });

  it('asks only for the counts that the role will see', () => {
    const content = ['pages', 'team', 'games', 'jobs'];
    expect(countedSections('admin')).toEqual([...content, 'media', 'people']);
    expect(countedSections('editor')).toEqual([...content, 'media']);
    expect(countedSections('translator')).toEqual(content);
    expect(countedSections('contributor')).toEqual([]);
  });

  it('works without counts', () => {
    const all = navigationFor('admin', {}).flatMap((group) => group.items);
    expect(all.every(({ count }) => count === null)).toBe(true);
  });
});
