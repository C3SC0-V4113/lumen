import { listPublishedJobs, listSourceOpenJobs } from './queries';
import { getContentNotices } from '../../../i18n/content';
import { readLocalized, type Locale } from '../../content/server/snapshots';
import { jobSchema } from '../../content/shared/schemas';
import { getApplyTarget, isDeadlineVisible, parseJobSlug } from '../shared/apply';

import type { Db } from '../../../db';

export type JobsIndexView = Awaited<ReturnType<typeof loadJobsIndex>>;
export type JobView = NonNullable<Awaited<ReturnType<typeof loadJob>>>;

/**
 * What is public and its status come from the English source snapshot in every language; the
 * localized snapshot only supplies text. A stale translation therefore cannot keep a closed role
 * open, and drafts (never published, but guarded anyway) stay out.
 */
export async function loadJobsIndex(db: Db, lang: Locale, now: Date = new Date()) {
  const [source, localized, sourceOpen] = await Promise.all([
    listPublishedJobs(db, 'en'),
    lang === 'en' ? null : listPublishedJobs(db, lang),
    listSourceOpenJobs(db),
  ]);
  const text = new Map((localized ?? source).map((job) => [job.slug, job]));
  const jobs = source.flatMap((job) => {
    const translated = text.get(job.slug);
    if (!translated || job.status === 'draft') return [];
    return [
      {
        ...translated,
        status: job.status,
        discipline: job.discipline,
        closesAt: job.closesAt,
        applyUrl: job.applyUrl,
        showDeadline: isDeadlineVisible(job.closesAt, now),
      },
    ];
  });
  return {
    open: jobs.filter((job) => job.status === 'open'),
    // Roles open in the source, even when their text is hidden in this language (policy `hide`).
    sourceOpenCount: sourceOpen.length,
    past: jobs.filter((job) => job.status === 'closed' || job.status === 'filled'),
    notices: getContentNotices(jobs),
  };
}

export async function loadJob(db: Db, lang: Locale, rawSlug: unknown, now: Date = new Date()) {
  const slug = parseJobSlug(rawSlug);
  if (!slug) return null;
  const source = await readLocalized(db, 'job', slug, 'en', jobSchema);
  if (!source || source.data.status === 'draft') return null;
  const other: Locale = lang === 'en' ? 'es' : 'en';
  const [text, otherText] = await Promise.all([
    lang === 'en' ? source : readLocalized(db, 'job', slug, lang, jobSchema),
    readLocalized(db, 'job', slug, other, jobSchema),
  ]);
  if (!text) return null;
  const job = {
    ...text.data,
    slug,
    status: source.data.status,
    discipline: source.data.discipline,
    closesAt: source.data.closesAt,
    applyUrl: source.data.applyUrl,
  };
  return {
    job,
    fallback: text.fallback,
    stale: text.stale,
    // hreflang only for languages whose page answers 200 (the stale policy can hide a translation).
    alternates: (otherText ? [lang, other] : [lang]).sort() as Locale[],
    apply: getApplyTarget(job.applyUrl),
    showDeadline: isDeadlineVisible(job.closesAt, now),
    notices: getContentNotices([text]),
  };
}
