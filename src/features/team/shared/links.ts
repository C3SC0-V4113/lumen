import type { RichText } from '@/features/content/shared/schemas';

/** Team links open in a new tab, so only plain web addresses are allowed (no mailto:). */
export function safeExternalUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export function richTextToPlainText(value: RichText | null): string {
  if (!value) return '';
  return value.content
    .map((paragraph) => (paragraph.content ?? []).map((node) => node.text).join(''))
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

interface PersonSchemaInput {
  name: string;
  role: string;
  url: string;
  organizationUrl: string;
  sameAs: readonly string[];
  description: string;
}

/** Serialised for a `application/ld+json` data block; `<` is escaped so it cannot close the tag. */
export function personJsonLd(input: PersonSchemaInput): string {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: input.name,
    jobTitle: input.role,
    description: input.description,
    url: input.url,
    worksFor: { '@type': 'Organization', name: 'Lumen', url: input.organizationUrl },
    ...(input.sameAs.length > 0 ? { sameAs: input.sameAs } : {}),
  }).replace(/</gu, '\\u003c');
}
