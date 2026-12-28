import { cookieName, type CookieJar } from './cookies';
import { randomToken, safeEqual, sign } from './crypto';

const TTL_SECONDS = 90 * 24 * 60 * 60;
const VALUE_PATTERN = /^([\w-]{43})\.(\d{10})\.([\w-]{43})$/;

/**
 * Marks a browser that has already proven control of `email`. It grants no access: it only moves
 * that browser's sign-in attempts to their own counter, so somebody else exhausting the account's
 * counter cannot keep its owner out.
 */
export function trustDevice(
  cookies: CookieJar,
  secret: string,
  email: string,
  secure: boolean,
  now = Date.now()
) {
  const id = randomToken();
  const expiresAt = Math.floor(now / 1000) + TTL_SECONDS;
  const signature = sign(secret, 'device', `${email}:${id}:${expiresAt}`);
  cookies.set(cookieName('device', secure), `${id}.${expiresAt}.${signature}`, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/',
    maxAge: TTL_SECONDS,
  });
}

export function trustedDeviceId(
  cookies: Pick<CookieJar, 'get'>,
  secret: string,
  email: string,
  secure: boolean,
  now = Date.now()
): string | null {
  const match = VALUE_PATTERN.exec(cookies.get(cookieName('device', secure))?.value ?? '');
  if (!match) return null;
  const [, id, expiresAt, signature] = match;
  if (Number(expiresAt) <= Math.floor(now / 1000)) return null;
  return safeEqual(signature, sign(secret, 'device', `${email}:${id}:${expiresAt}`)) ? id : null;
}
