import { createAuth, type CurrentUser } from './auth';

import type { Db } from '@/db';

/**
 * The account behind the request's session cookie, read from D1. Role, activation and credential
 * version come from the row as it is now, so a revoked session or a changed role applies to the
 * very next request. `setCookies` carries the renewed session cookie when there is one.
 */
export async function readSession(
  environment: { db: Db; secret: string; origin: string },
  requestHeaders: Headers
): Promise<{ user: CurrentUser; setCookies: string[] } | null> {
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
    setCookies: headers.getSetCookie(),
  };
}
