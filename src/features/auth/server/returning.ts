import { and, eq } from 'drizzle-orm';

import { user } from '@/db/schema';

import { cookieName, type CookieJar } from './cookies';
import { safeEqual, sign } from './crypto';

import type { Db } from '@/db';

const TTL_SECONDS = 90 * 24 * 60 * 60;
const VALUE_PATTERN = /^([\w-]{1,64})\.(\d{10})\.([\w-]{43})$/;

const signReturning = (secret: string, userId: string, expiresAt: string) =>
  sign(secret, 'returning', `${userId}:${expiresAt}`);

const options = (secure: boolean) =>
  ({ httpOnly: true, secure, sameSite: 'lax', path: '/' }) as const;

/**
 * Remembers that somebody signed in here and has not signed out. The session cookie disappears when
 * it expires, so without this an ended session looks like no session at all. It grants nothing: it
 * only decides between the 404 that strangers get and the way back to the sign-in page.
 */
export function rememberReturning(
  cookies: CookieJar,
  secret: string,
  userId: string,
  secure: boolean,
  now = Date.now()
) {
  const expiresAt = String(Math.floor(now / 1000) + TTL_SECONDS);
  const value = `${userId}.${expiresAt}.${signReturning(secret, userId, expiresAt)}`;
  cookies.set(cookieName('returning', secure), value, { ...options(secure), maxAge: TTL_SECONDS });
}

export function forgetReturning(
  cookies: { delete(name: string, attributes: ReturnType<typeof options>): void },
  secure: boolean
) {
  cookies.delete(cookieName('returning', secure), options(secure));
}

/**
 * Whether the browser belongs to somebody whose session ended and who may still sign in. A
 * deactivated person may not, so they get the same answer as a stranger. Only a cookie that this
 * site signed reaches the database, and a failure there is not hidden.
 */
export async function isReturning(
  { db, secret, secure }: { db: Db; secret: string; secure: boolean },
  cookies: Pick<CookieJar, 'get'>,
  now = Date.now()
): Promise<boolean> {
  const match = VALUE_PATTERN.exec(cookies.get(cookieName('returning', secure))?.value ?? '');
  if (!match) return false;
  const [, userId, expiresAt, signature] = match;
  if (Number(expiresAt) <= Math.floor(now / 1000)) return false;
  if (!safeEqual(signature, signReturning(secret, userId, expiresAt))) return false;
  const row = await db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), eq(user.active, true)))
    .get();
  return row !== undefined;
}
