import { readLocalized, readLocalizedMany, type Locale } from '@/features/content/server/snapshots';
import { memberSchema, teamListSchema } from '@/features/content/shared/schemas';

import { parseMemberSlug } from '../shared/params';

import type { Db } from '@/db';

/**
 * The published team for a locale. The English (source) `team_list` decides who is public in
 * every language (ADR 0008); the localized list may only change the order. Each person is then
 * read through the stale policy. Every caller goes through here, so none can skip the rule.
 */
export async function listPublishedTeam(db: Db, locale: Locale) {
  const source = await readLocalized(db, 'team_list', 'team', 'en', teamListSchema);
  if (!source) return [];
  const [localized, members] = await Promise.all([
    locale === 'en'
      ? Promise.resolve(source)
      : readLocalized(db, 'team_list', 'team', locale, teamListSchema),
    readLocalizedMany(db, 'team_member', locale, memberSchema),
  ]);
  const rank = new Map((localized?.data.members ?? []).map((entry, index) => [entry.slug, index]));
  const ordered = source.data.members
    .filter((entry) => parseMemberSlug(entry.slug) !== null)
    .map((entry, index) => ({ slug: entry.slug, index }))
    .sort(
      (left, right) =>
        (rank.get(left.slug) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(right.slug) ?? Number.MAX_SAFE_INTEGER) || left.index - right.index
    );
  return ordered.flatMap(({ slug }) => {
    const result = members.get(slug);
    // The roster key is the identity of a person; a payload `slug` never changes a URL.
    return result ? [{ ...result.data, slug, fallback: result.fallback, stale: result.stale }] : [];
  });
}

export async function getPublishedMember(db: Db, slug: string, locale: Locale) {
  const team = await listPublishedTeam(db, locale);
  const index = team.findIndex((member) => member.slug === slug);
  const member = team[index];
  if (!member) return null;
  return {
    ...member,
    previous: team[index - 1]?.slug ?? null,
    next: team[index + 1]?.slug ?? null,
  };
}

/**
 * Whether a person's page is public in a locale: on the English roster and readable under the
 * stale policy. Reads two snapshots, with no credits or neighbours, for hreflang.
 */
export async function isMemberPublic(db: Db, slug: string, locale: Locale) {
  if (parseMemberSlug(slug) === null) return false;
  const source = await readLocalized(db, 'team_list', 'team', 'en', teamListSchema);
  if (!source?.data.members.some((entry) => entry.slug === slug)) return false;
  return (await readLocalized(db, 'team_member', slug, locale, memberSchema)) !== null;
}
