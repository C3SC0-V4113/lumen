import type { RichText } from '@/features/content/shared/schemas';

/** An embargo holds while its time is in the future; a row without a time has none. */
export function isEmbargoed(until: Date | null | undefined, now: Date): boolean {
  return !!until && until.getTime() > now.getTime();
}

export type StoredEmbargo =
  { kind: 'none' } | { kind: 'unreadable' } | { kind: 'date'; until: Date };

/**
 * Decides from the raw stored value and its SQLite storage class, before any date mapper can coerce
 * it: no row or SQL NULL means no embargo; only an integer of milliseconds that gives a valid date is
 * a date; everything else (text, real, blob, out of range) is unreadable.
 */
export function classifyStoredEmbargo(raw: unknown, storageClass: string | null): StoredEmbargo {
  // Only an absent row or SQL NULL (storage class `null`) is no embargo. A driver may hand back a
  // nullish value for a non-finite real such as 1e999, so the storage class is the authority.
  if (storageClass === null || storageClass === 'null') return { kind: 'none' };
  if (storageClass !== 'integer' || typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
    return { kind: 'unreadable' };
  }
  const until = new Date(raw);
  return Number.isNaN(until.getTime()) ? { kind: 'unreadable' } : { kind: 'date', until };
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
