import { and, eq, lte, or, sql } from 'drizzle-orm';

import { authRateLimit } from '@/db/schema';

import { sign } from './crypto';

import type { Db } from '@/db';

const WINDOW_MS = 15 * 60 * 1000;
const PURGE_BATCH = 50;

export interface Limit {
  key: string;
  max: number;
}

/** A limit that admitted an attempt, and the window it was counted in. */
interface Reservation extends Limit {
  resetAt: Date;
}

/**
 * The network of `cf-connecting-ip`, which Cloudflare sets itself. Null when the header is missing:
 * never fall back to `x-forwarded-for` or similar, which the client can write. One IPv6 subscriber
 * usually controls a whole /64, so those addresses are counted by that prefix.
 */
export function clientNetwork(address: string | null) {
  if (!address) return null;
  if (!address.includes(':')) return address;
  const [head = '', tail] = address.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(zeros).fill('0'), ...right];
  // IPv4-mapped addresses would otherwise all share the ::/64 prefix.
  if (address.includes('.')) return groups.at(-1) ?? address;
  return groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':');
}

/**
 * Requests without an address share one counter of their own. They stay limited, and they cannot
 * use up the counter of a real network.
 */
const networkName = (network: string | null) => (network ? `network:${network}` : 'no-address');

/**
 * A browser that has already signed in to this account has only its own counter: other people on its
 * network, or attacking its account, cannot keep it out. Everyone else shares the other three.
 */
export function signInLimits(
  secret: string,
  { email, network, deviceId }: { email: string; network: string | null; deviceId: string | null }
): Limit[] {
  const key = (value: string) => sign(secret, 'rate-limit', value);
  if (deviceId) return [{ key: key(`sign-in:device:${deviceId}`), max: 10 }];
  const source = networkName(network);
  return [
    { key: key(`sign-in:${source}`), max: 30 },
    { key: key(`sign-in:pair:${email}:${source}`), max: 8 },
    { key: key(`sign-in:account:${email}`), max: 40 },
  ];
}

/** A usable link has its own counter, for the same reason. Guesses share their network's. */
export function linkLimits(
  secret: string,
  { tokenHash, network }: { tokenHash: string | null; network: string | null }
): Limit[] {
  const key = (value: string) => sign(secret, 'rate-limit', value);
  if (tokenHash) return [{ key: key(`link:token:${tokenHash}`), max: 10 }];
  return [{ key: key(`link:${networkName(network)}`), max: 20 }];
}

/**
 * Reserves one attempt in every limit, in order, before any password work. The upsert is a single
 * statement, so parallel requests cannot read the same count. A refused limit stops the walk:
 * blocked requests from one network do not use up the account's counter. The first refusal is
 * counted, to report it once; after that a full window is only read, neither written nor extended.
 */
export async function reserveAttempt(db: Db, limits: Limit[], now = Date.now()) {
  const reservations: Reservation[] = [];
  for (const { key, max } of limits) {
    const [row] = await db
      .insert(authRateLimit)
      .values({ key, count: 1, resetAt: new Date(now + WINDOW_MS) })
      .onConflictDoUpdate({
        target: authRateLimit.key,
        set: {
          count: sql`CASE WHEN reset_at <= ${now} THEN 1 ELSE count + 1 END`,
          resetAt: sql`CASE WHEN reset_at <= ${now} THEN ${now + WINDOW_MS} ELSE reset_at END`,
        },
        setWhere: or(lte(authRateLimit.resetAt, new Date(now)), lte(authRateLimit.count, max)),
      })
      .returning({ count: authRateLimit.count, resetAt: authRateLimit.resetAt });
    // No row: the counter was already past its maximum, so nothing was written.
    if (!row || row.count > max) {
      return { allowed: false, firstRefusal: row !== undefined } as const;
    }
    reservations.push({ key, max, resetAt: row.resetAt });
  }
  return { allowed: true, reservations } as const;
}

/**
 * Gives a reserved attempt back after a success, so ordinary use never adds up to a refusal. Only
 * in the window it was counted in, and not once that window has refused somebody: reopening it
 * would report the same refusal twice.
 */
export async function refundAttempt(db: Db, reservations: Reservation[]) {
  // Without a condition the update would reach every counter.
  if (reservations.length === 0) return;
  await db
    .update(authRateLimit)
    .set({ count: sql`max(count - 1, 0)` })
    .where(
      or(
        ...reservations.map(({ key, max, resetAt }) =>
          and(
            eq(authRateLimit.key, key),
            eq(authRateLimit.resetAt, resetAt),
            lte(authRateLimit.count, max)
          )
        )
      )
    );
}

/** Runs on refused attempts too, or a constant flood would keep old rows forever. */
export async function purgeExpiredLimits(db: Db, now = Date.now()) {
  await db.run(
    sql`DELETE FROM auth_rate_limit WHERE key IN (
      SELECT key FROM auth_rate_limit WHERE reset_at <= ${now} LIMIT ${PURGE_BATCH}
    )`
  );
}
