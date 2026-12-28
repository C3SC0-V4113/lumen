import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { publishedSnapshot, settings, teamMember } from '../../src/db/schema';
import { seed } from '../../src/db/seed';
import { listPublishedJobs, listSourceOpenJobs } from '../../src/features/jobs/server/queries';
import { listPublishedTeam, isMemberPublic } from '../../src/features/team/server/queries';
import { loadPerson, loadPersonLocales, loadTeamIndex } from '../../src/features/team/server/views';
import { createTestDb } from '../helpers/db';

import type { Db } from '../../src/db';

type Entry = { slug: string } & Record<string, unknown>;
type Snapshot = Record<string, unknown> & { members: Entry[] };

describe('team views from published snapshots', () => {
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
  const search = (query: string) => new URLSearchParams(query);

  async function editSnapshot(
    db: Db,
    type: 'team_list' | 'job' | 'game' | 'team_member',
    id: string,
    locale: 'en' | 'es',
    change: (data: Snapshot) => Snapshot,
    version?: number
  ) {
    const where = and(
      eq(publishedSnapshot.entityType, type),
      eq(publishedSnapshot.entityId, id),
      eq(publishedSnapshot.locale, locale)
    );
    const row = await db.select().from(publishedSnapshot).where(where).get();
    if (!row) throw new Error(`missing snapshot ${type}/${id}/${locale}`);
    await db
      .update(publishedSnapshot)
      .set({ data: JSON.stringify(change(JSON.parse(row.data))), version: version ?? row.version })
      .where(where);
  }
  const removeFromRoster = (db: Db, slug: string, locale: 'en' | 'es') =>
    editSnapshot(
      db,
      'team_list',
      'team',
      locale,
      (data) => ({
        members: data.members.filter((member) => member.slug !== slug),
      }),
      locale === 'en' ? 2 : undefined
    );

  it('lists everyone in published order with per-discipline counts', async () => {
    const db = await seeded();
    const view = await loadTeamIndex(db, 'en', search(''));
    expect(view.shown).toHaveLength(23);
    expect(view.total).toBe(23);
    expect(view.shown[0]?.slug).toBe('mar-ortega');
    expect(Object.values(view.counts).reduce((sum, count) => sum + count, 0)).toBe(23);
    expect(view.counts).toEqual({ art: 6, code: 5, design: 4, sound: 3, production: 5 });
    expect(view.notices).toEqual({ fallback: false, stale: false });
  });

  it('filters by discipline and by accent-insensitive search', async () => {
    const db = await seeded();
    const art = await loadTeamIndex(db, 'en', search('discipline=art'));
    expect(art.shown.every((member) => member.discipline === 'art')).toBe(true);
    expect(art.shown).toHaveLength(art.counts.art);
    const tomas = await loadTeamIndex(db, 'en', search('q=TOMAS'));
    expect(tomas.shown.map((member) => member.slug)).toEqual(['tomas-vidal']);
    const lucia = await loadTeamIndex(db, 'es', search('q=lucia&discipline=art'));
    expect(lucia.shown.map((member) => member.slug)).toEqual(['lucia-rivas']);
    const none = await loadTeamIndex(db, 'en', search('q=nobody'));
    expect(none.shown).toEqual([]);
    const unknown = await loadTeamIndex(db, 'en', search('discipline=nope&q='));
    expect(unknown.shown).toHaveLength(23);
  });

  it('localizes roles and surfaces notices only for the content on the page', async () => {
    const db = await seeded();
    const spanish = await loadTeamIndex(db, 'es', search(''));
    expect(spanish.shown.find((member) => member.slug === 'mar-ortega')?.role).toBe(
      'Dirección de arte'
    );
    // Pau Serra has no Spanish translation and Kai's is out of date.
    expect(spanish.notices).toEqual({ fallback: true, stale: true });
    const withoutThem = await loadTeamIndex(db, 'es', search('q=mar'));
    expect(withoutThem.notices).toEqual({ fallback: false, stale: false });
    const pau = await loadTeamIndex(db, 'es', search('q=pau'));
    expect(pau.notices).toEqual({ fallback: true, stale: false });
  });

  it('shows the open role only while one is open', async () => {
    const db = await seeded();
    const open = await loadTeamIndex(db, 'en', search(''));
    expect(open.openRoleCount).toBe(1);
    expect(open.openRole?.slug).toBe('technical-sound-designer');
    await db
      .update(publishedSnapshot)
      .set({ data: JSON.stringify({}) })
      .where(eq(publishedSnapshot.entityType, 'job'));
    const closed = await loadTeamIndex(db, 'en', search(''));
    expect(closed.openRoleCount).toBe(0);
    expect(closed.openRole).toBeNull();
  });

  it('never exposes a draft member that has no published snapshot', async () => {
    const db = await seeded();
    const now = new Date();
    await db.insert(teamMember).values({
      id: 'draft-dana',
      slug: 'draft-dana',
      discipline: 'art',
      city: null,
      portraitMediaId: null,
      sortOrder: 99,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    });
    expect((await loadTeamIndex(db, 'en', search('q=dana'))).shown).toEqual([]);
    expect(await loadPerson(db, 'en', 'draft-dana')).toBeNull();
  });

  it('hides a member whose snapshot is published but who was removed from the roster', async () => {
    const db = await seeded();
    await removeFromRoster(db, 'bo-silva', 'en');
    expect(await loadPerson(db, 'en', 'bo-silva')).toBeNull();
    expect(await loadPerson(db, 'es', 'bo-silva')).toBeNull();
    expect((await loadTeamIndex(db, 'en', search('q=bo silva'))).shown).toEqual([]);
  });

  it('omits a draft-only member even when the roster lists them', async () => {
    const db = await seeded();
    const now = new Date();
    await db.insert(teamMember).values({
      id: 'draft-dana',
      slug: 'draft-dana',
      discipline: 'art',
      city: null,
      portraitMediaId: null,
      sortOrder: 99,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    });
    await editSnapshot(
      db,
      'team_list',
      'team',
      'en',
      (data) => ({
        members: [
          ...data.members,
          {
            slug: 'draft-dana',
            name: 'Dana',
            role: 'Artist',
            discipline: 'art',
            portraitMediaId: null,
          },
        ],
      }),
      2
    );
    expect((await listPublishedTeam(db, 'en')).map((member) => member.slug)).not.toContain(
      'draft-dana'
    );
    expect(await loadPerson(db, 'en', 'draft-dana')).toBeNull();
  });

  it('returns a person with neighbours, credits, featured and social links', async () => {
    const db = await seeded();
    const kai = await loadPerson(db, 'en', 'kai-moreno');
    expect(kai?.member.name).toBe('Kai Moreno');
    expect(kai?.previous?.slug).toBe('teo-lindqvist');
    expect(kai?.next?.slug).toBe('ines-achebe');
    expect(kai?.creditGroups).toHaveLength(1);
    expect(kai?.creditGroups[0]?.title).toBe('Driftlight');
    expect(kai?.creditGroups[0]?.credits.map((credit) => credit.work)).toEqual([
      'Town stories',
      'Trade dialogue',
      'Spanish version',
    ]);
    expect(kai?.featured.map((link) => link.kind)).toEqual(['talk', 'interview', 'portfolio']);
    expect(kai?.social.map((link) => link.label)).toEqual(['Bluesky', 'LinkedIn']);
    expect(kai?.notices).toEqual({ fallback: false, stale: false });
  });

  it('has no previous at the first member and no next at the last', async () => {
    const db = await seeded();
    expect((await loadPerson(db, 'en', 'mar-ortega'))?.previous).toBeNull();
    const last = await loadPerson(db, 'en', 'rafa-duarte');
    expect(last?.next).toBeNull();
    expect(last?.previous?.slug).toBe('malik-grant');
    // Members without links or credits have no such sections to render.
    expect(last?.featured).toEqual([]);
    expect(last?.social).toEqual([]);
    expect(last?.creditGroups).toEqual([]);
  });

  it('serves Spanish content, a stale notice and an English fallback notice', async () => {
    const db = await seeded();
    const kai = await loadPerson(db, 'es', 'kai-moreno');
    expect(kai?.member.role).toBe('Diseño narrativo');
    expect(kai?.notices).toEqual({ fallback: false, stale: true });
    const pau = await loadPerson(db, 'es', 'pau-serra');
    expect(pau?.member.fallback).toBe(true);
    expect(pau?.member.role).toBe('Foley artist');
    expect(pau?.notices.fallback).toBe(true);
  });

  it('returns null for unknown or malformed slugs', async () => {
    const db = await seeded();
    for (const slug of ['nobody', '', 'KAI-MORENO', '../etc', undefined]) {
      expect(await loadPerson(db, 'en', slug)).toBeNull();
    }
  });

  it('follows the stale policy: hide removes stale and missing translations everywhere', async () => {
    const db = await seeded();
    await db.update(settings).set({ stalePolicy: 'hide' }).where(eq(settings.id, 1));
    expect(await loadPerson(db, 'es', 'kai-moreno')).toBeNull();
    expect(await loadPerson(db, 'es', 'pau-serra')).toBeNull();
    const view = await loadTeamIndex(db, 'es', search(''));
    expect(view.shown).toHaveLength(21);
    expect(view.total).toBe(21);
    expect((await loadPerson(db, 'es', 'mar-ortega'))?.next?.slug).toBe('teo-lindqvist');
    expect((await loadPerson(db, 'es', 'teo-lindqvist'))?.next?.slug).toBe('ines-achebe');
  });
  it('lets the English roster decide who is public in Spanish, even when the Spanish list is stale', async () => {
    const db = await seeded();
    await removeFromRoster(db, 'kai-moreno', 'en');
    expect(await loadPerson(db, 'en', 'kai-moreno')).toBeNull();
    expect(await loadPerson(db, 'es', 'kai-moreno')).toBeNull();
    for (const lang of ['en', 'es'] as const) {
      const view = await loadTeamIndex(db, lang, search(''));
      expect(view.shown.map((member) => member.slug)).not.toContain('kai-moreno');
      expect(view.total).toBe(22);
      const teo = await loadPerson(db, lang, 'teo-lindqvist');
      expect(teo?.next?.slug).toBe('ines-achebe');
    }
    expect((await listPublishedTeam(db, 'es')).map((member) => member.slug)).not.toContain(
      'kai-moreno'
    );
  });

  it('uses the localized roster only to order people already in the English roster', async () => {
    const db = await seeded();
    await editSnapshot(db, 'team_list', 'team', 'es', (data) => ({
      members: [
        data.members.at(-1) as Entry,
        { ...data.members[0], slug: 'not-in-english', name: 'Not Public' },
        ...data.members.slice(0, -1),
      ],
    }));
    const es = await listPublishedTeam(db, 'es');
    expect(es).toHaveLength(23);
    expect(es[0]?.slug).toBe('rafa-duarte');
    expect(es.map((member) => member.slug)).not.toContain('not-in-english');
    expect(await loadPerson(db, 'es', 'not-in-english')).toBeNull();
    expect((await loadPerson(db, 'es', 'rafa-duarte'))?.previous).toBeNull();
  });

  it('keeps an English-roster member in Spanish when the Spanish list lacks them', async () => {
    const db = await seeded();
    await removeFromRoster(db, 'mar-ortega', 'es');
    const es = await listPublishedTeam(db, 'es');
    expect(es.map((member) => member.slug)).toContain('mar-ortega');
    expect(es.at(-1)?.slug).toBe('mar-ortega');
  });

  it('decides which roles are open from the source job, not the translation', async () => {
    const db = await seeded();
    await editSnapshot(
      db,
      'job',
      'technical-sound-designer',
      'en',
      (data) => ({ ...data, status: 'closed' }),
      2
    );
    for (const lang of ['en', 'es'] as const) {
      expect(await listPublishedJobs(db, lang, { status: 'open' })).toEqual([]);
      const view = await loadTeamIndex(db, lang, search(''));
      expect(view.openRoleCount).toBe(0);
      expect(view.openRole).toBeNull();
    }
    const all = await listPublishedJobs(db, 'es');
    expect(all[0]?.status).toBe('closed');
  });

  it('opens a role in Spanish when the source job opens, whatever the translation says', async () => {
    const db = await seeded();
    await editSnapshot(db, 'job', 'technical-sound-designer', 'es', (data) => ({
      ...data,
      status: 'closed',
    }));
    expect(await listPublishedJobs(db, 'es', { status: 'open' })).toHaveLength(1);
  });

  it('flags a stale game title shown in the credits, and ignores games that are not shown', async () => {
    const db = await seeded();
    await editSnapshot(db, 'team_member', 'kai-moreno', 'es', (data) => data);
    await db
      .update(publishedSnapshot)
      .set({ sourceVersion: 3 })
      .where(
        and(
          eq(publishedSnapshot.entityType, 'team_member'),
          eq(publishedSnapshot.entityId, 'kai-moreno'),
          eq(publishedSnapshot.locale, 'es')
        )
      );
    expect((await loadPerson(db, 'es', 'kai-moreno'))?.notices.stale).toBe(false);
    await editSnapshot(db, 'game', 'driftlight', 'en', (data) => data, 2);
    expect((await loadPerson(db, 'es', 'kai-moreno'))?.notices.stale).toBe(true);
    expect((await loadPerson(db, 'es', 'mar-ortega'))?.notices.stale).toBe(false);
  });

  it('keeps an open role advertised under hide while its translation is stale', async () => {
    const db = await seeded();
    await editSnapshot(db, 'job', 'technical-sound-designer', 'en', (data) => data, 2);
    await db.update(settings).set({ stalePolicy: 'hide' }).where(eq(settings.id, 1));
    expect(await listPublishedJobs(db, 'es', { status: 'open' })).toEqual([]);
    expect(await listSourceOpenJobs(db)).toHaveLength(1);
    const view = await loadTeamIndex(db, 'es', search(''));
    expect(view.openRoleCount).toBe(1);
    expect(view.openRole).toBeNull();
    const english = await loadTeamIndex(db, 'en', search(''));
    expect(english.openRole?.slug).toBe('technical-sound-designer');
  });

  it('lists only the languages in which a profile is public', async () => {
    const db = await seeded();
    expect(await loadPersonLocales(db, 'en', 'kai-moreno')).toEqual(['en', 'es']);
    expect(await loadPersonLocales(db, 'es', 'kai-moreno')).toEqual(['en', 'es']);
    await db.update(settings).set({ stalePolicy: 'hide' }).where(eq(settings.id, 1));
    expect(await loadPersonLocales(db, 'en', 'kai-moreno')).toEqual(['en']);
    expect(await loadPersonLocales(db, 'en', 'pau-serra')).toEqual(['en']);
    expect(await loadPersonLocales(db, 'en', 'mar-ortega')).toEqual(['en', 'es']);
    expect(await loadPersonLocales(db, 'es', 'nobody')).toEqual(['es']);
  });

  it('checks availability the same way the full profile does', async () => {
    const db = await seeded();
    for (const stalePolicy of ['keep', 'hide', 'source'] as const) {
      await db.update(settings).set({ stalePolicy }).where(eq(settings.id, 1));
      for (const slug of ['kai-moreno', 'pau-serra', 'mar-ortega', 'nobody']) {
        for (const lang of ['en', 'es'] as const) {
          expect(await isMemberPublic(db, slug, lang), `${stalePolicy} ${lang} ${slug}`).toBe(
            (await loadPerson(db, lang, slug)) !== null
          );
        }
      }
    }
  });

  it('gives a fallback member a featured link whose label is English', async () => {
    const db = await seeded();
    const pau = await loadPerson(db, 'es', 'pau-serra');
    expect(pau?.member.fallback).toBe(true);
    expect(pau?.featured.map((link) => link.label)).toEqual(['Foley reel']);
  });
});
