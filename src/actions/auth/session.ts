import { ActionError, defineAction } from 'astro:actions';

import { auditEntry } from '@/features/auth/server/audit';
import { createAuth } from '@/features/auth/server/auth';
import { applySetCookies, getCurrentUser } from '@/features/auth/server/request';
import { signIn as signInWithPassword } from '@/features/auth/server/sign-in';
import { trustDevice, trustedDeviceId } from '@/features/auth/server/trusted-device';
import { signInSchema } from '@/features/auth/shared/schemas';
import { getLocaleFromUrl, getLocalizedPath } from '@/i18n';

import { guarded, requireCsrf, requireEnvironment } from './guards';

import type { ActionAPIContext } from 'astro:actions';

/** Client calls go to `/_actions/…`, so the language comes from the page that sent the form. */
export function pageLocale(context: ActionAPIContext) {
  const referer = context.request.headers.get('referer');
  const page = referer && URL.canParse(referer) ? new URL(referer) : context.url;
  return getLocaleFromUrl(page.pathname);
}

export const signIn = defineAction({
  accept: 'form',
  input: signInSchema,
  handler: (input, context) =>
    guarded('sign-in', async () => {
      const environment = requireEnvironment(context);
      requireCsrf(context, environment, 'sign-in', input.csrf);
      const { secret, secure } = environment;
      const outcome = await signInWithPassword(
        {
          ...environment,
          headers: context.request.headers,
          deviceId: trustedDeviceId(context.cookies, secret, input.email, secure),
        },
        input
      );
      if (outcome.kind === 'limited') throw new ActionError({ code: 'TOO_MANY_REQUESTS' });
      if (outcome.kind === 'rejected') throw new ActionError({ code: 'UNAUTHORIZED' });
      applySetCookies(context.cookies, outcome.setCookies);
      trustDevice(context.cookies, secret, input.email, secure);
      return { location: getLocalizedPath('/cms', pageLocale(context)) };
    }),
});

export const signOut = defineAction({
  accept: 'form',
  handler: (_input, context) =>
    guarded('sign-out', async () => {
      const environment = requireEnvironment(context);
      const user = await getCurrentUser(context);
      const { headers } = await createAuth(environment).api.signOut({
        headers: context.request.headers,
        returnHeaders: true,
      });
      applySetCookies(context.cookies, headers.getSetCookie());
      if (user) {
        await auditEntry(environment.db, {
          action: 'auth.sign_out',
          actorId: user.id,
          entityType: 'user',
          entityId: user.id,
        });
      }
      return { location: getLocalizedPath('/cms/login', pageLocale(context)) };
    }),
});
