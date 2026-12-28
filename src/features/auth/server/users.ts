import { eq, sql } from 'drizzle-orm';

import { session, user } from '@/db/schema';

import { auditEntry } from './audit';

import type { Db } from '@/db';

/**
 * The only supported way to change `user.active`. Raising the credential version in the same
 * statement keeps old sessions void after a later reactivation.
 */
export async function setUserActive(
  db: Db,
  userId: string,
  active: boolean,
  actorId: string,
  now = Date.now()
) {
  const [updated] = await db.batch([
    db
      .update(user)
      .set({
        active,
        credentialVersion: sql`credential_version + 1`,
        updatedAt: new Date(now),
      })
      .where(eq(user.id, userId))
      .returning({ id: user.id }),
    db.delete(session).where(eq(session.userId, userId)),
    auditEntry(db, {
      action: active ? 'auth.user_activated' : 'auth.user_deactivated',
      actorId,
      entityType: 'user',
      entityId: userId,
      now,
    }),
  ]);
  return updated.length > 0;
}
