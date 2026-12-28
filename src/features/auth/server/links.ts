import { and, eq, exists, gt, isNull, lt, or, sql } from 'drizzle-orm';

import { account, auditLog, invitation, passwordReset, session, user } from '@/db/schema';

import { auditEntry } from './audit';
import { hashLinkToken, randomToken } from './crypto';

import type { CreateInvitationInput } from '../shared/schemas';
import type { Db } from '@/db';

export const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
/** Spent links are kept for a month after they expire; the audit log is the lasting record. */
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** A bound constant in the column list of an `INSERT … SELECT`. */
const value = (constant: string | number | null) => sql`${constant}`;

type HashPassword = (password: string) => Promise<string>;

/** A link dies with its creator's access: a removed admin may still know the URLs they copied. */
function createdByActiveAdmin(
  db: Db,
  column: typeof invitation.createdBy | typeof passwordReset.createdBy
) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(user)
      .where(and(eq(user.id, column), eq(user.active, true), eq(user.role, 'admin')))
  );
}

function usableInvitation(db: Db, tokenHash: string, now: number) {
  return and(
    eq(invitation.tokenHash, tokenHash),
    isNull(invitation.usedAt),
    isNull(invitation.revokedAt),
    gt(invitation.expiresAt, new Date(now)),
    or(isNull(invitation.createdBy), createdByActiveAdmin(db, invitation.createdBy))
  );
}

function usablePasswordReset(db: Db, tokenHash: string, now: number) {
  return and(
    eq(passwordReset.tokenHash, tokenHash),
    isNull(passwordReset.usedAt),
    isNull(passwordReset.revokedAt),
    gt(passwordReset.expiresAt, new Date(now)),
    createdByActiveAdmin(db, passwordReset.createdBy),
    exists(
      db
        .select({ one: sql`1` })
        .from(user)
        .where(and(eq(user.id, passwordReset.userId), eq(user.active, true)))
    )
  );
}

/** The statements that replace any pending invitation for the address with a new one. */
export function invitationStatements(
  db: Db,
  input: Omit<CreateInvitationInput, 'locale'>,
  { createdBy, token, now }: { createdBy: string | null; token: string; now: number }
) {
  const id = crypto.randomUUID();
  return [
    db.delete(invitation).where(lt(invitation.expiresAt, new Date(now - RETENTION_MS))),
    db
      .update(invitation)
      .set({ revokedAt: new Date(now) })
      .where(
        and(
          eq(invitation.email, input.email),
          isNull(invitation.usedAt),
          isNull(invitation.revokedAt)
        )
      ),
    db.insert(invitation).values({
      id,
      tokenHash: hashLinkToken('invitation', token),
      email: input.email,
      name: input.name,
      role: input.role,
      teamMemberId: input.teamMemberId ?? null,
      createdBy,
      createdAt: new Date(now),
      expiresAt: new Date(now + INVITATION_TTL_MS),
    }),
    auditEntry(db, {
      action: 'auth.invitation_created',
      actorId: createdBy,
      entityType: 'invitation',
      entityId: id,
      now,
    }),
  ] as const;
}

/** Returns the token once; only its hash is stored. Null when the address already has an account. */
export async function createInvitation(
  db: Db,
  input: Omit<CreateInvitationInput, 'locale'>,
  createdBy: string,
  now = Date.now()
) {
  const [existing] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, input.email))
    .limit(1);
  // An account created after this read is caught by the unique email when the link is used.
  if (existing) return null;
  const token = randomToken();
  await db.batch(invitationStatements(db, input, { createdBy, token, now }));
  return { token, expiresAt: new Date(now + INVITATION_TTL_MS) };
}

/** Null when the user does not exist or is not active. */
export async function createPasswordReset(
  db: Db,
  userId: string,
  createdBy: string,
  now = Date.now()
) {
  const [target] = await db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), eq(user.active, true)))
    .limit(1);
  if (!target) return null;
  const token = randomToken();
  const id = crypto.randomUUID();
  const expiresAt = new Date(now + PASSWORD_RESET_TTL_MS);
  await db.batch([
    db.delete(passwordReset).where(lt(passwordReset.expiresAt, new Date(now - RETENTION_MS))),
    db
      .update(passwordReset)
      .set({ revokedAt: new Date(now) })
      .where(
        and(
          eq(passwordReset.userId, userId),
          isNull(passwordReset.usedAt),
          isNull(passwordReset.revokedAt)
        )
      ),
    db.insert(passwordReset).values({
      id,
      tokenHash: hashLinkToken('password_reset', token),
      userId,
      createdBy,
      createdAt: new Date(now),
      expiresAt,
    }),
    auditEntry(db, {
      action: 'auth.password_reset_created',
      actorId: createdBy,
      entityType: 'password_reset',
      entityId: id,
      now,
    }),
  ]);
  return { token, expiresAt };
}

/** The address an unused link belongs to. Reading it never spends the link. */
export async function findInvitationEmail(db: Db, token: string, now = Date.now()) {
  const [row] = await db
    .select({ email: invitation.email })
    .from(invitation)
    .where(usableInvitation(db, hashLinkToken('invitation', token), now))
    .limit(1);
  return row?.email ?? null;
}

