import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { publishedSnapshot, settings } from '../../src/db/schema';
import { seed } from '../../src/db/seed';
import { loadDriftlight } from '../../src/features/driftlight/server/views';
import { loadJob, loadJobsIndex } from '../../src/features/jobs/server/views';
import { loadPressKit } from '../../src/features/press-kit/server/views';
import { collectSitemapEntries } from '../../src/features/seo/server/sitemap';
import { isMemberPublic, listPublishedTeam } from '../../src/features/team/server/queries';
import { createTestDb } from '../helpers/db';

const now = new Date('2026-12-28T12:00:00Z');

describe('review fixes: server views', () => {
  let close: (() => void) | undefined;
  afterEach(() => {
    close?.();
    close = undefined;
  });
  async function seeded() {
    const { db, sqlite } = createTestDb();
    close = () => sqlite.close();
    await seed(db);
    return { db, sqlite };
  }
  async function rewritePayload(
    db: Awaited<ReturnType<typeof seeded>>['db'],
    entityId: string,
    locale: 'en' | 'es',
    patch: Record<string, unknown>
  ) {
    const where = and(
      eq(publishedSnapshot.entityId, entityId),
      eq(publishedSnapshot.locale, locale)
    );
    const row = await db.select().from(publishedSnapshot).where(where).get();
    await db
      .update(publishedSnapshot)
      .set({ data: JSON.stringify({ ...JSON.parse(row!.data), ...patch }) })
      .where(where);
  }

  it('withholds the press kit when the stored embargo date is unreadable', async () => {
    const { db, sqlite } = await seeded();
    sqlite.exec("INSERT INTO press_kit (id, embargo_until, status) VALUES (1, 'soon', 'idle')");
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const lang of ['en', 'es'] as const) {
      const view = await loadPressKit(db, lang, now);
      expect(view).toMatchObject({ embargoed: true, until: null });
      expect(JSON.stringify(view)).not.toContain('Driftlight');
    }
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('embargo'));
    expect(JSON.stringify(logged.mock.calls)).not.toContain('soon');
    logged.mockRestore();
    const paths = (await collectSitemapEntries(db, now)).map((entry) => entry.path);
    expect(paths).not.toContain('/press-kit');
  });

  it('treats an absent row and a NULL embargo as no embargo', async () => {
    const { db, sqlite } = await seeded();
    expect((await loadPressKit(db, 'en', now))?.embargoed).toBe(false);
    sqlite.exec("INSERT INTO press_kit (id, embargo_until, status) VALUES (1, NULL, 'idle')");
    expect((await loadPressKit(db, 'en', now))?.embargoed).toBe(false);
  });

  it('keeps the snapshot key as the identity of a job and a person in every language', async () => {
    const { db } = await seeded();
    await rewritePayload(db, 'technical-sound-designer', 'es', { slug: 'sound-designer' });
    await rewritePayload(db, 'kai-moreno', 'es', { slug: 'kai' });
    const spanish = await loadJobsIndex(db, 'es', now);
    expect(spanish.open.map((job) => job.slug)).toEqual(['technical-sound-designer']);
    expect((await loadJob(db, 'es', 'technical-sound-designer', now))?.job.slug).toBe(
      'technical-sound-designer'
    );
    expect((await listPublishedTeam(db, 'es')).map((member) => member.slug)).toContain(
      'kai-moreno'
    );
    const entries = await collectSitemapEntries(db, now);
    expect(
      entries.find((entry) => entry.path === '/jobs/technical-sound-designer')?.locales
    ).toEqual(['en', 'es']);
    expect(entries.map((entry) => entry.path)).not.toContain('/jobs/sound-designer');
    expect(entries.map((entry) => entry.path)).not.toContain('/team/kai');
  });

  it('counts the studio from the English roster in both languages', async () => {
    const { db } = await seeded();
    await db.update(settings).set({ stalePolicy: 'hide' }).where(eq(settings.id, 1));
    const english = await loadPressKit(db, 'en', now);
    const spanish = await loadPressKit(db, 'es', now);
    expect(english && !english.embargoed && english.teamSize).toBe(23);
    expect(spanish && !spanish.embargoed && spanish.teamSize).toBe(23);
  });

  it('reads the sitemap with a bounded number of queries', async () => {
    const { db, sqlite } = await seeded();
    const prepare = vi.spyOn(sqlite, 'prepare');
    await collectSitemapEntries(db, now);
    expect(prepare.mock.calls.length).toBeLessThan(30);
    prepare.mockRestore();
  });

  it('gives a Home grid without a heading a localized default in Driftlight', async () => {
    const { db } = await seeded();
    const rows = await db
      .select()
      .from(publishedSnapshot)
      .where(eq(publishedSnapshot.entityId, 'home'))
      .all();
    for (const row of rows) {
      const data = JSON.parse(row.data) as {
        sections: Array<{ kind: string; heading?: string | null }>;
      };
      for (const section of data.sections) if (section.kind === 'grid') section.heading = null;
      await db
        .update(publishedSnapshot)
        .set({ data: JSON.stringify(data) })
        .where(
          and(
            eq(publishedSnapshot.entityId, row.entityId),
            eq(publishedSnapshot.locale, row.locale)
          )
        );
    }
    for (const lang of ['en', 'es'] as const) {
      const view = await loadDriftlight(db, lang);
      expect(view?.features?.heading).toMatch(lang === 'en' ? /Features/ : /Características/);
    }
  });

  it('tells English-only pages from missing ones under the hide policy', async () => {
    const { db } = await seeded();
    await db.update(settings).set({ stalePolicy: 'hide' }).where(eq(settings.id, 1));
    for (const entityId of ['driftlight', 'technical-sound-designer', 'kai-moreno']) {
      const row = await db
        .select()
        .from(publishedSnapshot)
        .where(and(eq(publishedSnapshot.entityId, entityId), eq(publishedSnapshot.locale, 'en')))
        .get();
      await db
        .update(publishedSnapshot)
        .set({ version: row!.version + 1 })
        .where(and(eq(publishedSnapshot.entityId, entityId), eq(publishedSnapshot.locale, 'en')));
    }
    // Hidden in Spanish, public in English: the Spanish route can offer the English page.
    expect(await loadDriftlight(db, 'es')).toBeNull();
    expect(await loadDriftlight(db, 'en')).not.toBeNull();
    expect(await loadPressKit(db, 'es', now)).toBeNull();
    expect(await loadPressKit(db, 'en', now)).not.toBeNull();
    expect(await loadJob(db, 'es', 'technical-sound-designer', now)).toBeNull();
    expect(await loadJob(db, 'en', 'technical-sound-designer', now)).not.toBeNull();
    expect(await isMemberPublic(db, 'kai-moreno', 'es')).toBe(false);
    expect(await isMemberPublic(db, 'kai-moreno', 'en')).toBe(true);
    // Not public in English either (a draft, an unknown role): no English page to offer.
    expect(await loadJob(db, 'en', 'gameplay-programmer', now)).toBeNull();
    expect(await loadJob(db, 'en', 'nobody', now)).toBeNull();
    expect(await isMemberPublic(db, 'nobody', 'en')).toBe(false);
  });
});
