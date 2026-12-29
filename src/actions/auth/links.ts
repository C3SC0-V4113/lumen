import { ActionError, defineAction } from 'astro:actions';
import { SITE_URL } from 'astro:env/server';

import {
  createInvitation as createInvitationLink,
  createPasswordReset as createPasswordResetLink,
  setPasswordFromLink,
} from '@/features/auth/server/links';
import { hashPassword } from '@/features/auth/server/password';
import { trustDevice } from '@/features/auth/server/trusted-device';
import {
  createInvitationSchema,
  createPasswordResetSchema,
  newPasswordSchema,
} from '@/features/auth/shared/schemas';
import { getLocalizedPath, t, type Locale } from '@/i18n';
import { FLASH_COOKIE_NAME, flashCookieOptions, flashCookieValue } from '@/lib/flash';

import { guarded, requireCsrf, requireEnvironment } from './guards';
import { defineCmsAction } from '../define-cms-action';

import type { NewPasswordInput } from '@/features/auth/shared/schemas';
import type { ActionAPIContext } from 'astro:actions';

async function savePassword(
  context: ActionAPIContext,
  input: NewPasswordInput,
  purpose: 'invitation' | 'password-reset'
) {
  const environment = requireEnvironment(context);
  requireCsrf(context, environment, purpose, input.csrf);
  const outcome = await setPasswordFromLink(environment, purpose, input, hashPassword);
  if (outcome.kind === 'limited') throw new ActionError({ code: 'TOO_MANY_REQUESTS' });
  if (outcome.kind === 'invalid') throw new ActionError({ code: 'GONE' });

  const { secret, secure } = environment;
  // Following an admin's link always leaves a way in, even while someone attacks the account.
  trustDevice(context.cookies, secret, { ...outcome.account, id: null }, secure);
  context.cookies.set(
    FLASH_COOKIE_NAME,
    flashCookieValue({ type: 'success', title: t(input.locale, 'auth.passwordSaved') }),
    flashCookieOptions(secure)
  );
  return { location: getLocalizedPath('/cms/login', input.locale) };
}

export const acceptInvitation = defineAction({
  accept: 'form',
  input: newPasswordSchema,
  handler: (input, context) =>
    guarded('invitation', () => savePassword(context, input, 'invitation')),
});

export const resetPassword = defineAction({
  accept: 'form',
  input: newPasswordSchema,
  handler: (input, context) =>
    guarded('password reset', () => savePassword(context, input, 'password-reset')),
});

/** Built from the configured site URL, never from the request's Host. */
function linkUrl(path: '/cms/invite' | '/cms/reset', token: string, locale: Locale) {
  const url = new URL(getLocalizedPath(path, locale), SITE_URL);
  url.searchParams.set('token', token);
  return url.href;
}

/**
 * A refused write means that the target is not eligible or that the admin lost access meanwhile;
 * `recheck` tells them apart. The response is the only place the link ever appears.
 */
export const createInvitation = defineCmsAction({
  step: 'invitation creation',
  permission: 'people.manage',
  input: createInvitationSchema,
  handler: async ({ locale, ...input }, _context, { db, actor, recheck }) => {
    const link = await createInvitationLink(db, actor, input);
    if (!link) {
      await recheck();
      throw new ActionError({ code: 'CONFLICT' });
    }
    return { url: linkUrl('/cms/invite', link.token, locale), expiresAt: link.expiresAt };
  },
});

export const createPasswordReset = defineCmsAction({
  step: 'password reset creation',
  permission: 'people.manage',
  input: createPasswordResetSchema,
  handler: async ({ userId, locale }, _context, { db, actor, recheck }) => {
    const link = await createPasswordResetLink(db, actor, userId);
    if (!link) {
      await recheck();
      throw new ActionError({ code: 'NOT_FOUND' });
    }
    return { url: linkUrl('/cms/reset', link.token, locale), expiresAt: link.expiresAt };
  },
});
