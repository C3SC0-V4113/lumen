import { getContentNotices } from '../../../i18n/content';
import { getPublishedGame } from '../../games/server/queries';
import { getPublishedHome } from '../../home/server/queries';

import type { Db } from '../../../db';
import type { Locale } from '../../content/server/snapshots';

export type DriftlightView = NonNullable<Awaited<ReturnType<typeof loadDriftlight>>>;

/**
 * The game page. Features reuse the visible grid section of the published Home content, because
 * the game snapshot has no feature list of its own.
 */
export async function loadDriftlight(db: Db, lang: Locale) {
  const game = await getPublishedGame(db, 'driftlight', lang);
  if (!game) return null;
  const home = await getPublishedHome(db, lang);
  const grid = home?.data.sections.find(
    (section) => section.kind === 'grid' && section.items.length > 0
  );
  const features = grid
    ? { heading: grid.heading, items: grid.items, fallback: home?.fallback ?? false }
    : null;
  return {
    game: game.data,
    gameFallback: game.fallback,
    features,
    notices: getContentNotices([game, ...(home && features ? [home] : [])]),
  };
}
