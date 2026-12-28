import { parseSetCookieHeader, toCookieOptions } from 'better-auth/cookies';
import { env } from 'cloudflare:workers';

import { getDb } from '@/db';

import { isSecureRequest } from './cookies';
import { usableSecret } from './crypto';
import { readSession } from './session';

import type { CurrentUser } from './auth';
import type { APIContext } from 'astro';

type RequestContext = Pick<APIContext, 'cookies' | 'request' | 'url'>;

/** What auth needs from the Worker, or null when the secret is missing or too short. */
export function authEnvironment(url: URL) {
  const secret = usableSecret(env.BETTER_AUTH_SECRET);
  if (!secret) {
    console.error('[auth] BETTER_AUTH_SECRET is missing or too short; sign-in is disabled.');
    return null;
  }
  return { db: getDb(env.DB), secret, origin: url.origin, secure: isSecureRequest(url) };
}

/** Better Auth answers with `Set-Cookie` headers; pages and actions can only set Astro cookies. */
export function applySetCookies(cookies: RequestContext['cookies'], setCookies: string[]) {
  for (const header of setCookies) {
    for (const [name, attributes] of parseSetCookieHeader(header)) {
      cookies.set(name, attributes.value, toCookieOptions(attributes));
    }
  }
}

/**
 * The signed-in user, or null. Any failure reads as signed out. Call it before the response
 * starts, because it may renew the session cookie.
 */
export async function getCurrentUser(context: RequestContext): Promise<CurrentUser | null> {
  try {
    const environment = authEnvironment(context.url);
    if (!environment) return null;
    const current = await readSession(environment, context.request.headers);
    if (!current) return null;
    applySetCookies(context.cookies, current.setCookies);
    return current.user;
  } catch (error) {
    logAuthFailure('session lookup', error);
    return null;
  }
}

/** Logs the kind of failure only: messages from the database layer can include parameters. */
export function logAuthFailure(step: string, error: unknown) {
  console.error(`[auth] ${step} failed:`, error instanceof Error ? error.name : 'Unknown error');
}
