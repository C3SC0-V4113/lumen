import { getLocalizedPath, type Locale } from '@/i18n';

const MAX_LENGTH = 512;
/** A plain path under `/cms` in either language, with an optional query. No encoded path. */
const PATTERN = /^(?:\/es)?\/cms(?:\/[\w-]+)*\/?(?:\?[\w\-.~*%=&+]*)?$/;
const PUBLIC_PAGE = /^\/cms\/(?:login|invite|reset)(?:\/|\?|$)/;

/**
 * Where to go after signing in, in the language of the form, or null. The value comes from the URL,
 * so only a path that is certainly a CMS page of this site passes: no scheme, host, backslash, dot
 * segment, encoded path or control character can match, and neither can the public auth pages.
 */
export function safeReturnPath(value: unknown, locale: Locale): string | null {
  if (typeof value !== 'string' || value.length > MAX_LENGTH || !PATTERN.test(value)) return null;
  const [path, query] = value.split('?');
  const english = getLocalizedPath(path.replace(/\/$/, ''), 'en');
  if (PUBLIC_PAGE.test(english)) return null;
  const target = getLocalizedPath(english, locale);
  return query ? `${target}?${query}` : target;
}

/** Marks the sign-in page of somebody whose session ended, whatever page they were on. */
export const SESSION_ENDED = 'ended';

/** Where an ended session goes: the sign-in page, which comes back to `url` if it can. */
export function signInPath(url: URL, locale: Locale): string {
  const query = new URLSearchParams(url.search);
  query.delete('_action');
  const next = safeReturnPath(`${url.pathname}${query.size ? `?${query}` : ''}`, locale);
  const recovery = new URLSearchParams({ [SESSION_ENDED]: '1', ...(next && { next }) });
  return `${getLocalizedPath('/cms/login', locale)}?${recovery}`;
}
