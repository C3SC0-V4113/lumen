import type { TranslationKey } from '@/i18n';

/**
 * The message shown for a failed auth action, from its error code alone. Codes carry no detail
 * about the account, so an unknown email and a wrong password read the same.
 */
export function authErrorKey(code: string): TranslationKey {
  switch (code) {
    case 'UNAUTHORIZED':
      return 'auth.error.credentials';
    case 'FORBIDDEN':
      return 'auth.error.expiredForm';
    case 'TOO_MANY_REQUESTS':
      return 'auth.error.tooMany';
    case 'GONE':
      return 'auth.error.link';
    case 'BAD_REQUEST':
      return 'auth.error.input';
    default:
      return 'auth.error.generic';
  }
}
