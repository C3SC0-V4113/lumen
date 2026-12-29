import { and, eq, exists, gt, sql, type SQL } from 'drizzle-orm';

import { auditLog, session, user } from '@/db/schema';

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

/** The signed-in admin behind a change, identified by the session that asked for it. */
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
 * The first statement of a session's own change, or of an admin's. It writes the audit row only if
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

/** For admin changes: a live session, current credentials, an active admin and `eligible`. */
export function claimAsAdmin(db: Db, actor: Actor, entry: AuditEntry, eligible: SQL) {
  return claim(db, actor, entry, [
    gt(session.expiresAt, new Date(entry.now ?? Date.now())),
    eq(session.credentialVersion, user.credentialVersion),
    eq(user.active, true),
    eq(user.role, 'admin'),
    eligible,
  ]);
}
