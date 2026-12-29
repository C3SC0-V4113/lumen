import { getActionContext, type SafeResult } from 'astro:actions';

import type { APIContext } from 'astro';

/**
 * The sign-out button posts a plain form to whatever CMS page it is on. This runs the action before
 * the guard, so signing out twice also ends at the sign-in page, and no page has to handle it. When
 * it fails, the page is rendered again and reads the error with `getActionResult`.
 */
export async function finishSignOut(context: APIContext): Promise<Response | null> {
  const { action, setActionResult, serializeActionResult } = getActionContext(context);
  if (action?.calledFrom !== 'form' || action.name !== 'auth.signOut') return null;
  const result = (await action.handler()) as SafeResult<never, { location: string }>;
  if (result.data) {
    return new Response(null, { status: 303, headers: { Location: result.data.location } });
  }
  setActionResult(action.name, serializeActionResult(result));
  return null;
}
