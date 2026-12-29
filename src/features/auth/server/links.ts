import { and, eq, exists, gt, isNull, lt, ne, notExists, or, sql, type SQL } from 'drizzle-orm';

import { account, auditLog, invitation, passwordReset, session, user } from '@/db/schema';

import { auditEntry, claimWithPermission, claimedBy, value, type Actor } from './audit';
import { hashLinkToken, randomToken } from './crypto';
import { linkLimits, purgeExpiredLimits, reserveAttempt } from './rate-limit';

import type { ProvenAccount } from './trusted-device';
import type { CreateInvitationInput } from '../shared/schemas';
import type { Db } from '@/db';

export const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
/** Spent links are kept for a month after they expire; the audit log is the lasting record. */
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

type HashPassword = (password: string) => Promise<string>;

/**
 * A link dies with its creator's access: a removed admin may still know the URLs they copied. The
 * version makes that permanent, because it never returns to the value the link was made with.
 */
function createdByCurrentAdmin(db: Db, link: typeof invitation | typeof passwordReset) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(user)
      .where(
        and(
          eq(user.id, link.createdBy),
          eq(user.credentialVersion, link.issuerVersion),
          eq(user.active, true),
          eq(user.role, 'admin')
        )
      )
  );
}

function usableInvitation(db: Db, tokenHash: string, now: number) {
  return and(
    eq(invitation.tokenHash, tokenHash),
    isNull(invitation.usedAt),
    isNull(invitation.revokedAt),
    gt(invitation.expiresAt, new Date(now)),
    or(isNull(invitation.createdBy), createdByCurrentAdmin(db, invitation))
  );
}

function usablePasswordReset(db: Db, tokenHash: string, now: number) {
  return and(
    eq(passwordReset.tokenHash, tokenHash),
    isNull(passwordReset.usedAt),
    isNull(passwordReset.revokedAt),
    gt(passwordReset.expiresAt, new Date(now)),
    createdByCurrentAdmin(db, passwordReset),
    exists(
      db
        .select({ one: sql`1` })
        .from(user)
        .where(
          and(
            eq(user.id, passwordReset.userId),
            eq(user.credentialVersion, passwordReset.targetVersion),
            eq(user.active, true)
          )
        )
    )
  );
}

type InvitationValues = Omit<CreateInvitationInput, 'locale'>;

const versionOf = (id: SQL | typeof auditLog.actorId) =>
  sql`(SELECT credential_version FROM user WHERE user.id = ${id})`;

/**
 * The statements after the claim: the new link, then the end of the ones it replaces. They act only
 * if the claim's audit row exists, and the link takes its creator from that row.
 */
function invitationStatements(
  db: Db,
  input: InvitationValues,
  claim: { id: string; granted: SQL },
  { id, token, now }: { id: string; token: string; now: number }
) {
  return [
    db.insert(invitation).select(
      db
        .select({
          id: value(id).as('id'),
          tokenHash: value(hashLinkToken('invitation', token)).as('token_hash'),
          email: value(input.email).as('email'),
          name: value(input.name).as('name'),
          role: value(input.role).as('role'),
          teamMemberId: value(input.teamMemberId ?? null).as('team_member_id'),
          createdBy: auditLog.actorId,
          issuerVersion: versionOf(auditLog.actorId).as('issuer_version'),
          createdAt: value(now).as('created_at'),
          expiresAt: value(now + INVITATION_TTL_MS).as('expires_at'),
          usedAt: value(null).as('used_at'),
          revokedAt: value(null).as('revoked_at'),
          claimId: value(null).as('claim_id'),
        })
        .from(auditLog)
        .where(eq(auditLog.id, claim.id))
    ),
    db
      .update(invitation)
      .set({ revokedAt: new Date(now) })
      .where(
        and(
          eq(invitation.email, input.email),
          ne(invitation.id, id),
          isNull(invitation.usedAt),
          isNull(invitation.revokedAt),
          claim.granted
        )
      ),
    db
      .delete(invitation)
      .where(and(lt(invitation.expiresAt, new Date(now - RETENTION_MS)), claim.granted)),
  ] as const;
}

/** An invitation nobody signed in for: whoever can run the SQL already controls the database. */
export function operatorInvitationStatements(
  db: Db,
  input: InvitationValues,
  { token, now }: { token: string; now: number }
) {
  const id = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  return [
    auditEntry(db, {
      id: auditId,
      action: 'auth.invitation_created',
      actorId: null,
      entityType: 'invitation',
      entityId: id,
      now,
    }),
    ...invitationStatements(db, input, claimedBy(db, auditId), { id, token, now }),
  ] as const;
}

/**
 * Returns the token once; only its hash is stored. Null, with nothing changed, when the address
 * already has an account or the actor is no longer a signed-in admin at the moment of writing.
 */
export async function createInvitation(
  db: Db,
  actor: Actor,
  input: InvitationValues,
  now = Date.now()
) {
  const token = randomToken();
  const id = crypto.randomUUID();
  const claim = claimWithPermission(
    db,
    actor,
    { action: 'auth.invitation_created', entityType: 'invitation', entityId: id, now },
    notExists(
      db
        .select({ one: sql`1` })
        .from(user)
        .where(eq(user.email, input.email))
    ),
    'people.manage'
  );
  const [claimed] = await db.batch([
    claim.statement,
    ...invitationStatements(db, input, claim, { id, token, now }),
  ]);
  if (claimed.length === 0) return null;
  return { token, expiresAt: new Date(now + INVITATION_TTL_MS) };
}

