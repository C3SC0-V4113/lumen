// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { getDb } from '@/db';
import { contentRevision, job, page, publishedSnapshot, teamMember, user } from '@/db/schema';
import { contentTotals, getNavCounts, getOverview } from '@/features/cms/server/overview';
import { countedSections } from '@/features/cms/shared/navigation';

import { createLocalD1 } from '../helpers/d1';

import type { Db } from '@/db';
import type { publicationStates, UserRole } from '@/db/enums';

let db: Db;
let dispose: () => Promise<void>;
let d1: D1Database;
const now = new Date('2026-12-01T00:00:00Z');
const as = (role: UserRole, teamMemberId: string | null = null) =>
  getOverview(db, { role, teamMemberId });

async function addMember(id: string, status: (typeof publicationStates)[number]) {
  await db.insert(teamMember).values({
    id,
    slug: id,
    discipline: 'art',
    sortOrder: 0,
    status,
    createdAt: now,
    updatedAt: now,
  });
}

function publish(id: string, locale: 'en' | 'es', version: number, sourceVersion?: number) {
  return db.insert(publishedSnapshot).values({
    entityType: 'team_member',
    entityId: id,
    locale,
    version,
    sourceVersion,
    data: JSON.stringify({ name: `Name of ${id}` }),
    publishedAt: now,
  });
}

beforeAll(async () => {
  ({ db, d1, dispose } = await createLocalD1());
}, 60_000);

afterAll(() => dispose());

describe('the overview of an empty site', () => {
  it('has empty lists instead of failing', async () => {
    expect(await as('admin')).toEqual({
      review: { total: 0, items: [] },
      spanish: { total: 0, items: [] },
      content: { team: [], games: [], jobs: [] },
      profile: null,
    });
    expect(await getNavCounts(db, countedSections('admin'))).toEqual({
      pages: 0,
      team: 0,
      games: 0,
      jobs: 0,
      media: 0,
      people: 0,
    });
  });
});

describe('the overview', () => {
  beforeAll(async () => {
    await addMember('current', 'published');
    await addMember('stale', 'published');
    await addMember('missing', 'review');
    await publish('current', 'en', 3);
    await publish('current', 'es', 1, 3);
    await publish('stale', 'en', 3);
    await publish('stale', 'es', 2, 2);
    await publish('missing', 'en', 1);
    await db.insert(publishedSnapshot).values({
      entityType: 'home',
      entityId: 'home',
      locale: 'en',
      version: 1,
      data: '{"sections":[]}',
      publishedAt: new Date(now.getTime() - 1),
    });
    await db.insert(page).values({ id: 'home', slug: 'home', kind: 'sections' });
    await db.insert(job).values({
      id: 'job',
      slug: 'job',
      discipline: 'art',
      status: 'open',
      applyUrl: 'https://example.com',
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(user).values(
      [true, false].map((active) => ({
        id: `user-${active}`,
        name: 'Person',
        email: `${active}@example.com`,
        role: 'editor' as const,
        active,
        createdAt: now,
        updatedAt: now,
      }))
    );
    for (let version = 1; version <= 7; version += 1)
      await db.insert(contentRevision).values({
        id: `revision-${version}`,
        entityType: 'team_member',
        entityId: 'current',
        locale: 'en',
        version,
        data: JSON.stringify({ name: 'Name of current' }),
        state: version === 1 ? 'published' : 'review',
        createdAt: new Date(now.getTime() - version),
      });
  });

  it('lists what is missing in Spanish or behind the English', async () => {
    const { spanish } = await as('translator');
    expect(spanish).toEqual({
      total: 3,
      items: [
        { type: 'home', id: 'home', name: null, state: 'missing' },
        { type: 'team_member', id: 'missing', name: 'Name of missing', state: 'missing' },
        { type: 'team_member', id: 'stale', name: 'Name of stale', state: 'outdated' },
      ],
    });
  });

  it('lists the oldest pending reviews and counts all of them', async () => {
    const { review } = await as('editor');
    expect(review?.total).toBe(6);
    expect(review?.items).toHaveLength(5);
    expect(review?.items[0]).toEqual({
      type: 'team_member',
      id: 'current',
      name: 'Name of current',
      revision: 'revision-7',
      locale: 'en',
      sentAt: new Date(now.getTime() - 7),
    });
  });

  it('counts content by state, and only active people', async () => {
    const { content } = await as('admin');
    expect(content).toEqual({
      team: [
        { state: 'review', total: 1 },
        { state: 'published', total: 2 },
      ],
      games: [],
      jobs: [{ state: 'open', total: 1 }],
    });
    expect(contentTotals(await as('admin'))).toEqual({ team: 3, games: 0, jobs: 1 });
    expect(contentTotals(await as('contributor'))).toEqual({});
    expect(await getNavCounts(db, countedSections('admin'))).toMatchObject({
      pages: 1,
      team: 3,
      jobs: 1,
      people: 1,
    });
  });

  it('reads only the tables of the counts it was asked for', async () => {
    const prepare = vi.fn((query: string) => d1.prepare(query));
    const watched = getDb({ prepare } as unknown as D1Database);
    expect(await getNavCounts(watched, [])).toEqual({});
    expect(prepare).not.toHaveBeenCalled();

    expect(await getNavCounts(watched, ['pages'])).toEqual({ pages: 1 });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls[0][0]).toContain('"page"');
    expect(prepare.mock.calls[0][0]).not.toMatch(/"(?:team_member|game|job|media_asset|user)"/);
  });

  it('gives each role only what it may see', async () => {
    expect((await as('translator')).review).toBeNull();
    expect(await as('contributor', 'missing')).toEqual({
      review: null,
      spanish: null,
      content: null,
      profile: { state: 'review' },
    });
    expect((await as('contributor')).profile).toEqual({ state: null });
  });
});
