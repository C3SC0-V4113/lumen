import { and, eq } from 'drizzle-orm';

import { session as sessionTable } from '@/db/schema';

import { claimSession, type Actor } from './audit';
import { createAuth, type CurrentUser } from './auth';

import type { Db } from '@/db';

interface SessionEnvironment {
  db: Db;
  secret: string;
  origin: string;
}

/**
 * The account behind the request's session cookie, read from D1. Role, activation and credential
 * version come from the row as it is now, so a revoked session or a changed role applies to the
 * very next request. `setCookies` carries the renewed session cookie when there is one.
 */
export async function readSession(
  environment: SessionEnvironment,
  requestHeaders: Headers
): Promise<{ user: CurrentUser; actor: Actor; setCookies: string[] } | null> {
  const { headers, response } = await createAuth(environment).api.getSession({
    headers: requestHeaders,
    returnHeaders: true,
  });
  if (!response) return null;
  const { session, user } = response;
  if (!user.active || session.credentialVersion !== user.credentialVersion) return null;
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role as CurrentUser['role'],
      teamMemberId: user.teamMemberId ?? null,
    },
    actor: { userId: user.id, sessionId: session.id },
    setCookies: headers.getSetCookie(),
  };
}

/**
 * Deletes the request's session and audits it, together. It throws when D1 does, so the caller must
 * clear the cookie only afterwards. Better Auth's own sign-out hides that failure. A session that is
 * already gone is a success with nothing to record.
 */
export async function endSession(environment: SessionEnvironment, requestHeaders: Headers) {
  const current = await createAuth(environment).api.getSession({
    headers: requestHeaders,
    query: { disableRefresh: true },
  });
  if (!current) return;
  const { db } = environment;
  const actor = { userId: current.user.id, sessionId: current.session.id };
  const claim = claimSession(db, actor, {
    action: 'auth.sign_out',
    entityType: 'user',
    entityId: actor.userId,
  });
  await db.batch([
    claim.statement,
    db.delete(sessionTable).where(and(eq(sessionTable.id, actor.sessionId), claim.granted)),
  ]);
}
