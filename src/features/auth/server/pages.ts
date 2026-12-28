import { actions } from 'astro:actions';

import { getLocalizedPath, type Locale, type TranslationKey } from '@/i18n';

import { issueCsrfToken } from './csrf';
import { findInvitationEmail, findPasswordResetEmail } from './links';
import { authEnvironment, getCurrentUser, logAuthFailure } from './request';
import { authErrorKey } from '../shared/messages';

import type { AstroGlobal } from 'astro';

interface FormProps {
  csrf: string;
  action: string;
  error: TranslationKey | null;
}

export type SignInPage = { kind: 'unavailable' } | { kind: 'form'; form: FormProps };
export type NewPasswordPage =
  | { kind: 'unavailable' }
  | { kind: 'invalid' }
  | { kind: 'form'; form: FormProps & { token: string; email: string } };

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
  if (await getCurrentUser(astro)) return astro.redirect(getLocalizedPath('/cms', lang), 303);
  return {
    kind: 'form',
    form: {
      csrf: issueCsrfToken(astro.cookies, environment.secret, 'sign-in', environment.secure),
      action: String(actions.auth.signIn),
      error: result?.error ? authErrorKey(result.error.code) : null,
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
      error: result?.error ? authErrorKey(result.error.code) : null,
      token,
      email,
    },
  };
}

export interface SignedInPage {
  name: string;
  signOutAction: string;
  error: TranslationKey | null;
}

/** Without a session the CMS answers 404, so it does not say that something is here. */
export async function loadSignedInPage(astro: AstroGlobal): Promise<SignedInPage | Response> {
  const result = astro.getActionResult(actions.auth.signOut);
  if (result?.data) return astro.redirect(result.data.location, 303);

  const user = await getCurrentUser(astro);
  if (!user) return new Response(null, { status: 404 });
  return {
    name: user.name,
    signOutAction: String(actions.auth.signOut),
    error: result?.error ? authErrorKey(result.error.code) : null,
  };
}
