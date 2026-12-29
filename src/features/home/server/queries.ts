import { readLocalized, type Locale } from '@/features/content/server/snapshots';
import { homeSchema } from '@/features/content/shared/schemas';
import { listSourceOpenJobs } from '@/features/jobs/server/queries';

import type { Db } from '@/db';

export async function getPublishedHome(db: Db, locale: Locale) {
  const result = await readLocalized(db, 'home', 'home', locale, homeSchema);
  if (!result) return null;
  const hasOpenRoles = (await listSourceOpenJobs(db)).length > 0;
  return {
    ...result,
    data: {
      ...result.data,
      sections: result.data.sections.filter(
        (section) => !section.hidden && !(section.kind === 'cta' && !hasOpenRoles)
      ),
    },
  };
}
