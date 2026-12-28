import { getLocalizedPath } from '@/i18n';

export type NavCurrent = 'page' | 'section' | undefined;

function normalize(pathname: string): string {
  const path = getLocalizedPath(pathname.split(/[?#]/)[0] ?? '/', 'en');
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

/**
 * Relates the current pathname to a nav link. `page` is the exact page (`aria-current="page"`);
 * `section` is a nested route under the link, such as `/team/<slug>` under `/team`.
 * Locale prefixes and trailing slashes are ignored.
 */
export function navCurrent(pathname: string, href: string): NavCurrent {
  const current = normalize(pathname);
  const target = normalize(href);
  if (current === target) return 'page';
  if (target !== '/' && current.startsWith(`${target}/`)) return 'section';
  return undefined;
}
