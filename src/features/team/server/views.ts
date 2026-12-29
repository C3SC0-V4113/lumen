import { getPublishedGame } from '@/features/games/server/queries';
import { listPublishedJobs, listSourceOpenJobs } from '@/features/jobs/server/queries';

import { isMemberPublic, listPublishedTeam } from './queries';
import { filterTeam, getNeighbors } from '../shared/filter';
import { safeExternalUrl } from '../shared/links';
import { parseMemberSlug, parseTeamParams } from '../shared/params';
import { getContentNotices } from '../shared/presentation';

import type { Db } from '@/db';
import type { Locale } from '@/features/content/server/snapshots';

export type TeamIndexView = Awaited<ReturnType<typeof loadTeamIndex>>;
export type PersonView = NonNullable<Awaited<ReturnType<typeof loadPerson>>>;

/** Everything the Team page shows, read from published snapshots only (ADR 0006). */
export async function loadTeamIndex(db: Db, lang: Locale, search: URLSearchParams) {
  const params = parseTeamParams(search);
  const [team, sourceOpen, readable] = await Promise.all([
    listPublishedTeam(db, lang),
    listSourceOpenJobs(db),
    listPublishedJobs(db, lang, { status: 'open' }),
  ]);
  const result = filterTeam(team, params);
  // Availability and the count come from the source jobs. The role's title and location are shown
  // only for exactly one open role whose text is readable in this language.
  const openRole =
    sourceOpen.length === 1
      ? (readable.find((job) => job.slug === sourceOpen[0]?.slug) ?? null)
      : null;
  return {
    params,
    ...result,
    openRoleCount: sourceOpen.length,
    openRole,
    notices: getContentNotices([...result.shown, ...(openRole ? [openRole] : [])]),
  };
}

/**
 * One member plus their neighbours. A member is public only while the published team list
 * includes them, so removing someone from the list hides their page too. Returns null for
 * unknown, malformed or unlisted slugs.
 */
export async function loadPerson(db: Db, lang: Locale, rawSlug: unknown) {
  const slug = parseMemberSlug(rawSlug);
  if (!slug) return null;
  const team = await listPublishedTeam(db, lang);
  const member = team.find((candidate) => candidate.slug === slug);
  if (!member) return null;

  const gameSlugs = [...new Set(member.credits.map((credit) => credit.game))];
  const games = new Map(
    await Promise.all(
      gameSlugs.map(async (game) => {
        const published = await getPublishedGame(db, game, lang);
        return [game, published] as const;
      })
    )
  );
  const creditGroups = gameSlugs.map((game) => {
    const published = games.get(game) ?? null;
    return {
      game,
      title: published?.data.title ?? game.charAt(0).toUpperCase() + game.slice(1),
      fallback: published?.fallback ?? false,
      stale: published?.stale ?? false,
      credits: member.credits.filter((credit) => credit.game === game),
    };
  });

  const links = member.links.flatMap((link) => {
    const url = safeExternalUrl(link.url);
    return url ? [{ ...link, url }] : [];
  });

  return {
    member,
    ...getNeighbors(team, slug),
    creditGroups,
    featured: links.filter((link) => link.kind !== 'social'),
    social: links.filter((link) => link.kind === 'social'),
    notices: getContentNotices([member, ...creditGroups]),
  };
}

/** The languages in which this person's page is public, so hreflang never points at a 404. */
export async function loadPersonLocales(db: Db, lang: Locale, rawSlug: unknown) {
  const slug = parseMemberSlug(rawSlug);
  const other: Locale = lang === 'en' ? 'es' : 'en';
  const otherPublic = slug ? await isMemberPublic(db, slug, other) : false;
  const locales: Locale[] = [lang];
  if (otherPublic) locales.push(other);
  return locales.sort();
}
