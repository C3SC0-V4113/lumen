import { z } from 'zod';

import { disciplines } from '../../../db/enums';

export type Discipline = (typeof disciplines)[number];

const teamParamsSchema = z.object({
  discipline: z.enum(disciplines).optional().catch(undefined),
  q: z.string().trim().max(80).catch(''),
});

export type TeamParams = z.infer<typeof teamParamsSchema>;

/** Reads the shareable filter state. Unknown or oversized values fall back to "everyone". */
export function parseTeamParams(search: URLSearchParams): TeamParams {
  return teamParamsSchema.parse({
    discipline: search.get('discipline') ?? undefined,
    q: search.get('q') ?? '',
  });
}

/** Builds the query string for a filter state, leaving out empty values. */
export function teamQuery(params: Partial<TeamParams>): string {
  const query = new URLSearchParams();
  if (params.discipline) query.set('discipline', params.discipline);
  if (params.q) query.set('q', params.q);
  const value = query.toString();
  return value ? `?${value}` : '';
}

const slugSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
  .max(64);

export function parseMemberSlug(value: unknown): string | null {
  const parsed = slugSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
