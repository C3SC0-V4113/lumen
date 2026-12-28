import type { Locale } from './index';

/** A fallback entry is English text on a Spanish page, so it needs its own `lang`. */
export function contentLang(lang: Locale, fallback: boolean): Locale | undefined {
  return fallback && lang !== 'en' ? 'en' : undefined;
}

interface ContentStatus {
  fallback: boolean;
  stale: boolean;
}

/** Notices describe only the content that is on the page, never the whole snapshot set. */
export function getContentNotices(shown: readonly ContentStatus[]) {
  return {
    fallback: shown.some((item) => item.fallback),
    stale: shown.some((item) => item.stale),
  };
}
