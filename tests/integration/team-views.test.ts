import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { publishedSnapshot, settings, teamMember } from '../../src/db/schema';
import { seed } from '../../src/db/seed';
import { loadPerson, loadTeamIndex } from '../../src/features/team/server/views';
import { createTestDb } from '../helpers/db';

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

  it('hides a member whose snapshot is published but who is not in the published list', async () => {
    const db = await seeded();
    await db
      .update(publishedSnapshot)
      .set({ entityId: 'ghost' })
      .where(eq(publishedSnapshot.entityId, 'bo-silva'));
    expect(await loadPerson(db, 'en', 'ghost')).toBeNull();
    expect(await loadPerson(db, 'en', 'bo-silva')).toBeNull();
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
  });
});
