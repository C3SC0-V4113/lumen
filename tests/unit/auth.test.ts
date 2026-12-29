// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { hashLinkToken, usableSecret } from '@/features/auth/server/crypto';
import { issueCsrfToken, verifyCsrfToken } from '@/features/auth/server/csrf';
import { deviceCookie, trustDevice, trustedDeviceId } from '@/features/auth/server/trusted-device';
import { authErrorKey, knownFieldErrors } from '@/features/auth/shared/messages';
import { newPasswordSchema, signInSchema } from '@/features/auth/shared/schemas';

import type { CookieJar } from '@/features/auth/server/cookies';

const secret = 'unit-test-value-with-enough-characters';
const HOUR = 60 * 60 * 1000;

function cookieJar() {
  const written: Array<{ name: string; options: Parameters<CookieJar['set']>[2] }> = [];
  const values = new Map<string, string>();
  const jar: CookieJar = {
    get: (name) => (values.has(name) ? { value: values.get(name)! } : undefined),
    set: (name, value, options) => {
      values.set(name, value);
      written.push({ name, options });
    },
  };
  return { jar, values, written };
}

describe('auth secret', () => {
  it('is refused when missing or short', () => {
    expect(usableSecret(undefined)).toBeNull();
    expect(usableSecret('')).toBeNull();
    expect(usableSecret('x'.repeat(31))).toBeNull();
    expect(usableSecret('x'.repeat(32))).toBe('x'.repeat(32));
  });
});

describe('CSRF token', () => {
  it('uses a strict host-only cookie over HTTPS and a plain one on local HTTP', () => {
    const { jar, written } = cookieJar();
    issueCsrfToken(jar, secret, 'sign-in', true);
    issueCsrfToken(jar, secret, 'sign-in', false);
    expect(written).toEqual([
      {
        name: '__Host-lumen.csrf-sign-in',
        options: { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 7200 },
      },
      {
        name: 'lumen.csrf-sign-in',
        options: { httpOnly: true, secure: false, sameSite: 'strict', path: '/', maxAge: 7200 },
      },
    ]);
  });

  it('accepts only the matching, unexpired token for the same form', () => {
    const { jar, values } = cookieJar();
    const now = Date.now();
    const token = issueCsrfToken(jar, secret, 'sign-in', true, now);
    const check = (value: string, at = now) =>
      verifyCsrfToken(jar, secret, 'sign-in', value, true, at);

    expect(check(token)).toBe(true);
    expect(check('')).toBe(false);
    expect(check(`${token}x`)).toBe(false);
    expect(check(token, now + 2 * HOUR)).toBe(false);
    expect(verifyCsrfToken({ get: () => undefined }, secret, 'sign-in', token, true)).toBe(false);
    expect(verifyCsrfToken(jar, `${secret}!`, 'sign-in', token, true)).toBe(false);

    // A token moved to another form's cookie still names the form it was made for.
    values.set('__Host-lumen.csrf-invitation', token);
    expect(verifyCsrfToken(jar, secret, 'invitation', token, true)).toBe(false);

    // A pair the visitor wrote themselves matches, but nobody signed it.
    const forged = token.replace(/[^.]+$/, 'A'.repeat(43));
    values.set('__Host-lumen.csrf-sign-in', forged);
    expect(check(forged)).toBe(false);
  });

  it('keeps the token for a second tab and replaces it when it is about to expire', () => {
    const { jar } = cookieJar();
    const now = Date.now();
    const token = issueCsrfToken(jar, secret, 'sign-in', true, now);
    expect(issueCsrfToken(jar, secret, 'sign-in', true, now + HOUR / 2)).toBe(token);
    expect(issueCsrfToken(jar, secret, 'sign-in', true, now + HOUR + 1000)).not.toBe(token);
  });
});

describe('trusted device', () => {
  const ana = { userId: 'ana', credentialVersion: 3 };

  it('belongs to one account at one credential version, and expires', () => {
    const { jar } = cookieJar();
    const now = Date.now();
    trustDevice(jar, secret, { ...ana, id: null }, true, now);
    const cookie = deviceCookie(jar, true);
    expect(trustedDeviceId(cookie, secret, ana, now)).toMatch(/^[\w-]{43}$/);
    expect(trustedDeviceId(cookie, secret, { ...ana, userId: 'ben' }, now)).toBeNull();
    expect(trustedDeviceId(cookie, secret, { ...ana, credentialVersion: 4 }, now)).toBeNull();
    expect(trustedDeviceId(cookie, secret, undefined, now)).toBeNull();
    expect(trustedDeviceId(cookie, `${secret}!`, ana, now)).toBeNull();
    expect(trustedDeviceId(cookie, secret, ana, now + 91 * 24 * HOUR)).toBeNull();
    expect(trustedDeviceId(null, secret, ana, now)).toBeNull();
  });

  it('keeps its id when the browser signs in again', () => {
    const { jar } = cookieJar();
    trustDevice(jar, secret, { ...ana, id: null }, true);
    const id = trustedDeviceId(deviceCookie(jar, true), secret, ana);
    trustDevice(jar, secret, { ...ana, id }, true);
    expect(trustedDeviceId(deviceCookie(jar, true), secret, ana)).toBe(id);
  });
});

describe('link tokens', () => {
  it('hash differently for each purpose', () => {
    expect(hashLinkToken('invitation', 'same')).not.toBe(hashLinkToken('password_reset', 'same'));
  });
});

describe('auth input', () => {
  it('normalizes the address', () => {
    expect(signInSchema.parse({ csrf: 'x', email: ' Ana@Example.COM ', password: 'p' }).email).toBe(
      'ana@example.com'
    );
  });

  it.each([
    ['a'.repeat(11), 'a'.repeat(11), 'auth.error.passwordShort'],
    ['a'.repeat(129), 'a'.repeat(129), 'auth.error.passwordLong'],
    ['a'.repeat(12), 'b'.repeat(12), 'auth.error.passwordMismatch'],
  ])('refuses new password %#', (password, confirmPassword, message) => {
    const result = newPasswordSchema.safeParse({
      csrf: 'x',
      token: 'x',
      password,
      confirmPassword,
    });
    expect(result.error?.issues.map((issue) => issue.message)).toContain(message);
  });

  it.each([12, 128])('accepts a new password of %i characters', (length) => {
    const password = 'a'.repeat(length);
    const input = { csrf: 'x', token: 'x', password, confirmPassword: password };
    expect(newPasswordSchema.safeParse(input).success).toBe(true);
  });

  it('passes only known fields and messages back to the page', () => {
    expect(
      knownFieldErrors({
        email: ['auth.error.email'],
        password: ['Too small: "secret phrase"', 'auth.error.passwordShort'],
        confirmPassword: ['something else'],
        csrf: ['auth.error.email'],
      })
    ).toEqual({
      email: { type: 'server', message: 'auth.error.email' },
      password: { type: 'server', message: 'auth.error.passwordShort' },
    });
  });

  it('takes the language from the form, and only one that exists', () => {
    const input = { csrf: 'x', email: 'ana@example.com', password: 'p' };
    expect(signInSchema.parse({ ...input, locale: 'es' }).locale).toBe('es');
    expect(signInSchema.parse(input).locale).toBe('en');
    expect(signInSchema.safeParse({ ...input, locale: '//evil' }).success).toBe(false);
  });

  it('shows a generic message for codes it does not know', () => {
    expect(authErrorKey('SERVICE_UNAVAILABLE')).toBe('auth.error.generic');
  });
});
