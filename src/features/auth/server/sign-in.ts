import { APIError } from 'better-auth/api';
import { eq, sql } from 'drizzle-orm';

import { user } from '@/db/schema';

import { auditEntry } from './audit';
import { createAuth } from './auth';
import { purgeExpiredLimits, refundAttempt, reserveAttempt, signInLimits } from './rate-limit';
import { trustedDeviceId, type ProvenAccount } from './trusted-device';

import type { Db } from '@/db';

const PURGE_BATCH = 50;

interface SignInOptions {
  db: Db;
  secret: string;
  origin: string;
  headers: Headers;
  network: string | null;
  /** The browser's device cookie, not yet checked. */
  device: string | null;
}

type SignInOutcome =
  | { kind: 'signed-in'; setCookies: string[]; device: ProvenAccount & { id: string | null } }
  | { kind: 'rejected' }
  | { kind: 'limited' };

async function purgeExpired(db: Db) {
  await Promise.all([
    purgeExpiredLimits(db),
    db.run(
      sql`DELETE FROM session WHERE id IN (
        SELECT id FROM session WHERE expires_at <= ${Date.now()} LIMIT ${PURGE_BATCH}
      )`
    ),
  ]);
}

export async function signIn(
  { db, secret, origin, headers, network, device }: SignInOptions,
  { email, password }: { email: string; password: string }
): Promise<SignInOutcome> {
  // The version is read before the password check. A reset or deactivation that lands in between
  // raises it, and the session created below is then void from the start.
  const [account] = await db
    .select({ userId: user.id, active: user.active, credentialVersion: user.credentialVersion })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);
  const deviceId = trustedDeviceId(device, secret, account);
  const reserved = await reserveAttempt(db, signInLimits(secret, { email, network, deviceId }));
  const audit = (action: 'auth.sign_in' | 'auth.sign_in_failed' | 'auth.sign_in_limited') =>
    auditEntry(db, {
      action,
      actorId: action === 'auth.sign_in' ? (account?.userId ?? null) : null,
      entityType: 'user',
      entityId: account?.userId ?? 'unknown',
    });

  await purgeExpired(db);
  if (!reserved.allowed) {
    // One row per window: a flood must not grow the audit log.
    if (reserved.firstRefusal) await audit('auth.sign_in_limited');
    return { kind: 'limited' };
  }

  const auth = createAuth({
    db,
    secret,
    origin,
    credentialVersion: account?.active ? account.credentialVersion : null,
  });
  let setCookies: string[];
  try {
    // Better Auth hashes the password even when the address is unknown, so both take as long.
    const result = await auth.api.signInEmail({
      body: { email, password },
      headers,
      returnHeaders: true,
    });
    setCookies = result.headers.getSetCookie();
  } catch (error) {
    if (!(error instanceof APIError) || error.statusCode >= 500) throw error;
    await audit('auth.sign_in_failed');
    return { kind: 'rejected' };
  }
  // Better Auth found the account, so it exists; only a deletion in between could say otherwise.
  if (!account) return { kind: 'rejected' };
  await audit('auth.sign_in');
  await refundAttempt(db, reserved.reservations);
  // The version read above is the one this password proved. If a reset overtook it, the device is
  // not trusted either.
  const { userId, credentialVersion } = account;
  return { kind: 'signed-in', setCookies, device: { userId, credentialVersion, id: deviceId } };
}
