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

const fieldMessages: readonly string[] = [
  'auth.error.email',
  'auth.error.passwordRequired',
  'auth.error.passwordShort',
  'auth.error.passwordLong',
  'auth.error.passwordMismatch',
] satisfies TranslationKey[];

type FieldName = 'email' | 'password' | 'confirmPassword';
export type FieldErrors = Partial<Record<FieldName, { type: 'server'; message: TranslationKey }>>;

/**
 * The field errors of a refused form post, in the shape React Hook Form takes. Only known fields and
 * known messages pass, so nothing else from a validation error can reach the page.
 */
export function knownFieldErrors(fields: Partial<Record<string, string[]>>): FieldErrors {
  const errors: FieldErrors = {};
  for (const name of ['email', 'password', 'confirmPassword'] as const) {
    const message = fields[name]?.find((key) => fieldMessages.includes(key));
    if (message) errors[name] = { type: 'server', message: message as TranslationKey };
  }
  return errors;
}
