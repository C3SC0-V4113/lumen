function decodedPath(pathname: string) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

/** Whether a path belongs to the CMS in either language, however it is spelled in the URL. */
export function isCmsPath(pathname: string) {
  const path = decodedPath(pathname).replace(/\/{2,}/g, '/');
  return /^(?:\/es)?\/cms(?:\/|$)/.test(path);
}

/** Actions answer at `/_actions/…`, or on the page itself when the browser posts a plain form. */
export function isPrivateRequest(url: URL) {
  const isAction = url.pathname.startsWith('/_actions/') || url.searchParams.has('_action');
  return isAction || isCmsPath(url.pathname);
}
