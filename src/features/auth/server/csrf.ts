import { cookieName, type CookieJar } from './cookies';
import { randomToken, safeEqual, sign } from './crypto';

export type CsrfPurpose = 'sign-in' | 'invitation' | 'password-reset';

const TTL_SECONDS = 2 * 60 * 60;
const REUSE_SECONDS = 60 * 60;
const TOKEN_PATTERN = /^([\w-]{43})\.(\d{10})\.([\w-]{43})$/;

function secondsLeft(secret: string, purpose: CsrfPurpose, token: string, now: number) {
  const match = TOKEN_PATTERN.exec(token);
  if (!match) return 0;
  const [, nonce, expiresAt, signature] = match;
  if (!safeEqual(signature, sign(secret, 'csrf', `${purpose}:${nonce}:${expiresAt}`))) return 0;
  return Number(expiresAt) - Math.floor(now / 1000);
}

/**
 * Returns the token to embed in the form and stores the same value in a cookie. A cookie with
 * enough life left is reused, so opening a second tab does not break the form in the first one.
 */
export function issueCsrfToken(
  cookies: CookieJar,
  secret: string,
  purpose: CsrfPurpose,
  secure: boolean,
  now = Date.now()
) {
  const name = cookieName(`csrf-${purpose}`, secure);
  const current = cookies.get(name)?.value;
  if (current && secondsLeft(secret, purpose, current, now) > REUSE_SECONDS) return current;

  const nonce = randomToken();
  const expiresAt = Math.floor(now / 1000) + TTL_SECONDS;
  const token = `${nonce}.${expiresAt}.${sign(secret, 'csrf', `${purpose}:${nonce}:${expiresAt}`)}`;
  cookies.set(name, token, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/',
    maxAge: TTL_SECONDS,
  });
  return token;
}

export function verifyCsrfToken(
  cookies: Pick<CookieJar, 'get'>,
  secret: string,
  purpose: CsrfPurpose,
  submitted: string,
  secure: boolean,
  now = Date.now()
) {
  const stored = cookies.get(cookieName(`csrf-${purpose}`, secure))?.value;
  if (!stored || !safeEqual(stored, submitted)) return false;
  return secondsLeft(secret, purpose, submitted, now) > 0;
}
