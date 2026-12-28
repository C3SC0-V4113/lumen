/**
 * The path as the most lenient reader could understand it: fully decoded, in lower case and with
 * single slashes. Rules that protect something compare against this, never against the raw path.
 */
function lenientPath(pathname: string) {
  let path = pathname;
  for (let round = 0; round < 5; round += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      break;
    }
    if (decoded === path) break;
    path = decoded;
  }
  return path.toLowerCase().replace(/[\\/]+/g, '/');
}

/** Whether a path belongs to the CMS in either language, however it is spelled in the URL. */
export function isCmsPath(pathname: string) {
  return /^(?:\/es)?\/cms(?:\/|$)/.test(lenientPath(pathname));
}

/** API routes need no language prefix, but one under it would be just as private. */
export function isApiPath(pathname: string) {
  return /^(?:\/es)?\/api(?:\/|$)/.test(lenientPath(pathname));
}

/** Actions answer at `/_actions/…`, or on the page itself when the browser posts a plain form. */
export function isPrivateRequest(url: URL) {
  const isAction = url.pathname.startsWith('/_actions/') || url.searchParams.has('_action');
  return isAction || isCmsPath(url.pathname) || isApiPath(url.pathname);
}
