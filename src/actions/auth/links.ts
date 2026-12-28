import { ActionError, defineAction } from 'astro:actions';
import { SITE_URL } from 'astro:env/server';

import {
  acceptInvitation as acceptInvitationLink,
  createInvitation as createInvitationLink,
  createPasswordReset as createPasswordResetLink,
  redeemPasswordReset,
} from '@/features/auth/server/links';
import { hashPassword } from '@/features/auth/server/password';
import { linkLimits, purgeExpiredLimits, reserveAttempt } from '@/features/auth/server/rate-limit';
import { trustDevice } from '@/features/auth/server/trusted-device';
import {
  createInvitationSchema,
  createPasswordResetSchema,
  newPasswordSchema,
} from '@/features/auth/shared/schemas';
import { getLocalizedPath, t, type Locale } from '@/i18n';
import { FLASH_COOKIE_NAME, flashCookieOptions, flashCookieValue } from '@/lib/flash';

import { guarded, requireAdmin, requireCsrf, requireEnvironment } from './guards';
import { pageLocale } from './session';

import type { Db } from '@/db';
import type { NewPasswordInput } from '@/features/auth/shared/schemas';
import type { ActionAPIContext } from 'astro:actions';

type SpendLink = (
  db: Db,
  input: { token: string; password: string },
  hash: typeof hashPassword
) => Promise<string | null>;

async function setPasswordFromLink(
  context: ActionAPIContext,
  input: NewPasswordInput,
  purpose: 'invitation' | 'password-reset',
  spend: SpendLink
) {
  const environment = requireEnvironment(context);
  requireCsrf(context, environment, purpose, input.csrf);
  const { db, network, secret, secure } = environment;
  const reserved = await reserveAttempt(db, linkLimits(secret, network));
  if (!reserved.allowed) throw new ActionError({ code: 'TOO_MANY_REQUESTS' });
  await purgeExpiredLimits(db);

  const email = await spend(db, input, hashPassword);
  if (!email) throw new ActionError({ code: 'GONE' });
  // Following an admin's link always leaves a way in, even while someone attacks the account.
  trustDevice(context.cookies, secret, email, secure);
  const locale = pageLocale(context);
  context.cookies.set(
    FLASH_COOKIE_NAME,
    flashCookieValue({ type: 'success', title: t(locale, 'auth.passwordSaved') }),
    flashCookieOptions(secure)
  );
  return { location: getLocalizedPath('/cms/login', locale) };
}

export const acceptInvitation = defineAction({
  accept: 'form',
  input: newPasswordSchema,
  handler: (input, context) =>
    guarded('invitation', () =>
      setPasswordFromLink(context, input, 'invitation', acceptInvitationLink)
    ),
});

export const resetPassword = defineAction({
  accept: 'form',
  input: newPasswordSchema,
  handler: (input, context) =>
    guarded('password reset', () =>
      setPasswordFromLink(context, input, 'password-reset', redeemPasswordReset)
    ),
});

/** Built from the configured site URL, never from the request's Host. */
function linkUrl(path: '/cms/invite' | '/cms/reset', token: string, locale: Locale) {
  const url = new URL(getLocalizedPath(path, locale), SITE_URL);
  url.searchParams.set('token', token);
  return url.href;
}

/** The response is the only place the link ever appears. */
export const createInvitation = defineAction({
  input: createInvitationSchema,
  handler: ({ locale, ...input }, context) =>
    guarded('invitation creation', async () => {
      const { db } = requireEnvironment(context);
      const admin = await requireAdmin(context);
      const link = await createInvitationLink(db, input, admin.id);
      if (!link) throw new ActionError({ code: 'CONFLICT' });
      return { url: linkUrl('/cms/invite', link.token, locale), expiresAt: link.expiresAt };
    }),
});

export const createPasswordReset = defineAction({
  input: createPasswordResetSchema,
  handler: ({ userId, locale }, context) =>
    guarded('password reset creation', async () => {
      const { db } = requireEnvironment(context);
      const admin = await requireAdmin(context);
      const link = await createPasswordResetLink(db, userId, admin.id);
      if (!link) throw new ActionError({ code: 'NOT_FOUND' });
      return { url: linkUrl('/cms/reset', link.token, locale), expiresAt: link.expiresAt };
    }),
});
