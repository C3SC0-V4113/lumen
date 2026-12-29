import { ActionError, defineAction } from 'astro:actions';

import { cookieName } from '@/features/auth/server/cookies';
import { applySetCookies } from '@/features/auth/server/request';
import { forgetReturning, rememberReturning } from '@/features/auth/server/returning';
import { endSession } from '@/features/auth/server/session';
import { signIn as signInWithPassword } from '@/features/auth/server/sign-in';
import { deviceCookie, trustDevice } from '@/features/auth/server/trusted-device';
import { safeReturnPath } from '@/features/auth/shared/return-path';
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
          device: deviceCookie(context.cookies, secure),
        },
        input
      );
      if (outcome.kind === 'limited') throw new ActionError({ code: 'TOO_MANY_REQUESTS' });
      if (outcome.kind === 'rejected') throw new ActionError({ code: 'UNAUTHORIZED' });
      applySetCookies(context.cookies, outcome.setCookies);
      trustDevice(context.cookies, secret, outcome.device, secure);
      rememberReturning(context.cookies, secret, outcome.device.userId, secure);
      const next = safeReturnPath(input.next, input.locale);
      return { location: next ?? getLocalizedPath('/cms', input.locale) };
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
      forgetReturning(context.cookies, secure);
      return { location: getLocalizedPath('/cms/login', locale) };
    }),
});
