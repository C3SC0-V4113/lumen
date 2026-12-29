import { readLocalizedMany, type Locale } from '@/features/content/server/snapshots';
import { jobSchema } from '@/features/content/shared/schemas';

import { parseJobSlug } from '../shared/apply';

import type { Db } from '@/db';

/*
 * Status always comes from the English snapshot, so a stale or
 * missing translation can neither keep a closed role open nor hide an open one.
 */
export async function listSourceOpenJobs(db: Db) {
  const jobs = await readLocalizedMany(db, 'job', 'en', jobSchema);
  // The snapshot key is the identity; a payload `slug` is text and never decides a URL.
  return [...jobs.entries()]
    .filter(([id, job]) => parseJobSlug(id) !== null && job.data.status === 'open')
    .map(([id, job]) => ({ ...job.data, slug: id }));
}

/**
 * Published jobs readable in a locale (the stale policy applies to the text). Which of them are
 * open follows `listSourceOpenJobs`; use that one for availability and counts, so `hide` can never
 * hide an open role from a page that only needs to know one exists.
 */
export async function listPublishedJobs(db: Db, locale: Locale, options: { status?: string } = {}) {
  const [jobs, source] = await Promise.all([
    readLocalizedMany(db, 'job', locale, jobSchema),
    locale === 'en' ? null : readLocalizedMany(db, 'job', 'en', jobSchema),
  ]);
  // The English (source) job decides whether a role is open; a translation only supplies text.
  const statusOf = (id: string, status: string) => (source ? source.get(id)?.data.status : status);
  return [...jobs.entries()]
    .flatMap(([id, job]) => {
      // A key that is not a valid slug can never be a public URL: skipped, not fatal.
      if (parseJobSlug(id) === null) return [];
      const status = statusOf(id, job.data.status);
      return status && (!options.status || status === options.status)
        ? [{ ...job.data, slug: id, status, fallback: job.fallback, stale: job.stale }]
        : [];
    })
    .sort((left, right) => {
      const openFirst = Number(right.status === 'open') - Number(left.status === 'open');
      if (openFirst !== 0) return openFirst;
      if (left.closesAt !== right.closesAt) {
        if (left.closesAt === null) return 1;
        if (right.closesAt === null) return -1;
        return left.closesAt - right.closesAt;
      }
      if (left.slug < right.slug) return -1;
      if (left.slug > right.slug) return 1;
      return 0;
    });
}
