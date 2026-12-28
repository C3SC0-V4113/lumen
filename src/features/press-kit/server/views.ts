import { eq } from 'drizzle-orm';

import { pressKit } from '../../../db/schema';
import { getContentNotices } from '../../../i18n/content';
import { getSettings, type Locale } from '../../content/server/snapshots';
import { getPublishedGame } from '../../games/server/queries';
import { listPublishedTeam } from '../../team/server/queries';
import { isEmbargoed, richTextParagraphs } from '../shared/embargo';

import type { Db } from '../../../db';

export type PressKitView = Awaited<ReturnType<typeof loadPressKit>>;

/**
 * The embargo is evaluated here, on every request, and an embargoed kit returns only the date and
 * the press contact: no facts or descriptions reach the page. The press_kit row is read directly
 * because it has no snapshot (ADR 0011); it holds only the embargo and the download state.
 */
export async function loadPressKit(db: Db, lang: Locale, now: Date = new Date()) {
  const [settings, row] = await Promise.all([
    getSettings(db),
    db
      .select({ embargoUntil: pressKit.embargoUntil })
      .from(pressKit)
      .where(eq(pressKit.id, 1))
      .get(),
  ]);
  const until = row?.embargoUntil ?? null;
  if (isEmbargoed(until, now)) {
    return { embargoed: true as const, until: until as Date, email: settings.pressEmail };
  }
  const other: Locale = lang === 'en' ? 'es' : 'en';
  const [game, team, otherGame] = await Promise.all([
    getPublishedGame(db, 'driftlight', lang),
    listPublishedTeam(db, lang),
    getPublishedGame(db, 'driftlight', other),
  ]);
  if (!game) return null;
  const paragraphs = richTextParagraphs(game.data.description);
  return {
    embargoed: false as const,
    email: settings.pressEmail,
    alternates: (otherGame ? [lang, other] : [lang]).sort() as Locale[],
    teamSize: team.length,
    release: game.data.releaseLabel,
    platforms: game.data.platformsLabel,
    gameFallback: game.fallback,
    shortDescription: game.data.tagline,
    longParagraphs: [game.data.tagline, ...paragraphs],
    notices: getContentNotices([game]),
  };
}
