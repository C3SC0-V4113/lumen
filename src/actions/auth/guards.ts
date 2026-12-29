import { ActionError, type ActionAPIContext } from 'astro:actions';

import { verifyCsrfToken, type CsrfPurpose } from '@/features/auth/server/csrf';
import { clientNetwork } from '@/features/auth/server/rate-limit';
import { authEnvironment, getCurrentSession, logAuthFailure } from '@/features/auth/server/request';

/** Astro checks the origin of form posts only. Auth actions require it on every request. */
function requireSameOrigin(context: ActionAPIContext) {
  if (context.request.headers.get('origin') !== context.url.origin) {
    throw new ActionError({ code: 'FORBIDDEN' });
  }
}

export function requireEnvironment(context: ActionAPIContext) {
  requireSameOrigin(context);
  const environment = authEnvironment(context.url);
  if (!environment) throw new ActionError({ code: 'SERVICE_UNAVAILABLE' });
  return {
    ...environment,
    network: clientNetwork(context.request.headers.get('cf-connecting-ip')),
  };
}

export function requireCsrf(
  context: ActionAPIContext,
  { secret, secure }: { secret: string; secure: boolean },
  purpose: CsrfPurpose,
  submitted: string
) {
  if (!verifyCsrfToken(context.cookies, secret, purpose, submitted, secure)) {
    throw new ActionError({ code: 'FORBIDDEN' });
  }
}

/**
 * Admin-only actions. The permission matrix will replace the role comparison. This refuses early
 * with the right code; the returned actor must also reach the write, which checks it again inside
 * the transaction (`claimAsAdmin`).
 */
export async function requireAdmin(context: ActionAPIContext) {
  const current = await getCurrentSession(context);
  if (!current) throw new ActionError({ code: 'UNAUTHORIZED' });
  if (current.user.role !== 'admin') throw new ActionError({ code: 'FORBIDDEN' });
  return current.actor;
}

/** Lets intended refusals through and turns everything else into a generic, logged 500. */
export async function guarded<T>(step: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ActionError) throw error;
    logAuthFailure(step, error);
    throw new ActionError({ code: 'INTERNAL_SERVER_ERROR' });
  }
}
