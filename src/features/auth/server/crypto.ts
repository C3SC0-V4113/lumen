import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const MIN_SECRET_LENGTH = 32;

/** The usable secret, or null. Callers must refuse to authenticate when it is null. */
export function usableSecret(secret: string | undefined): string | null {
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

export function randomToken() {
  return randomBytes(32).toString('base64url');
}

/** `purpose` separates every use of the shared secret from the others. */
export function sign(secret: string, purpose: string, message: string) {
  return createHmac('sha256', secret).update(`lumen:${purpose}:${message}`).digest('base64url');
}

export function safeEqual(left: string, right: string) {
  // Comparing digests keeps the comparison constant-time for inputs of different lengths.
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}

export type LinkPurpose = 'invitation' | 'password_reset';

/** Link tokens carry 256 random bits, so a plain hash is enough. The purpose is part of it. */
export function hashLinkToken(purpose: LinkPurpose, token: string) {
  return createHash('sha256').update(`lumen:${purpose}:${token}`).digest('hex');
}
