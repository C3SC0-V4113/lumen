import type { Locale } from '../../../i18n';

export type ApplyTarget =
  { kind: 'link'; href: string } | { kind: 'email'; href: string; address: string };

const emailPattern = /^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[^\s@<>"',;:()[\]\\]+$/u;

/** Applications go to a web address or an email address from the content; nothing else. */
export function getApplyTarget(value: string): ApplyTarget | null {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      return { kind: 'link', href: url.href };
    }
    if (url.protocol === 'mailto:') {
      const address = decodeURIComponent(url.pathname).trim();
      return emailPattern.test(address)
        ? { kind: 'email', href: `mailto:${address}`, address }
        : null;
    }
  } catch {
    // An unparsable address has no apply target.
  }
  return null;
}

/** Dates are shown in UTC so the same deadline reads the same for every visitor. */
export function formatDeadline(value: number, lang: Locale): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(value)
  );
}

export const jobStatusKeys = {
  open: 'jobs.status.open',
  closed: 'jobs.status.closed',
  filled: 'jobs.status.filled',
} as const;

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export function parseJobSlug(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 80 && slugPattern.test(value) ? value : null;
}
