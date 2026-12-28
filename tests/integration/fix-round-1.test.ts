import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { publishedSnapshot, settings } from '../../src/db/schema';
import { seed } from '../../src/db/seed';
import { loadDriftlight } from '../../src/features/driftlight/server/views';
import { loadJob, loadJobsIndex } from '../../src/features/jobs/server/views';
import { loadPressKit } from '../../src/features/press-kit/server/views';
import { collectSitemapEntries } from '../../src/features/seo/server/sitemap';
import { isMemberPublic, listPublishedTeam } from '../../src/features/team/server/queries';
import { loadPerson, loadPersonLocales } from '../../src/features/team/server/views';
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

  it('withholds the press kit for every stored value that is not an integer date', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const stored of ["'soon'", "X'00'", '1.5', '1e999', "'1700000000000x'"]) {
      const { db, sqlite } = await seeded();
      sqlite.exec(
        `INSERT INTO press_kit (id, embargo_until, status) VALUES (1, ${stored}, 'idle')`
      );
      for (const lang of ['en', 'es'] as const) {
        const view = await loadPressKit(db, lang, now);
        expect(view).toMatchObject({ embargoed: true, until: null });
        expect(JSON.stringify(view)).not.toContain('Driftlight');
      }
      const paths = (await collectSitemapEntries(db, now)).map((entry) => entry.path);
      expect(paths).not.toContain('/press-kit');
      close?.();
    }
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('embargo'));
    expect(JSON.stringify(logged.mock.calls)).not.toContain('soon');
    logged.mockRestore();
  });

  it('releases the kit for a valid past integer and holds it for a future one', async () => {
    const { db, sqlite } = await seeded();
    sqlite.exec(
      `INSERT INTO press_kit (id, embargo_until, status) VALUES (1, ${now.getTime() - 1000}, 'idle')`
    );
    expect((await loadPressKit(db, 'en', now))?.embargoed).toBe(false);
    sqlite.exec(`UPDATE press_kit SET embargo_until = ${now.getTime() + 60_000}`);
    expect(await loadPressKit(db, 'en', now)).toMatchObject({ embargoed: true });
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

  async function removeSnapshot(
    db: Awaited<ReturnType<typeof seeded>>['db'],
    entityId: string,
    locale: 'en' | 'es'
  ) {
    await db
      .delete(publishedSnapshot)
      .where(and(eq(publishedSnapshot.entityId, entityId), eq(publishedSnapshot.locale, locale)));
  }

  it('serves nothing in Spanish when its English snapshot is gone', async () => {
    for (const removeBoth of [false, true]) {
      const { db } = await seeded();
      await db.update(settings).set({ stalePolicy: 'hide' }).where(eq(settings.id, 1));
      for (const id of ['driftlight', 'kai-moreno']) {
        await removeSnapshot(db, id, 'en');
        if (removeBoth) await removeSnapshot(db, id, 'es');
      }
      expect(await loadDriftlight(db, 'es')).toBeNull();
      expect(await loadPressKit(db, 'es', now)).toBeNull();
      expect(await isMemberPublic(db, 'kai-moreno', 'es')).toBe(false);
      expect((await listPublishedTeam(db, 'es')).map((member) => member.slug)).not.toContain(
        'kai-moreno'
      );
      const paths = (await collectSitemapEntries(db, now)).map((entry) => entry.path);
      expect(paths).not.toContain('/driftlight');
      expect(paths).not.toContain('/press-kit');
      expect(paths).not.toContain('/team/kai-moreno');
      close?.();
    }
  });

  it('skips a snapshot key that is not a valid slug', async () => {
    const { db } = await seeded();
    for (const locale of ['en', 'es'] as const) {
      await db
        .update(publishedSnapshot)
        .set({ entityId: 'bad_slug' })
        .where(
          and(
            eq(publishedSnapshot.entityId, 'technical-sound-designer'),
            eq(publishedSnapshot.locale, locale)
          )
        );
      await db
        .update(publishedSnapshot)
        .set({ entityId: 'bad_person' })
        .where(
          and(eq(publishedSnapshot.entityId, 'kai-moreno'), eq(publishedSnapshot.locale, locale))
        );
    }
    expect((await loadJobsIndex(db, 'es', now)).open).toEqual([]);
    expect((await loadJobsIndex(db, 'es', now)).sourceOpenCount).toBe(0);
    expect(await isMemberPublic(db, 'bad_person', 'en')).toBe(false);
    const entries = (await collectSitemapEntries(db, now)).map((entry) => entry.path);
    expect(entries).not.toContain('/jobs/bad_slug');
    expect(entries.some((path) => path.includes('bad_'))).toBe(false);
  });

  it('keeps valid key and payload mismatches readable by key across games and people', async () => {
    const { db } = await seeded();
    await rewritePayload(db, 'driftlight', 'es', { slug: 'other-game' });
    await rewritePayload(db, 'kai-moreno', 'es', { slug: 'kai' });
    expect((await loadDriftlight(db, 'es'))?.game.slug).toBe('driftlight');
    const person = await loadPerson(db, 'es', 'kai-moreno');
    expect(person?.member.slug).toBe('kai-moreno');
    expect([person?.previous?.slug, person?.next?.slug].join()).not.toContain('kai,');
    expect(await loadPersonLocales(db, 'es', 'kai-moreno')).toEqual(['en', 'es']);
    expect((await listPublishedTeam(db, 'es')).every((member) => member.slug !== 'kai')).toBe(true);
  });

  async function rewriteEnglish(db: Awaited<ReturnType<typeof seeded>>['db'], entityId: string) {
    await db
      .update(publishedSnapshot)
      .set({ data: '{}' })
      .where(and(eq(publishedSnapshot.entityId, entityId), eq(publishedSnapshot.locale, 'en')));
  }

  it('treats a blank grid heading as absent', async () => {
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
      for (const section of data.sections) if (section.kind === 'grid') section.heading = '   ';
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
      expect(view?.features?.headingIsContent).toBe(false);
    }
  });

  it('requires a schema-valid English snapshot for Spanish content, in every reader', async () => {
    const { db } = await seeded();
    await rewriteEnglish(db, 'kai-moreno');
    expect(await isMemberPublic(db, 'kai-moreno', 'en')).toBe(false);
    expect(await isMemberPublic(db, 'kai-moreno', 'es')).toBe(false);
    expect(await loadPerson(db, 'es', 'kai-moreno')).toBeNull();
    expect((await listPublishedTeam(db, 'es')).map((member) => member.slug)).not.toContain(
      'kai-moreno'
    );
    const paths = (await collectSitemapEntries(db, now)).map((entry) => entry.path);
    expect(paths).not.toContain('/team/kai-moreno');
  });
});
