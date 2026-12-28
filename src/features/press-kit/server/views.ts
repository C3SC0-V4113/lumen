import { eq, sql } from 'drizzle-orm';

import { pressKit } from '../../../db/schema';
import { getContentNotices } from '../../../i18n/content';
import { getSettings, type Locale } from '../../content/server/snapshots';
import { getPublishedGame } from '../../games/server/queries';
import { listPublishedTeam } from '../../team/server/queries';
import { classifyStoredEmbargo, isEmbargoed, richTextParagraphs } from '../shared/embargo';

import type { Db } from '../../../db';

export type PressKitView = Awaited<ReturnType<typeof loadPressKit>>;

/** The embargo state, read once: `none` (no row or NULL), a readable `until`, or `unreadable`. */
export async function readEmbargo(db: Db, now: Date) {
  // Raw column and storage class: the `timestamp_ms` mapper would coerce a blob or a real into a
  // valid date, so the value is classified before any mapping.
  const row = await db
    .select({
      raw: sql<unknown>`${pressKit.embargoUntil}`,
      storageClass: sql<string>`typeof(${pressKit.embargoUntil})`,
    })
    .from(pressKit)
    .where(eq(pressKit.id, 1))
    .get();
  const stored = classifyStoredEmbargo(row?.raw, row?.storageClass ?? null);
  if (stored.kind === 'unreadable') {
    // The value itself is never logged.
    console.error('[press-kit] The stored embargo date is unreadable; the kit is withheld.');
    return { embargoed: true as const, until: null };
  }
  const until = stored.kind === 'date' ? stored.until : null;
  return isEmbargoed(until, now)
    ? { embargoed: true as const, until }
    : { embargoed: false as const, until: null };
}

/**
 * The embargo is evaluated by `readEmbargo` on every request, and an embargoed kit returns only the
 * date and the press contact: no facts or descriptions reach the page. The press_kit row is read directly
 * because it has no snapshot (ADR 0011); it holds only the embargo and the download state.
 */
export async function loadPressKit(
  db: Db,
  lang: Locale,
  now: Date = new Date(),
  embargo?: Awaited<ReturnType<typeof readEmbargo>>
) {
  const [settings, state] = await Promise.all([getSettings(db), embargo ?? readEmbargo(db, now)]);
  if (state.embargoed) {
    return { embargoed: true as const, until: state.until, email: settings.pressEmail };
  }
  const other: Locale = lang === 'en' ? 'es' : 'en';
  const [game, team, otherGame] = await Promise.all([
    getPublishedGame(db, 'driftlight', lang),
    listPublishedTeam(db, 'en'),
    getPublishedGame(db, 'driftlight', other),
  ]);
  if (!game) return null;
  const paragraphs = richTextParagraphs(game.data.description);
  return {
    embargoed: false as const,
    email: settings.pressEmail,
    alternates: (otherGame ? [lang, other] : [lang]).sort() as Locale[],
    // The studio size is the published English roster in both languages, never the readable subset.
    teamSize: team.length,
    release: game.data.releaseLabel,
    platforms: game.data.platformsLabel,
    gameFallback: game.fallback,
    shortDescription: game.data.tagline,
    longParagraphs: [game.data.tagline, ...paragraphs],
    notices: getContentNotices([game]),
  };
}