/** Null, with nothing changed, when the user is not active or the actor lost access. */
export async function createPasswordReset(db: Db, actor: Actor, userId: string, now = Date.now()) {
  const token = randomToken();
  const id = crypto.randomUUID();
  const claim = claimWithPermission(
    db,
    actor,
    { action: 'auth.password_reset_created', entityType: 'password_reset', entityId: id, now },
    exists(
      db
        .select({ one: sql`1` })
        .from(user)
        .where(and(eq(user.id, userId), eq(user.active, true)))
    ),
    'people.manage'
  );
  const [claimed] = await db.batch([
    claim.statement,
    db.insert(passwordReset).select(
      db
        .select({
          id: value(id).as('id'),
          tokenHash: value(hashLinkToken('password_reset', token)).as('token_hash'),
          userId: value(userId).as('user_id'),
          createdBy: auditLog.actorId,
          issuerVersion: versionOf(auditLog.actorId).as('issuer_version'),
          targetVersion: versionOf(value(userId)).as('target_version'),
          createdAt: value(now).as('created_at'),
          expiresAt: value(now + PASSWORD_RESET_TTL_MS).as('expires_at'),
          usedAt: value(null).as('used_at'),
          revokedAt: value(null).as('revoked_at'),
          claimId: value(null).as('claim_id'),
        })
        .from(auditLog)
        .where(eq(auditLog.id, claim.id))
    ),
    db
      .update(passwordReset)
      .set({ revokedAt: new Date(now) })
      .where(
        and(
          eq(passwordReset.userId, userId),
          ne(passwordReset.id, id),
          isNull(passwordReset.usedAt),
          isNull(passwordReset.revokedAt),
          claim.granted
        )
      ),
    db
      .delete(passwordReset)
      .where(and(lt(passwordReset.expiresAt, new Date(now - RETENTION_MS)), claim.granted)),
  ]);
  if (claimed.length === 0) return null;
  return { token, expiresAt: new Date(now + PASSWORD_RESET_TTL_MS) };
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
 * other's inserts select nothing. Returns the new account, or null for any unusable link.
 */
export async function acceptInvitation(
  db: Db,
  { token, password }: { token: string; password: string },
  hashPassword: HashPassword,
  clock: () => number = Date.now
): Promise<ProvenAccount | null> {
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
        .returning({ id: invitation.id }),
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
    return winner.length > 0 ? { userId, credentialVersion: 1 } : null;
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
 * Returns the account at its new version.
 */
export async function redeemPasswordReset(
  db: Db,
  { token, password }: { token: string; password: string },
  hashPassword: HashPassword,
  clock: () => number = Date.now
): Promise<ProvenAccount | null> {
  if (!(await findPasswordResetEmail(db, token, clock()))) return null;
  const passwordHash = await hashPassword(password);
  const now = clock();
  const claimId = crypto.randomUUID();
  const claimedUser = sql`(SELECT user_id FROM password_reset WHERE claim_id = ${claimId})`;
  const [, , [changed]] = await db.batch([
    db
      .update(passwordReset)
      .set({ usedAt: new Date(now), claimId })
      .where(usablePasswordReset(db, hashLinkToken('password_reset', token), now)),
    db
      .update(account)
      .set({ password: passwordHash, updatedAt: new Date(now) })
      .where(and(eq(account.providerId, 'credential'), eq(account.userId, claimedUser))),
    db
      .update(user)
      .set({ credentialVersion: sql`credential_version + 1`, updatedAt: new Date(now) })
      .where(eq(user.id, claimedUser))
      .returning({ userId: user.id, credentialVersion: user.credentialVersion }),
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
  return changed ?? null;
}

function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message.includes('UNIQUE constraint failed') || isUniqueViolation(error.cause);
}

type LinkOutcome =
  { kind: 'saved'; account: ProvenAccount } | { kind: 'invalid' } | { kind: 'limited' };

const purposes = {
  invitation: { hash: 'invitation', find: findInvitationEmail, spend: acceptInvitation },
  'password-reset': {
    hash: 'password_reset',
    find: findPasswordResetEmail,
    spend: redeemPasswordReset,
  },
} as const;

/**
 * Sets a password through a link, within the attempt limits. The link is looked up first, because
 * a usable one must keep working while others on the same network are being refused.
 */
export async function setPasswordFromLink(
  { db, secret, network }: { db: Db; secret: string; network: string | null },
  purpose: keyof typeof purposes,
  input: { token: string; password: string },
  hashPassword: HashPassword
): Promise<LinkOutcome> {
  const { hash, find, spend } = purposes[purpose];
  const usable = await find(db, input.token);
  const tokenHash = usable ? hashLinkToken(hash, input.token) : null;
  const reserved = await reserveAttempt(db, linkLimits(secret, { tokenHash, network }));
  await purgeExpiredLimits(db);
  if (!reserved.allowed) return { kind: 'limited' };
  const proven = usable ? await spend(db, input, hashPassword) : null;
  return proven ? { kind: 'saved', account: proven } : { kind: 'invalid' };
}
