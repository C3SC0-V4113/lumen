import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { pressKit, publishedSnapshot, settings } from '../../src/db/schema';
import { seed } from '../../src/db/seed';
import { loadDriftlight } from '../../src/features/driftlight/server/views';
import { loadJob, loadJobsIndex } from '../../src/features/jobs/server/views';
import { loadPressKit } from '../../src/features/press-kit/server/views';
import { collectSitemapEntries } from '../../src/features/seo/server/sitemap';
import { createTestDb } from '../helpers/db';

describe('public page views from published snapshots', () => {
  let close: (() => void) | undefined;
  afterEach(() => {
    close?.();
    close = undefined;
  });
  async function seeded() {
    const { db, sqlite } = createTestDb();
    close = () => sqlite.close();
    await seed(db);
    return db;
  }
  const now = new Date('2026-12-28T12:00:00Z');

  it('lists open roles first and keeps closed and filled ones apart, never drafts', async () => {
    const db = await seeded();
    for (const lang of ['en', 'es'] as const) {
      const view = await loadJobsIndex(db, lang);
      expect(view.open.map((job) => job.slug)).toEqual(['technical-sound-designer']);
      expect(view.past.map((job) => job.slug).sort()).toEqual(['concept-artist', 'qa-tester']);
    }
    const all = [...(await loadJobsIndex(db, 'en')).open, ...(await loadJobsIndex(db, 'en')).past];
    expect(all.some((job) => job.slug === 'gameplay-programmer')).toBe(false);
  });

  async function closeEnglishRole(db: Awaited<ReturnType<typeof seeded>>, slug: string) {
    const rows = await db
      .select()
      .from(publishedSnapshot)
      .where(eq(publishedSnapshot.entityId, slug))
      .all();
    const english = rows.find((row) => row.locale === 'en')!;
    await db
      .update(publishedSnapshot)
      .set({
        version: english.version + 1,
        data: JSON.stringify({ ...JSON.parse(english.data), status: 'closed' }),
      })
      .where(and(eq(publishedSnapshot.entityId, slug), eq(publishedSnapshot.locale, 'en')));
  }

  async function bumpEnglish(db: Awaited<ReturnType<typeof seeded>>, entityId: string) {
    const english = (
      await db
        .select()
        .from(publishedSnapshot)
        .where(eq(publishedSnapshot.entityId, entityId))
        .all()
    ).find((row) => row.locale === 'en')!;
    await db
      .update(publishedSnapshot)
      .set({ version: english.version + 1 })
      .where(and(eq(publishedSnapshot.entityId, entityId), eq(publishedSnapshot.locale, 'en')));
  }

  it('advertises only languages that answer 200, and agrees with the sitemap, under every policy', async () => {
    const seen: Record<string, unknown> = {};
    for (const stalePolicy of ['keep', 'hide', 'source'] as const) {
      const db = await seeded();
      await db.update(settings).set({ stalePolicy }).where(eq(settings.id, 1));
      await bumpEnglish(db, 'technical-sound-designer');
      await bumpEnglish(db, 'driftlight');
      const entries = await collectSitemapEntries(db, now);
      const listed = (path: string) => entries.find((entry) => entry.path === path)?.locales;
      const press = await loadPressKit(db, 'en', now);
      seen[stalePolicy] = {
        job: listed('/jobs/technical-sound-designer'),
        game: listed('/driftlight'),
        pressSitemap: listed('/press-kit'),
        pages: {
          jobEn: (await loadJob(db, 'en', 'technical-sound-designer'))?.alternates,
          jobEs: (await loadJob(db, 'es', 'technical-sound-designer'))?.alternates ?? null,
          gameEn: (await loadDriftlight(db, 'en'))?.alternates,
          gameEs: (await loadDriftlight(db, 'es'))?.alternates ?? null,
          pressEn: press && !press.embargoed ? press.alternates : null,
        },
      };
      close?.();
    }
    const both = ['en', 'es'];
    expect(seen).toEqual({
      keep: {
        job: both,
        game: both,
        pressSitemap: both,
        pages: { jobEn: both, jobEs: both, gameEn: both, gameEs: both, pressEn: both },
      },
      hide: {
        job: ['en'],
        game: ['en'],
        pressSitemap: ['en'],
        pages: { jobEn: ['en'], jobEs: null, gameEn: ['en'], gameEs: null, pressEn: ['en'] },
      },
      source: {
        job: both,
        game: both,
        pressSitemap: both,
        pages: { jobEn: both, jobEs: both, gameEn: both, gameEs: both, pressEn: both },
      },
    });
  });

  it('keeps advertising open roles in Spanish when hide removes their text', async () => {
    const db = await seeded();
    await db.update(settings).set({ stalePolicy: 'hide' }).where(eq(settings.id, 1));
    await bumpEnglish(db, 'technical-sound-designer');
    const spanish = await loadJobsIndex(db, 'es');
    expect(spanish.open).toEqual([]);
    expect(spanish.sourceOpenCount).toBe(1);
    expect((await loadJobsIndex(db, 'en')).sourceOpenCount).toBe(1);
  });

  it('shows an empty open list when the only open role is closed', async () => {
    const db = await seeded();
    await closeEnglishRole(db, 'technical-sound-designer');
    const view = await loadJobsIndex(db, 'en');
    expect(view.open).toEqual([]);
    expect(view.past).toHaveLength(3);
  });

  it('lets the English source decide the status when the Spanish translation is stale', async () => {
    const db = await seeded();
    await closeEnglishRole(db, 'technical-sound-designer');
    // The Spanish snapshot still says "open" at the old source version.
    const spanish = await loadJobsIndex(db, 'es');
    expect(spanish.open).toEqual([]);
    expect(spanish.past.map((job) => job.slug)).toContain('technical-sound-designer');
    expect(spanish.notices.stale).toBe(true);
    const detail = await loadJob(db, 'es', 'technical-sound-designer');
    expect(detail?.job.status).toBe('closed');
    expect(detail?.stale).toBe(true);
    const entries = await collectSitemapEntries(db, now);
    expect(
      entries.find((entry) => entry.path === '/jobs/technical-sound-designer')?.locales
    ).toEqual(['en', 'es']);
  });

  it('leaves the deadline line out once its day has passed, whatever the status', async () => {
    const db = await seeded();
    const before = new Date('2026-11-30T12:00:00Z');
    const after = new Date('2026-12-01T00:00:00Z');
    const early = await loadJobsIndex(db, 'en', before);
    expect(early.open[0]?.showDeadline).toBe(true);
    expect((await loadJob(db, 'en', 'technical-sound-designer', before))?.showDeadline).toBe(true);
    const late = await loadJobsIndex(db, 'es', after);
    expect(late.open.map((job) => job.slug)).toEqual(['technical-sound-designer']);
    expect(late.open[0]?.showDeadline).toBe(false);
    expect((await loadJob(db, 'es', 'technical-sound-designer', after))?.showDeadline).toBe(false);
  });

  it('returns one job with a validated apply target and null for unknown or draft slugs', async () => {
    const db = await seeded();
    const open = await loadJob(db, 'en', 'technical-sound-designer');
    expect(open?.job.status).toBe('open');
    expect(open?.apply).toEqual({
      kind: 'link',
      href: 'https://example.com/jobs/technical-sound-designer',
    });
    expect((await loadJob(db, 'en', 'qa-tester'))?.job.status).toBe('closed');
    for (const slug of ['gameplay-programmer', 'nobody', '../x', '', undefined]) {
      expect(await loadJob(db, 'en', slug)).toBeNull();
    }
  });

  it('serves a draft-status snapshot as not found even if one exists', async () => {
    const db = await seeded();
    const row = await db
      .select()
      .from(publishedSnapshot)
      .where(eq(publishedSnapshot.entityId, 'qa-tester'))
      .all();
    await db
      .update(publishedSnapshot)
      .set({ data: row[0]!.data.replace('"status":"closed"', '"status":"draft"') })
      .where(eq(publishedSnapshot.entityId, 'qa-tester'));
    expect(await loadJob(db, 'en', 'qa-tester')).toBeNull();
  });

  it('loads Driftlight with features from Home, roadmap and localized content', async () => {
    const db = await seeded();
    const en = await loadDriftlight(db, 'en');
    expect(en?.game.title).toBe('Driftlight');
    expect(en?.game.roadmap).toHaveLength(4);
    expect(en?.features?.items.length).toBeGreaterThan(0);
    const es = await loadDriftlight(db, 'es');
    expect(es?.game.releaseLabel).toContain('Acceso anticipado');
    expect(es?.gameFallback).toBe(false);
  });

  it('returns null for Driftlight when the game is not published', async () => {
    const db = await seeded();
    await db.delete(publishedSnapshot).where(eq(publishedSnapshot.entityType, 'game'));
    expect(await loadDriftlight(db, 'en')).toBeNull();
  });

  it('shows the press kit without an embargo row or after the embargo', async () => {
    const db = await seeded();
    const open = await loadPressKit(db, 'en', now);
    expect(open && !open.embargoed ? open.teamSize : 0).toBe(23);
    await db
      .insert(pressKit)
      .values({ id: 1, embargoUntil: new Date('2026-12-01T00:00:00Z'), status: 'idle' });
    const after = await loadPressKit(db, 'en', now);
    expect(after?.embargoed).toBe(false);
  });

  it('withholds every fact and description before the embargo ends', async () => {
    const db = await seeded();
    await db
      .insert(pressKit)
      .values({ id: 1, embargoUntil: new Date('2027-01-15T00:00:00Z'), status: 'idle' });
    const before = await loadPressKit(db, 'en', now);
    expect(before?.embargoed).toBe(true);
    expect(Object.keys(before ?? {}).sort()).toEqual(['email', 'embargoed', 'until']);
    expect(before?.email).toBe('press@lumen.example');
    const justAfter = await loadPressKit(db, 'es', new Date('2027-01-15T00:00:00Z'));
    expect(justAfter?.embargoed).toBe(false);
  });

  it('builds the sitemap from published content only', async () => {
    const db = await seeded();
    const entries = await collectSitemapEntries(db, now);
    const paths = entries.map((entry) => entry.path);
    expect(paths).toEqual(
      expect.arrayContaining(['/', '/team', '/jobs', '/driftlight', '/press-kit'])
    );
    expect(paths).toContain('/team/kai-moreno');
    expect(paths).toContain('/jobs/technical-sound-designer');
    expect(paths).toContain('/jobs/qa-tester');
    expect(paths).not.toContain('/jobs/gameplay-programmer');
    expect(entries.find((entry) => entry.path === '/team/pau-serra')?.locales).toEqual([
      'en',
      'es',
    ]);
  });

  it('leaves the press kit out of the sitemap during the embargo and hidden locales out', async () => {
    const db = await seeded();
    await db
      .insert(pressKit)
      .values({ id: 1, embargoUntil: new Date('2027-01-15T00:00:00Z'), status: 'idle' });
    await db.update(settings).set({ stalePolicy: 'hide' }).where(eq(settings.id, 1));
    const entries = await collectSitemapEntries(db, now);
    expect(entries.some((entry) => entry.path === '/press-kit')).toBe(false);
    expect(entries.find((entry) => entry.path === '/team/pau-serra')?.locales).toEqual(['en']);
    expect(entries.find((entry) => entry.path === '/team/kai-moreno')?.locales).toEqual(['en']);
  });
});
