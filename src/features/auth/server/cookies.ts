/**
 * Browsers accept `__Host-` cookies only with Secure, Path=/ and no Domain. Plain HTTP reaches the
 * Worker on loopback only (the middleware redirects everything else), and there a Secure cookie is
 * not reliable, so local cookies drop both the prefix and the attribute.
 */
export function cookieName(name: string, secure: boolean) {
  return secure ? `__Host-lumen.${name}` : `lumen.${name}`;
}

export interface CookieJar {
  get(name: string): { value: string } | undefined;
  set(
    name: string,
    value: string,
    options: {
      httpOnly: boolean;
      secure: boolean;
      sameSite: 'strict' | 'lax';
      path: string;
      maxAge: number;
    }
  ): void;
}

export function isSecureRequest(url: URL) {
  return url.protocol === 'https:';
}
