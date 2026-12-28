import { canSomewhere, scopeOf } from '@/features/auth/shared/permissions';

import type { UserRole } from '@/db/enums';
import type { TranslationKey } from '@/i18n';

/**
 * Every place in the CMS. `path` is null until the section exists; until then it is listed as
 * unavailable instead of linking to a 404. Building one means adding its path here.
 */
const sections = {
  overview: { path: '/cms', visible: (role) => canSomewhere(role, 'cms.access') },
  profile: { path: null, visible: (role) => scopeOf(role, 'profile.edit') === 'own' },
  pages: { path: null, visible: (role) => canSomewhere(role, 'content.view') },
  team: { path: null, visible: (role) => canSomewhere(role, 'content.view') },
  games: { path: null, visible: (role) => canSomewhere(role, 'content.view') },
  jobs: { path: null, visible: (role) => canSomewhere(role, 'content.view') },
  press: { path: null, visible: (role) => canSomewhere(role, 'content.view') },
  media: { path: null, visible: (role) => canSomewhere(role, 'media.manage') },
  people: { path: null, visible: (role) => canSomewhere(role, 'people.manage') },
  settings: { path: null, visible: (role) => canSomewhere(role, 'settings.manage') },
} satisfies Record<string, { path: string | null; visible: (role: UserRole) => boolean }>;

export type SectionId = keyof typeof sections;
type GroupId = 'content' | 'studio';

const groups: Record<GroupId, SectionId[]> = {
  content: ['overview', 'profile', 'pages', 'team', 'games', 'jobs', 'press', 'media'],
  studio: ['people', 'settings'],
};

/** The sections with a number beside them. */
const counted = ['pages', 'team', 'games', 'jobs', 'media', 'people'] as const;
export type CountedSection = (typeof counted)[number];
export type NavCounts = Partial<Record<CountedSection, number>>;

/** The numbers that the menu of a role shows. */
export const countedSections = (role: UserRole): CountedSection[] =>
  counted.filter((section) => sections[section].visible(role));

export interface NavItem {
  id: SectionId;
  path: string | null;
  count: number | null;
}

export interface NavGroup {
  id: GroupId;
  items: NavItem[];
}

export const sectionLabel = (id: SectionId): TranslationKey => `cms.section.${id}`;

/** The menu of a role. Sections it cannot use, and their counts, never leave the server. */
export function navigationFor(role: UserRole, counts: NavCounts): NavGroup[] {
  return (Object.keys(groups) as GroupId[])
    .map((id) => ({
      id,
      items: groups[id]
        .filter((section) => sections[section].visible(role))
        .map((section) => ({
          id: section,
          path: sections[section].path,
          count: counts[section as CountedSection] ?? null,
        })),
    }))
    .filter(({ items }) => items.length > 0);
}
