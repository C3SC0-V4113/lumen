import { auditLog } from '@/db/schema';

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
  | 'auth.user_deactivated';

/** Who did what to which row. Never add emails, tokens, addresses or other values here. */
export function auditEntry(
  db: Db,
  entry: {
    action: AuthAuditAction;
    actorId: string | null;
    entityType: 'user' | 'invitation' | 'password_reset';
    entityId: string;
    now?: number;
  }
) {
  const { now = Date.now(), ...values } = entry;
  return db
    .insert(auditLog)
    .values({ id: crypto.randomUUID(), createdAt: new Date(now), ...values });
}
