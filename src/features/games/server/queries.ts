import { readLocalized, type Locale } from '@/features/content/server/snapshots';
import { gameSchema } from '@/features/content/shared/schemas';

import type { Db } from '@/db';

export async function getPublishedGame(db: Db, slug: string, locale: Locale) {
  const game = await readLocalized(db, 'game', slug, locale, gameSchema);
  // The snapshot key is the identity of a game; a payload `slug` is never used for links.
  return game ? { ...game, data: { ...game.data, slug } } : null;
}
