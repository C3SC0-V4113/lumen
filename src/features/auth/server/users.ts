import { and, eq, exists, ne, sql } from 'drizzle-orm';

import { session, user } from '@/db/schema';

import { claimWithPermission, type Actor, type AuthAuditAction } from './audit';

import type { Db } from '@/db';
import type { UserRole } from '@/db/enums';

/**
 * Applies an access change and signs the person out. Raising the credential version in the same
 * statement ends their sessions, the links they issued and the resets that target them for good: a
 * later reactivation or promotion does not bring any of them back.
 */
async function changeAccess(
  db: Db,
  actor: Actor,
  userId: string,
  change: { active: boolean } | { role: UserRole },
  action: AuthAuditAction,
  now: number
) {
  const differs = 'active' in change ? ne(user.active, change.active) : ne(user.role, change.role);
  const claim = claimWithPermission(
    db,
    actor,
    { action, entityType: 'user', entityId: userId, now },
    exists(
      db
        .select({ one: sql`1` })
        .from(user)
        .where(and(eq(user.id, userId), differs))
    ),
    'people.manage'
  );
  const [claimed] = await db.batch([
    claim.statement,
    db
      .update(user)
      .set({
        ...change,
        credentialVersion: sql`credential_version + 1`,
        updatedAt: new Date(now),
      })
      .where(and(eq(user.id, userId), claim.granted)),
    db.delete(session).where(and(eq(session.userId, userId), claim.granted)),
  ]);
  return claimed.length > 0;
}

/**
 * The only supported way to change `user.active`. False when nothing changed: the user already had
 * that state or does not exist, or the actor is no longer an admin.
 */
export function setUserActive(
  db: Db,
  actor: Actor,
  userId: string,
  active: boolean,
  now = Date.now()
) {
  const action = active ? 'auth.user_activated' : 'auth.user_deactivated';
  return changeAccess(db, actor, userId, { active }, action, now);
}

/** The only supported way to change `user.role`. False when nothing changed, as above. */
export function setUserRole(
  db: Db,
  actor: Actor,
  userId: string,
  role: UserRole,
  now = Date.now()
) {
  return changeAccess(db, actor, userId, { role }, 'auth.user_role_changed', now);
}
