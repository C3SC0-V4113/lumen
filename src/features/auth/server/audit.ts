import { and, eq, exists, gt, or, sql, type SQL } from 'drizzle-orm';

import { userRoles } from '@/db/enums';
import { auditLog, session, user } from '@/db/schema';

import { scopeOf, type Permission, type ResourceArgs } from '../shared/permissions';

import type { Db } from '@/db';

export type AuthAuditAction =
  | 'auth.sign_in'
  | 'auth.sign_in_failed'
  | 'auth.sign_in_limited'
  | 'auth.sign_out'
  | 'auth.invitation_created'
  | 'auth.invitation_used'
  | 'auth.password_reset_created'
  | 'auth.password_reset_used'
  | 'auth.user_activated'
  | 'auth.user_deactivated'
  | 'auth.user_role_changed';

/** Who did what to which row. Never add emails, tokens, addresses or other values here. */
interface AuditEntry {
  action: AuthAuditAction;
  entityType: 'user' | 'invitation' | 'password_reset';
  entityId: string;
  now?: number;
}

/** The signed-in person behind a change, identified by the session that asked for it. */
export interface Actor {
  userId: string;
  sessionId: string;
}

/** A bound constant in the column list of an `INSERT … SELECT`. */
export const value = (constant: string | number | null) => sql`${constant}`;

export function auditEntry(db: Db, entry: AuditEntry & { id?: string; actorId: string | null }) {
  const { now = Date.now(), id = crypto.randomUUID(), ...values } = entry;
  return db.insert(auditLog).values({ id, createdAt: new Date(now), ...values });
}

/** A claim is an audit row: `granted` is true for later statements only if that row was written. */
export function claimedBy(db: Db, id: string) {
  const row = db
    .select({ one: sql`1` })
    .from(auditLog)
    .where(eq(auditLog.id, id));
  return { id, granted: exists(row) };
}

/**
 * The first statement of a change by somebody signed in. It writes the audit row only if
 * the session is there and `conditions` hold at that point of the transaction. Every later statement
 * in the same `db.batch` must depend on `granted`, so the change and its audit row happen together
 * or not at all. Checking the session before the batch is not enough: it can be revoked in between.
 */
function claim(
  db: Db,
  actor: Actor,
  { now = Date.now(), ...entry }: AuditEntry,
  conditions: SQL[]
) {
  const id = crypto.randomUUID();
  return {
    ...claimedBy(db, id),
    statement: db
      .insert(auditLog)
      .select(
        db
          .select({
            id: value(id).as('id'),
            actorId: session.userId,
            action: value(entry.action).as('action'),
            entityType: value(entry.entityType).as('entity_type'),
            entityId: value(entry.entityId).as('entity_id'),
            createdAt: value(now).as('created_at'),
          })
          .from(session)
          .innerJoin(user, eq(user.id, session.userId))
          .where(and(eq(session.id, actor.sessionId), eq(user.id, actor.userId), ...conditions))
      )
      .returning({ id: auditLog.id }),
  };
}

/** For ending a session. Anyone may end their own, even one that is already void. */
export function claimSession(db: Db, actor: Actor, entry: AuditEntry) {
  return claim(db, actor, entry, []);
}

/** `can`, as a condition on the user row of the transaction. */
function permitted<P extends Permission>(permission: P, ...[resource]: ResourceArgs<P>): SQL {
  const target: { locale?: string; memberId?: string } = resource ?? {};
  const roles = userRoles.flatMap((role) => {
    const scope = scopeOf(role, permission);
    if (scope === 'any') return [eq(user.role, role)];
    if (scope === 'spanish' && target.locale === 'es') return [eq(user.role, role)];
    if (scope === 'own' && target.memberId)
      return [and(eq(user.role, role), eq(user.teamMemberId, target.memberId))];
    return [];
  });
  // Without any role Drizzle would drop the condition and allow everybody.
  return or(...roles) ?? sql`0`;
}

/**
 * For every change made in the CMS: a live session, current credentials, an active user whose role
 * holds `permission` at that moment, and `eligible`.
 */
export function claimWithPermission<P extends Permission>(
  db: Db,
  actor: Actor,
  entry: AuditEntry,
  eligible: SQL,
  permission: P,
  ...resource: ResourceArgs<P>
) {
  return claim(db, actor, entry, [
    gt(session.expiresAt, new Date(entry.now ?? Date.now())),
    eq(session.credentialVersion, user.credentialVersion),
    eq(user.active, true),
    permitted(permission, ...resource),
    eligible,
  ]);
}
