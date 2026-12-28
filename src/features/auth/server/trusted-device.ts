import { cookieName, type CookieJar } from './cookies';
import { randomToken, safeEqual, sign } from './crypto';

const TTL_SECONDS = 90 * 24 * 60 * 60;
const VALUE_PATTERN = /^([\w-]{43})\.(\d{10})\.([\w-]{43})$/;

/** The account a password check or a link has just proved, at that version of its credentials. */
export interface ProvenAccount {
  userId: string;
  credentialVersion: number;
}

const signDevice = (secret: string, account: ProvenAccount, id: string, expiresAt: string) =>
  sign(secret, 'device', `${account.userId}:${account.credentialVersion}:${id}:${expiresAt}`);

/**
 * Marks a browser that has proved control of an account. It grants no access: it only moves that
 * browser's sign-in attempts to their own counter, so somebody else exhausting the shared ones
 * cannot keep the owner out. Anything that raises the credential version ends it. Pass the `id` the
 * browser already has, so that signing in again does not buy it a new counter.
 */
export function trustDevice(
  cookies: CookieJar,
  secret: string,
  { id, ...account }: ProvenAccount & { id: string | null },
  secure: boolean,
  now = Date.now()
) {
  const deviceId = id ?? randomToken();
  const expiresAt = String(Math.floor(now / 1000) + TTL_SECONDS);
  const signature = signDevice(secret, account, deviceId, expiresAt);
  cookies.set(cookieName('device', secure), `${deviceId}.${expiresAt}.${signature}`, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/',
    maxAge: TTL_SECONDS,
  });
}

export function deviceCookie(cookies: Pick<CookieJar, 'get'>, secure: boolean) {
  return cookies.get(cookieName('device', secure))?.value ?? null;
}

/** The browser's id if its cookie was issued for this account at its current version. */
export function trustedDeviceId(
  cookie: string | null,
  secret: string,
  account: ProvenAccount | undefined,
  now = Date.now()
): string | null {
  const match = VALUE_PATTERN.exec(cookie ?? '');
  if (!match) return null;
  const [, id, expiresAt, signature] = match;
  if (Number(expiresAt) <= Math.floor(now / 1000)) return null;
  // An unknown address does the same work, against an account no cookie can be issued for.
  const expected = signDevice(
    secret,
    account ?? { userId: '', credentialVersion: 0 },
    id,
    expiresAt
  );
  return safeEqual(signature, expected) ? id : null;
}
