import { ActionError, defineAction } from 'astro:actions';

import { cookieName } from '@/features/auth/server/cookies';
import { applySetCookies } from '@/features/auth/server/request';
import { endSession } from '@/features/auth/server/session';
import { signIn as signInWithPassword } from '@/features/auth/server/sign-in';
import { trustDevice, trustedDeviceId } from '@/features/auth/server/trusted-device';
import { signInSchema, signOutSchema } from '@/features/auth/shared/schemas';
import { getLocalizedPath } from '@/i18n';

import { guarded, requireCsrf, requireEnvironment } from './guards';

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
      return { location: getLocalizedPath('/cms', input.locale) };
    }),
});

export const signOut = defineAction({
  accept: 'form',
  input: signOutSchema,
  handler: ({ locale }, context) =>
    guarded('sign-out', async () => {
      const environment = requireEnvironment(context);
      await endSession(environment, context.request.headers);
      // Only now: if D1 failed, the session is still open and the browser must not forget it.
      const { secure } = environment;
      context.cookies.delete(cookieName('session', secure), {
        httpOnly: true,
        secure,
        sameSite: 'lax',
        path: '/',
      });
      return { location: getLocalizedPath('/cms/login', locale) };
    }),
});
