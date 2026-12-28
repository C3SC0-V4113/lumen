import { locales } from '../../../db/enums';
import { getPublishedGame } from '../../games/server/queries';
import { listPublishedJobs } from '../../jobs/server/queries';
import { readEmbargo } from '../../press-kit/server/views';
import { listPublishedTeam } from '../../team/server/queries';

import type { Db } from '../../../db';
import type { Locale } from '../../../i18n';
import type { SitemapEntry } from '../../../lib/seo';

/**
 * Lists what each locale actually serves: published snapshots only, no drafts, and the press kit
 * only outside its embargo. A locale is listed for an entry only when its page would answer 200.
 */
export async function collectSitemapEntries(
  db: Db,
  now: Date = new Date()
): Promise<SitemapEntry[]> {
  // The embargo is read once and shared; the press kit needs a readable game text as well.
  const embargo = await readEmbargo(db, now);
  const perLocale = await Promise.all(
    locales.map(async (locale: Locale) => {
      const [team, jobs, game] = await Promise.all([
        listPublishedTeam(db, locale),
        listPublishedJobs(db, locale),
        getPublishedGame(db, 'driftlight', locale),
      ]);
      return {
        locale,
        team: team.map((member) => member.slug),
        jobs: jobs.filter((job) => job.status !== 'draft').map((job) => job.slug),
        game: game !== null,
        press: game !== null && !embargo.embargoed,
      };
    })
  );
  // Membership and status come from the English source; a locale is listed only where it has text.
  const sourceTeam = new Set(perLocale.find((entry) => entry.locale === 'en')?.team);
  const sourceJobs = new Set(perLocale.find((entry) => entry.locale === 'en')?.jobs);
  const by = <T>(pick: (entry: (typeof perLocale)[number]) => T[]) => {
    const map = new Map<string, Locale[]>();
    for (const entry of perLocale) {
      for (const key of pick(entry))
        map.set(String(key), [...(map.get(String(key)) ?? []), entry.locale]);
    }
    return map;
  };
  const entries: SitemapEntry[] = [
    { path: '/', locales: [...locales] },
    { path: '/team', locales: [...locales] },
    { path: '/jobs', locales: [...locales] },
  ];
  const withFlag = (path: string, pick: (entry: (typeof perLocale)[number]) => boolean) => {
    const available = perLocale.filter(pick).map((entry) => entry.locale);
    if (available.length > 0) entries.push({ path, locales: available });
  };
  withFlag('/driftlight', (entry) => entry.game);
  withFlag('/press-kit', (entry) => entry.press);
  for (const [slug, available] of by((entry) => entry.team)) {
    if (!sourceTeam.has(slug)) continue;
    entries.push({ path: `/team/${slug}`, locales: available });
  }
  for (const [slug, available] of by((entry) => entry.jobs)) {
    if (!sourceJobs.has(slug)) continue;
    entries.push({ path: `/jobs/${slug}`, locales: available });
  }
  return entries;
}
