import { inArray, sql } from 'drizzle-orm';

import { authRateLimit } from '@/db/schema';

import { sign } from './crypto';

import type { Db } from '@/db';

const WINDOW_MS = 15 * 60 * 1000;
const PURGE_BATCH = 50;

export interface Limit {
  key: string;
  max: number;
}

/** One IPv6 subscriber usually controls a whole /64, so addresses are counted by that prefix. */
export function clientNetwork(address: string | null) {
  if (!address) return 'unknown';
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

export function signInLimits(
  secret: string,
  { email, network, deviceId }: { email: string; network: string; deviceId: string | null }
): Limit[] {
  const key = (value: string) => sign(secret, 'rate-limit', value);
  const address = { key: key(`sign-in:network:${network}`), max: 30 };
  if (deviceId) return [address, { key: key(`sign-in:device:${deviceId}`), max: 10 }];
  return [
    address,
    { key: key(`sign-in:pair:${email}:${network}`), max: 8 },
    { key: key(`sign-in:account:${email}`), max: 40 },
  ];
}

export function linkLimits(secret: string, network: string): Limit[] {
  return [{ key: sign(secret, 'rate-limit', `link:network:${network}`), max: 20 }];
}

/**
 * Reserves one attempt in every limit, in order, before any password work. The upsert is a single
 * statement, so parallel requests cannot read the same count. A refused limit stops the walk:
 * blocked requests from one network do not use up the account's counter. Hammering a full window
 * does not extend it.
 */
export async function reserveAttempt(db: Db, limits: Limit[], now = Date.now()) {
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
      })
      .returning({ count: authRateLimit.count });
    if (!row || row.count > max) {
      return { allowed: false, firstRefusal: row?.count === max + 1 } as const;
    }
  }
  return { allowed: true } as const;
}

/** Gives the reserved attempt back after a success, so ordinary use never adds up to a refusal. */
export async function refundAttempt(db: Db, limits: Limit[]) {
  await db
    .update(authRateLimit)
    .set({ count: sql`max(count - 1, 0)` })
    .where(
      inArray(
        authRateLimit.key,
        limits.map(({ key }) => key)
      )
    );
}

/** Each attempt writes at most three rows and removes up to fifty expired ones. */
export async function purgeExpiredLimits(db: Db, now = Date.now()) {
  await db.run(
    sql`DELETE FROM auth_rate_limit WHERE key IN (
      SELECT key FROM auth_rate_limit WHERE reset_at <= ${now} LIMIT ${PURGE_BATCH}
    )`
  );
}
