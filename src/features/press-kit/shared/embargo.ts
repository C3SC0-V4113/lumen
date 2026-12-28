import type { RichText } from '../../content/shared/schemas';

/** An embargo holds while its time is in the future; there is no embargo without a time. */
export function isEmbargoed(until: Date | null | undefined, now: Date): boolean {
  return !!until && until.getTime() > now.getTime();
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
