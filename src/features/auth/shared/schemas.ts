import { z } from 'zod';

import { locales, userRoles } from '@/db/enums';

import type { TranslationKey } from '@/i18n';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

// Validation messages are dictionary keys: the server never has to know the visitor's language.
const message = (key: TranslationKey) => key;

const email = z
  .string({ error: message('auth.error.email') })
  .trim()
  .toLowerCase()
  .max(254, message('auth.error.email'))
  .pipe(z.email(message('auth.error.email')));

const newPassword = z
  .string({ error: message('auth.error.passwordShort') })
  .min(PASSWORD_MIN_LENGTH, message('auth.error.passwordShort'))
  .max(PASSWORD_MAX_LENGTH, message('auth.error.passwordLong'));

const csrf = z.string().min(1).max(256);
/** The language of the page that sent the form: actions run outside the localized routes. */
const locale = z.enum(locales).default('en');
const linkToken = z.string().min(1).max(128);

export const signInSchema = z.object({
  csrf,
  locale,
  email,
  // Length rules belong to new passwords. Here only the upper bound matters, to limit hashing.
  password: z
    .string({ error: message('auth.error.passwordRequired') })
    .min(1, message('auth.error.passwordRequired'))
    .max(PASSWORD_MAX_LENGTH, message('auth.error.passwordLong')),
  /** Where to go afterwards. Never trusted: `safeReturnPath` decides, and a bad value is ignored. */
  next: z.string().optional(),
});

export const signOutSchema = z.object({ locale });

export const newPasswordSchema = z
  .object({
    csrf,
    locale,
    token: linkToken,
    password: newPassword,
    confirmPassword: z.string({ error: message('auth.error.passwordMismatch') }).max(1024),
  })
  .refine((value) => value.password === value.confirmPassword, {
    path: ['confirmPassword'],
    message: message('auth.error.passwordMismatch'),
  });

export const createInvitationSchema = z.object({
  email,
  name: z.string().trim().min(1).max(120),
  role: z.enum(userRoles),
  teamMemberId: z.string().min(1).max(64).optional(),
  locale,
});

export const createPasswordResetSchema = z.object({
  userId: z.string().min(1).max(64),
  locale,
});

export type SignInInput = z.infer<typeof signInSchema>;
export type NewPasswordInput = z.infer<typeof newPasswordSchema>;
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
