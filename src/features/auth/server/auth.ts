import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { betterAuth } from 'better-auth/minimal';

import * as schema from '@/db/schema';

import { cookieName } from './cookies';
import { hashPassword, verifyPassword } from './password';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../shared/schemas';

import type { Db } from '@/db';
import type { UserRole } from '@/db/enums';

export const SESSION_SECONDS = 8 * 60 * 60;
export const SESSION_RENEW_AFTER_SECONDS = 60 * 60;

interface AuthOptions {
  db: Db;
  secret: string;
  origin: string;
  /**
   * The credential version read before the password was checked. Without it no session can be
   * created, which is how inactive accounts and every path other than `signIn` are refused.
   */
  credentialVersion?: number | null;
}

/**
 * Better Auth for one request. Its HTTP handler is not mounted: the actions call `auth.api`
 * directly, so no Better Auth endpoint is reachable from outside and there is no allowlist to keep.
 */
export function createAuth({ db, secret, origin, credentialVersion }: AuthOptions) {
  const secure = origin.startsWith('https:');
  return betterAuth({
    appName: 'Lumen',
    baseURL: origin,
    secret,
    trustedOrigins: [origin],
    telemetry: { enabled: false },
    // Its error logs can include query parameters, such as session tokens.
    logger: { disabled: true },
    rateLimit: { enabled: false },
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    user: {
      additionalFields: {
        role: { type: 'string', required: true, input: false },
        teamMemberId: { type: 'string', required: false, input: false },
        active: { type: 'boolean', required: true, input: false },
        credentialVersion: { type: 'number', required: true, input: false },
      },
    },
    session: {
      expiresIn: SESSION_SECONDS,
      updateAge: SESSION_RENEW_AFTER_SECONDS,
      additionalFields: { credentialVersion: { type: 'number', required: true, input: false } },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            if (!credentialVersion) return false;
            // The address and user agent are personal data that nothing here needs.
            return { data: { ...session, credentialVersion, ipAddress: null, userAgent: null } };
          },
        },
      },
    },
    advanced: {
      cookiePrefix: 'lumen',
      useSecureCookies: false,
      // With separate queries, only an existing account would cost a second one at sign-in.
      database: { joins: true },
      ipAddress: { disableIpTracking: true },
      defaultCookieAttributes: { httpOnly: true, secure, sameSite: 'lax', path: '/' },
      cookies: { session_token: { name: cookieName('session', secure) } },
    },
  });
}

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  teamMemberId: string | null;
}
