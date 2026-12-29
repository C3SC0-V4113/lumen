import { ActionError, getActionContext } from 'astro:actions';

import { getLocaleFromUrl } from '@/i18n';
import { isCmsPath } from '@/lib/cms-path';

import { needsSession } from './access';
import { finishSignOut } from './finish-sign-out';
import { authEnvironment, getCurrentSession } from './request';
import { isReturning } from './returning';
import { signInPath } from '../shared/return-path';

import type { APIContext } from 'astro';

/** Requests already refused. Astro renders the 404 page for them in a second pass. */
const refused = new WeakSet<Request>();

/**
 * Lets the request through (null) or answers it. Everything that needs a session and has none gets
 * an empty 404, which Astro turns into the site's normal 404 page, exactly as for an address that
 * does not exist. Only a browser whose own session ended is sent to sign in again.
 */
export async function guardRequest(context: APIContext): Promise<Response | null> {
  const { request, url, routePattern, locals } = context;
  if (refused.has(request)) return null;

  const signedOut = await finishSignOut(context);
  if (signedOut) return signedOut;

  const { action, serializeActionResult } = getActionContext(context);
  if (!needsSession({ routePattern, pathname: url.pathname, action: action?.name })) return null;

  const session = await getCurrentSession(context);
  if (session) {
    locals.session = session;
    return null;
  }

  const environment = authEnvironment(url);
  if (environment && (await isReturning(environment, context.cookies))) {
    if (action?.calledFrom === 'rpc') {
      const { body, status, contentType } = serializeActionResult({
        data: undefined,
        error: new ActionError({ code: 'UNAUTHORIZED' }),
      }) as { body: string; status: number; contentType: string };
      return new Response(body, { status, headers: { 'Content-Type': contentType } });
    }
    if (isCmsPath(url.pathname)) {
      return new Response(null, {
        status: 303,
        headers: { Location: signInPath(url, getLocaleFromUrl(url)) },
      });
    }
  }
  refused.add(request);
  // Without the text, HTTP/1.1 would show that this 404 is not the one of an unknown address.
  return new Response(null, { status: 404, statusText: 'Not Found' });
}