export async function findPasswordResetEmail(db: Db, token: string, now = Date.now()) {
  const [row] = await db
    .select({ email: user.email })
    .from(passwordReset)
    .innerJoin(user, eq(user.id, passwordReset.userId))
    .where(usablePasswordReset(db, hashLinkToken('password_reset', token), now))
    .limit(1);
  return row?.email ?? null;
}

/**
 * Spends an invitation and creates its account. The claim, the account and the audit row are one
 * D1 batch, which is a transaction: of two concurrent requests only one claims the row, and the
 * other's inserts select nothing. Returns the new account's email, or null for any unusable link.
 */
export async function acceptInvitation(
  db: Db,
  { token, password }: { token: string; password: string },
  hashPassword: HashPassword,
  clock: () => number = Date.now
) {
  // Checked first so that made-up tokens never reach the expensive hash.
  if (!(await findInvitationEmail(db, token, clock()))) return null;
  const passwordHash = await hashPassword(password);
  const now = clock();
  const userId = crypto.randomUUID();
  const claimed = eq(invitation.claimId, userId);
  try {
    const [winner] = await db.batch([
      db
        .update(invitation)
        .set({ usedAt: new Date(now), claimId: userId })
        .where(usableInvitation(db, hashLinkToken('invitation', token), now))
        .returning({ email: invitation.email }),
      db.insert(user).select(
        db
          .select({
            id: value(userId).as('id'),
            name: invitation.name,
            email: invitation.email,
            emailVerified: value(0).as('email_verified'),
            image: value(null).as('image'),
            role: invitation.role,
            teamMemberId: invitation.teamMemberId,
            active: value(1).as('active'),
            credentialVersion: value(1).as('credential_version'),
            createdAt: value(now).as('created_at'),
            updatedAt: value(now).as('updated_at'),
          })
          .from(invitation)
          .where(claimed)
      ),
      db.insert(account).select(
        db
          .select({
            id: value(crypto.randomUUID()).as('id'),
            accountId: value(userId).as('account_id'),
            providerId: value('credential').as('provider_id'),
            userId: value(userId).as('user_id'),
            accessToken: value(null).as('access_token'),
            refreshToken: value(null).as('refresh_token'),
            idToken: value(null).as('id_token'),
            accessTokenExpiresAt: value(null).as('access_token_expires_at'),
            refreshTokenExpiresAt: value(null).as('refresh_token_expires_at'),
            scope: value(null).as('scope'),
            password: value(passwordHash).as('password'),
            createdAt: value(now).as('created_at'),
            updatedAt: value(now).as('updated_at'),
          })
          .from(invitation)
          .where(claimed)
      ),
      db.insert(auditLog).select(
        db
          .select({
            id: value(crypto.randomUUID()).as('id'),
            actorId: value(userId).as('actor_id'),
            action: value('auth.invitation_used').as('action'),
            entityType: value('invitation').as('entity_type'),
            entityId: invitation.id,
            createdAt: value(now).as('created_at'),
          })
          .from(invitation)
          .where(claimed)
      ),
    ]);
    return winner[0]?.email ?? null;
  } catch (error) {
    // The address got an account after the invitation was created. The batch rolled back.
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}

/**
 * Spends a reset link. In one transaction it replaces the password, voids every session through
 * the credential version, deletes them and revokes the user's other pending links. A sign-in that
 * checked the old password just before still carries the old version, so its session is void too.
 */
export async function redeemPasswordReset(
  db: Db,
  { token, password }: { token: string; password: string },
  hashPassword: HashPassword,
  clock: () => number = Date.now
) {
  const email = await findPasswordResetEmail(db, token, clock());
  if (!email) return null;
  const passwordHash = await hashPassword(password);
  const now = clock();
  const claimId = crypto.randomUUID();
  const claimedUser = sql`(SELECT user_id FROM password_reset WHERE claim_id = ${claimId})`;
  const [claimed] = await db.batch([
    db
      .update(passwordReset)
      .set({ usedAt: new Date(now), claimId })
      .where(usablePasswordReset(db, hashLinkToken('password_reset', token), now))
      .returning({ id: passwordReset.id }),
    db
      .update(account)
      .set({ password: passwordHash, updatedAt: new Date(now) })
      .where(and(eq(account.providerId, 'credential'), eq(account.userId, claimedUser))),
    db
      .update(user)
      .set({ credentialVersion: sql`credential_version + 1`, updatedAt: new Date(now) })
      .where(eq(user.id, claimedUser)),
    db.delete(session).where(eq(session.userId, claimedUser)),
    db
      .update(passwordReset)
      .set({ revokedAt: new Date(now) })
      .where(
        and(
          eq(passwordReset.userId, claimedUser),
          isNull(passwordReset.usedAt),
          isNull(passwordReset.revokedAt)
        )
      ),
    db.insert(auditLog).select(
      db
        .select({
          id: value(crypto.randomUUID()).as('id'),
          actorId: passwordReset.userId,
          action: value('auth.password_reset_used').as('action'),
          entityType: value('password_reset').as('entity_type'),
          entityId: passwordReset.id,
          createdAt: value(now).as('created_at'),
        })
        .from(passwordReset)
        .where(eq(passwordReset.claimId, claimId))
    ),
  ]);
  return claimed.length > 0 ? email : null;
}

function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message.includes('UNIQUE constraint failed') || isUniqueViolation(error.cause);
}
