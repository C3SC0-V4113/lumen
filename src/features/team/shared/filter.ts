import { disciplines } from '../../../db/enums';

import type { Discipline, TeamParams } from './params';

interface Listed {
  name: string;
  discipline: Discipline;
}

/** Lowercases and strips accents so "tomas" finds "Tomás". */
export function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/**
 * Applies the search and the discipline filter. Discipline counts follow the search, so each
 * chip announces exactly how many people it would show.
 */
export function filterTeam<T extends Listed>(members: readonly T[], params: TeamParams) {
  const needle = normalizeSearch(params.q);
  const matching = needle
    ? members.filter((member) => normalizeSearch(member.name).includes(needle))
    : [...members];
  const counts = Object.fromEntries(
    disciplines.map((discipline) => [
      discipline,
      matching.filter((member) => member.discipline === discipline).length,
    ])
  ) as Record<Discipline, number>;
  const shown = params.discipline
    ? matching.filter((member) => member.discipline === params.discipline)
    : matching;
  return {
    shown,
    counts,
    matchingTotal: matching.length,
    total: members.length,
    filtered: needle !== '' || params.discipline !== undefined,
  };
}

interface Neighbor {
  slug: string;
  name: string;
}

/** The people before and after `slug` in published order. There is no wrap-around. */
export function getNeighbors<T extends Neighbor>(members: readonly T[], slug: string) {
  const index = members.findIndex((member) => member.slug === slug);
  const pick = (member: T | undefined) =>
    member ? { slug: member.slug, name: member.name } : null;
  return {
    previous: index > 0 ? pick(members[index - 1]) : null,
    next: index >= 0 ? pick(members[index + 1]) : null,
  };
}
