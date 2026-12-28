import { and, asc, count, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';

import { jobStates, publicationStates } from '@/db/enums';
import {
  contentRevision,
  game,
  job,
  mediaAsset,
  page,
  publishedSnapshot,
  teamMember,
  user,
} from '@/db/schema';
import { canSomewhere, scopeOf, type Subject } from '@/features/auth/shared/permissions';

import type { CountedSection, NavCounts } from '../shared/navigation';
import type { Db } from '@/db';
import type { entityTypes, locales } from '@/db/enums';

/** How many entries each list shows. The total is always shown next to it. */
const LIST_LIMIT = 5;

export type EntityType = (typeof entityTypes)[number];
type PublicationState = (typeof publicationStates)[number];
type JobState = (typeof jobStates)[number];

export interface AttentionItem {
  type: EntityType;
  id: string;
  /** Null when the entry has no name of its own, like the home page. */
  name: string | null;
}
export interface ReviewItem extends AttentionItem {
  /** One entry can have several revisions waiting. */
  revision: string;
  locale: (typeof locales)[number];
  sentAt: Date;
}
export interface SpanishItem extends AttentionItem {
  state: 'missing' | 'outdated';
}
interface List<Item> {
  total: number;
  items: Item[];
}
export interface StateCount<State extends string> {
  state: State;
  total: number;
}

export interface Overview {
  /** Null when the role does not review. */
  review: List<ReviewItem> | null;
  /** Null when the role does not write Spanish. */
  spanish: List<SpanishItem> | null;
  /** Null when the role does not see the content sections. */
  content: {
    team: StateCount<PublicationState>[];
    games: StateCount<PublicationState>[];
    jobs: StateCount<JobState>[];
  } | null;
  /** For people who only edit their own profile. `state` is null when none is linked. */
  profile: { state: PublicationState | null } | null;
}

const counters: Record<CountedSection, (db: Db) => ReturnType<Db['$count']>> = {
  pages: (db) => db.$count(page),
  team: (db) => db.$count(teamMember),
  games: (db) => db.$count(game),
  jobs: (db) => db.$count(job),
  media: (db) => db.$count(mediaAsset),
  people: (db) => db.$count(user, eq(user.active, true)),
};

/** The numbers beside the menu, in one query, or none when nothing is asked. */
export async function getNavCounts(db: Db, sections: CountedSection[]): Promise<NavCounts> {
  if (sections.length === 0) return {};
  const columns = Object.fromEntries(sections.map((section) => [section, counters[section](db)]));
  const [row] = await db.select(columns).from(sql`(select 1)`);
  return row;
}

const nameIn = (column: typeof publishedSnapshot.data | typeof contentRevision.data) =>
  sql<
    string | null
  >`coalesce(json_extract(${column}, '$.name'), json_extract(${column}, '$.title'))`;

function list<Item>(rows: { item: Item; total: number }[]): List<Item> {
  return { total: rows[0]?.total ?? 0, items: rows.map(({ item }) => item) };
}

async function waitingForReview(db: Db): Promise<List<ReviewItem>> {
  const rows = await db
    .select({
      item: {
        type: contentRevision.entityType,
        id: contentRevision.entityId,
        name: nameIn(contentRevision.data),
        revision: contentRevision.id,
        locale: contentRevision.locale,
        sentAt: contentRevision.createdAt,
      },
      total: sql<number>`count(*) over ()`,
    })
    .from(contentRevision)
    .where(eq(contentRevision.state, 'review'))
    .orderBy(asc(contentRevision.createdAt), asc(contentRevision.id))
    .limit(LIST_LIMIT);
  return list(rows);
}

/** Published English without Spanish, or whose Spanish translates an older version. */
async function needingSpanish(db: Db): Promise<List<SpanishItem>> {
  const spanish = alias(publishedSnapshot, 'spanish');
  const rows = await db
    .select({
      item: {
        type: publishedSnapshot.entityType,
        id: publishedSnapshot.entityId,
        name: nameIn(publishedSnapshot.data),
        state: sql<
          'missing' | 'outdated'
        >`case when ${spanish.entityId} is null then 'missing' else 'outdated' end`,
      },
      total: sql<number>`count(*) over ()`,
    })
    .from(publishedSnapshot)
    .leftJoin(
      spanish,
      and(
        eq(spanish.entityType, publishedSnapshot.entityType),
        eq(spanish.entityId, publishedSnapshot.entityId),
        eq(spanish.locale, 'es')
      )
    )
    .where(
      and(
        eq(publishedSnapshot.locale, 'en'),
        or(
          isNull(spanish.entityId),
          lt(sql`coalesce(${spanish.sourceVersion}, 0)`, publishedSnapshot.version)
        )
      )
    )
    .orderBy(asc(publishedSnapshot.publishedAt), asc(publishedSnapshot.entityId))
    .limit(LIST_LIMIT);
  return list(rows);
}

/** In the order an entry goes through them, so the badges do not move when the numbers change. */
function inOrder<State extends string>(states: readonly State[], rows: StateCount<State>[]) {
  return rows.toSorted((a, b) => states.indexOf(a.state) - states.indexOf(b.state));
}

async function contentStates(db: Db) {
  const [team, games, jobs] = await db.batch([
    db
      .select({ state: teamMember.status, total: count() })
      .from(teamMember)
      .groupBy(teamMember.status),
    db.select({ state: game.status, total: count() }).from(game).groupBy(game.status),
    db.select({ state: job.status, total: count() }).from(job).groupBy(job.status),
  ]);
  return {
    team: inOrder(publicationStates, team),
    games: inOrder(publicationStates, games),
    jobs: inOrder(jobStates, jobs),
  };
}

async function ownProfile(db: Db, teamMemberId: string | null) {
  if (!teamMemberId) return { state: null };
  const row = await db
    .select({ state: teamMember.status })
    .from(teamMember)
    .where(eq(teamMember.id, teamMemberId))
    .get();
  return { state: row?.state ?? null };
}

/** What the start page shows to this person. Nothing is read for a role that may not see it. */
export async function getOverview(db: Db, person: Subject): Promise<Overview> {
  const { role, teamMemberId } = person;
  const [review, spanish, content, profile] = await Promise.all([
    canSomewhere(role, 'profile.approve') ? waitingForReview(db) : null,
    canSomewhere(role, 'content.edit') ? needingSpanish(db) : null,
    canSomewhere(role, 'content.view') ? contentStates(db) : null,
    scopeOf(role, 'profile.edit') === 'own' ? ownProfile(db, teamMemberId) : null,
  ]);
  return { review, spanish, content, profile };
}

/** The menu counts that an overview already holds, so the menu does not read them again. */
export function contentTotals(overview: Overview | null): NavCounts {
  if (!overview?.content) return {};
  const total = (states: StateCount<string>[]) =>
    states.reduce((sum, state) => sum + state.total, 0);
  const { team, games, jobs } = overview.content;
  return { team: total(team), games: total(games), jobs: total(jobs) };
}
