import { isApiPath, isCmsPath } from '@/lib/cms-path';

/** The CMS pages that work without a session, as Astro names their routes. */
const publicPages: ReadonlySet<string> = new Set(
  ['/cms/login', '/cms/invite', '/cms/reset'].flatMap((route) => [route, `/es${route}`])
);

/** The actions that work without a session. Every other one must use `defineCmsAction`. */
export const publicActions: ReadonlySet<string> = new Set([
  'auth.signIn',
  'auth.signOut',
  'auth.acceptInvitation',
  'auth.resetPassword',
]);

interface RequestFacts {
  /** The route Astro will render, so no spelling of the URL can make this differ from it. */
  routePattern: string;
  pathname: string;
  /** The action this request would run, if any. */
  action: string | undefined;
}

/**
 * Whether a request needs a session. The CMS, the API and every action do unless they are listed
 * above, so forgetting to list something closes it instead of opening it.
 */
export function needsSession({ routePattern, pathname, action }: RequestFacts) {
  // Astro's client ends the address of an action with a slash, and Astro ignores that one slash.
  if (action !== undefined && !publicActions.has(action.replace(/\/$/, ''))) return true;
  if (publicPages.has(routePattern)) return false;
  return [routePattern, pathname].some((path) => isCmsPath(path) || isApiPath(path));
}
