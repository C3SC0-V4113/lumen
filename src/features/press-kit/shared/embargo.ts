import type { RichText } from '../../content/shared/schemas';

/**
 * An embargo holds while its time is in the future; a row without a time has none. A value that
 * is present but unreadable (an invalid date) also holds: the kit stays withheld until fixed.
 */
export function isEmbargoed(until: Date | null | undefined, now: Date): boolean {
  if (!until) return false;
  const time = until.getTime();
  return Number.isNaN(time) || time > now.getTime();
}

export function isReadableDate(value: Date | null | undefined): value is Date {
  return !!value && !Number.isNaN(value.getTime());
}

export function richTextParagraphs(value: RichText | null): string[] {
  if (!value) return [];
  return value.content
    .map((paragraph) =>
      (paragraph.content ?? [])
        .map((node) => node.text)
        .join('')
        .trim()
    )
    .filter(Boolean);
}
