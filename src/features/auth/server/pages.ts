import { actions, isInputError, type ActionError } from 'astro:actions';

import { getLocalizedPath, type Locale, type TranslationKey } from '@/i18n';

import { issueCsrfToken } from './csrf';
import { findInvitationEmail, findPasswordResetEmail } from './links';
import { authEnvironment, getCurrentUser, logAuthFailure } from './request';
import { authErrorKey, knownFieldErrors, type FieldErrors } from '../shared/messages';
import { safeReturnPath, SESSION_ENDED } from '../shared/return-path';

import type { AstroGlobal } from 'astro';

interface FormProps {
  csrf: string;
  action: string;
  error: TranslationKey | null;
  fieldErrors: FieldErrors;
}

export type SignInPage =
  | { kind: 'unavailable' }
  | { kind: 'form'; ended: boolean; form: FormProps & { email: string; next: string | null } };
export type NewPasswordPage =
  | { kind: 'unavailable' }
  | { kind: 'invalid' }
  | { kind: 'form'; form: FormProps & { token: string; email: string } };

/** What a form post without script has to show again. The password is never part of it. */
function refusal(error: ActionError | undefined) {
  return {
    error: error ? authErrorKey(error.code) : null,
    fieldErrors: error && isInputError(error) ? knownFieldErrors(error.fields) : {},
  };
}

/** The address from a refused post, so that it does not have to be typed again. */
async function submittedEmail(request: Request, error: ActionError | undefined) {
  if (!error || error.code === 'CONTENT_TOO_LARGE') return '';
  try {
    // A copy, because the React renderer reads the body of the same request.
    const email = (await request.clone().formData()).get('email');
    return typeof email === 'string' ? email.slice(0, 254) : '';
  } catch {
    return '';
  }
}

/**
 * Prepares the sign-in page. Returns a redirect when there is already a session, or when a plain
 * form post (no script) just signed in. Runs in the page, before rendering, because it sets
 * cookies and the status.
 */
export async function loadSignInPage(
  astro: AstroGlobal,
  lang: Locale
): Promise<SignInPage | Response> {
  const result = astro.getActionResult(actions.auth.signIn);
  if (result?.data) return astro.redirect(result.data.location, 303);

  const environment = authEnvironment(astro.url);
  if (!environment) {
    astro.response.status = 503;
    return { kind: 'unavailable' };
  }
  const next = safeReturnPath(astro.url.searchParams.get('next'), lang);
  const destination = next ?? getLocalizedPath('/cms', lang);
  if (await getCurrentUser(astro)) return astro.redirect(destination, 303);
  const query = new URLSearchParams(String(actions.auth.signIn).replace(/^\?/, ''));
  if (next) query.set('next', next);
  return {
    kind: 'form',
    ended: astro.url.searchParams.get(SESSION_ENDED) === '1',
    form: {
      csrf: issueCsrfToken(astro.cookies, environment.secret, 'sign-in', environment.secure),
      action: `?${query}`,
      next,
      ...refusal(result?.error),
      email: await submittedEmail(astro.request, result?.error),
    },
  };
}

const links = {
  invitation: {
    action: actions.auth.acceptInvitation,
    csrf: 'invitation',
    findEmail: findInvitationEmail,
  },
  reset: {
    action: actions.auth.resetPassword,
    csrf: 'password-reset',
    findEmail: findPasswordResetEmail,
  },
} as const;

/** Prepares an invitation or reset page. Opening it never spends the link. */
export async function loadNewPasswordPage(
  astro: AstroGlobal,
  purpose: keyof typeof links
): Promise<NewPasswordPage | Response> {
  const link = links[purpose];
  const result = astro.getActionResult(link.action);
  if (result?.data) return astro.redirect(result.data.location, 303);

  const environment = authEnvironment(astro.url);
  if (!environment) {
    astro.response.status = 503;
    return { kind: 'unavailable' };
  }
  const token = astro.url.searchParams.get('token') ?? '';
  let email: string | null;
  try {
    email = token ? await link.findEmail(environment.db, token) : null;
  } catch (error) {
    logAuthFailure('link lookup', error);
    astro.response.status = 503;
    return { kind: 'unavailable' };
  }
  if (!email) {
    astro.response.status = 410;
    return { kind: 'invalid' };
  }
  const query = new URLSearchParams(String(link.action).replace(/^\?/, ''));
  query.set('token', token);
  return {
    kind: 'form',
    form: {
      csrf: issueCsrfToken(astro.cookies, environment.secret, link.csrf, environment.secure),
      action: `?${query}`,
      ...refusal(result?.error),
      token,
      email,
    },
  };
}
