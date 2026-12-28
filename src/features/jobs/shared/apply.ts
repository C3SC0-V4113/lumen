import { formatDate } from '../../../i18n/date';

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

export const formatDeadline = formatDate;

export const jobStatusKeys = {
  open: 'jobs.status.open',
  closed: 'jobs.status.closed',
  filled: 'jobs.status.filled',
} as const;

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export function parseJobSlug(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 80 && slugPattern.test(value) ? value : null;
}

/**
 * A deadline is a calendar day in UTC: the "Closes" line is shown through the end of that day and
 * left out afterwards. Status, not the clock, still decides whether a role is open.
 */
export function isDeadlineVisible(closesAt: number | null, now: Date): boolean {
  if (closesAt === null) return false;
  const day = new Date(closesAt);
  const endOfDay = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1);
  return now.getTime() < endOfDay;
}
