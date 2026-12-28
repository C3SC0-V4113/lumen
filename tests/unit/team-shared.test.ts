import { describe, expect, it } from 'vitest';

import { filterTeam, getNeighbors, normalizeSearch } from '@/features/team/shared/filter';
import {
  personJsonLd,
  richTextToPlainText,
  safeExternalUrl,
  truncate,
} from '@/features/team/shared/links';
import {
  parseMemberSlug,
  parseTeamParams,
  teamQuery,
  type Discipline,
} from '@/features/team/shared/params';
import {
  contentLang,
  getContentNotices,
  getCountText,
  getFirstName,
  getInitials,
} from '@/features/team/shared/presentation';
import { getLocalizedPath, tf } from '@/i18n';

const people: { slug: string; name: string; discipline: Discipline }[] = [
  { slug: 'mar-ortega', name: 'Mar Ortega', discipline: 'art' },
  { slug: 'tomas-vidal', name: 'Tomás Vidal', discipline: 'sound' },
  { slug: 'kai-moreno', name: 'Kai Moreno', discipline: 'design' },
  { slug: 'bo-silva', name: 'Bo Silva', discipline: 'art' },
];

const params = (query: string) => parseTeamParams(new URLSearchParams(query));

describe('team query parameters', () => {
  it('reads a known discipline and a trimmed search', () => {
    expect(params('discipline=art&q=%20kai%20')).toEqual({ discipline: 'art', q: 'kai' });
  });

  it('falls back to everyone for unknown, repeated-empty or oversized values', () => {
    expect(params('discipline=cooking')).toEqual({ discipline: undefined, q: '' });
    expect(params('discipline=')).toEqual({ discipline: undefined, q: '' });
    expect(params(`q=${'a'.repeat(81)}`)).toEqual({ discipline: undefined, q: '' });
    expect(params('')).toEqual({ discipline: undefined, q: '' });
  });

  it('builds a query string without empty values', () => {
    expect(teamQuery({})).toBe('');
    expect(teamQuery({ discipline: 'art', q: '' })).toBe('?discipline=art');
    expect(teamQuery({ discipline: 'code', q: 'a b' })).toBe('?discipline=code&q=a+b');
  });

  it('accepts only slug-shaped member identifiers', () => {
    expect(parseMemberSlug('kai-moreno')).toBe('kai-moreno');
    for (const bad of [
      '',
      'Kai',
      'kai_moreno',
      '../x',
      'a--b',
      '-a',
      'x'.repeat(65),
      undefined,
      3,
    ]) {
      expect(parseMemberSlug(bad)).toBeNull();
    }
  });
});

describe('team filtering', () => {
  it('ignores case and accents when searching names', () => {
    expect(normalizeSearch('  TOMÁS ')).toBe('tomas');
    expect(filterTeam(people, params('q=tomas')).shown.map((member) => member.slug)).toEqual([
      'tomas-vidal',
    ]);
    expect(filterTeam(people, params('q=TOMÁS')).shown).toHaveLength(1);
    expect(filterTeam(people, params('q=ORT')).shown.map((member) => member.slug)).toEqual([
      'mar-ortega',
    ]);
  });

  it('counts each discipline within the search and keeps the total', () => {
    const everyone = filterTeam(people, params(''));
    expect(everyone.counts).toEqual({ art: 2, code: 0, design: 1, sound: 1, production: 0 });
    expect(everyone.matchingTotal).toBe(4);
    expect(everyone.filtered).toBe(false);
    const searched = filterTeam(people, params('q=o'));
    expect(searched.matchingTotal).toBe(4);
    const narrowed = filterTeam(people, params('q=mar&discipline=art'));
    expect(narrowed.shown.map((member) => member.slug)).toEqual(['mar-ortega']);
    expect(narrowed.counts.art).toBe(1);
    expect(narrowed.total).toBe(4);
    expect(narrowed.filtered).toBe(true);
  });

  it('returns nothing, not everyone, when nobody matches', () => {
    const none = filterTeam(people, params('q=zzz'));
    expect(none.shown).toEqual([]);
    expect(none.matchingTotal).toBe(0);
  });
});

describe('previous and next', () => {
  it('has no previous at the start and no next at the end', () => {
    expect(getNeighbors(people, 'mar-ortega')).toEqual({
      previous: null,
      next: { slug: 'tomas-vidal', name: 'Tomás Vidal' },
    });
    expect(getNeighbors(people, 'bo-silva')).toEqual({
      previous: { slug: 'kai-moreno', name: 'Kai Moreno' },
      next: null,
    });
  });

  it('returns both neighbours in the middle and none for an unknown slug', () => {
    const middle = getNeighbors(people, 'tomas-vidal');
    expect(middle.previous?.slug).toBe('mar-ortega');
    expect(middle.next?.slug).toBe('kai-moreno');
    expect(getNeighbors(people, 'nobody')).toEqual({ previous: null, next: null });
  });
});

describe('team presentation', () => {
  it('computes notices only from the content that is shown', () => {
    const shown = [
      { fallback: false, stale: false },
      { fallback: false, stale: true },
    ];
    expect(getContentNotices(shown)).toEqual({ fallback: false, stale: true });
    expect(getContentNotices([])).toEqual({ fallback: false, stale: false });
    expect(getContentNotices([{ fallback: true, stale: false }]).fallback).toBe(true);
  });

  it('marks fallback content as English only on a Spanish page', () => {
    expect(contentLang('es', true)).toBe('en');
    expect(contentLang('es', false)).toBeUndefined();
    expect(contentLang('en', true)).toBeUndefined();
  });

  it('derives initials and first names', () => {
    expect(getInitials('Kai Moreno')).toBe('KM');
    expect(getInitials('tomás vidal')).toBe('TV');
    expect(getInitials('Cher')).toBe('C');
    expect(getInitials('  ')).toBe('');
    expect(getFirstName('Kai Moreno')).toBe('Kai');
  });

  it('words the result count for every case in both languages', () => {
    expect(getCountText('en', { shown: 23, total: 23, filtered: false })).toBe('23 people');
    expect(getCountText('en', { shown: 1, total: 23, filtered: false })).toBe('1 person');
    expect(getCountText('en', { shown: 5, total: 23, filtered: true })).toBe('5 of 23 people');
    expect(getCountText('en', { shown: 1, total: 23, filtered: true })).toBe('1 of 23 people');
    expect(getCountText('en', { shown: 0, total: 23, filtered: true })).toBe('No one matches');
    expect(getCountText('es', { shown: 5, total: 23, filtered: true })).toBe('5 de 23 personas');
    expect(getCountText('es', { shown: 0, total: 23, filtered: true })).toBe('Nadie coincide');
  });

  it('fills placeholders and leaves unknown ones visible', () => {
    expect(tf('en', 'person.previous', { name: 'Ana' })).toBe('Previous: Ana');
    expect(tf('es', 'person.next', { name: 'Ana' })).toBe('Siguiente: Ana');
    expect(tf('en', 'person.next', {})).toBe('Next: {name}');
  });

  it('keeps the person route localized', () => {
    expect(getLocalizedPath('/team/kai-moreno', 'es')).toBe('/es/team/kai-moreno');
  });
});

describe('external links and structured data', () => {
  it('allows only http and https web addresses', () => {
    expect(safeExternalUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeExternalUrl('http://example.com/')).toBe('http://example.com/');
    for (const bad of [
      'mailto:a@b.co',
      'javascript:alert(1)',
      '/relative',
      'nope',
      'data:text/html,x',
    ]) {
      expect(safeExternalUrl(bad)).toBeNull();
    }
  });

  it('flattens rich text and truncates on a boundary', () => {
    const doc = {
      type: 'doc' as const,
      content: [
        { type: 'paragraph' as const, content: [{ type: 'text' as const, text: 'One. ' }] },
        { type: 'paragraph' as const },
        { type: 'paragraph' as const, content: [{ type: 'text' as const, text: 'Two.' }] },
      ],
    };
    expect(richTextToPlainText(doc)).toBe('One. Two.');
    expect(richTextToPlainText(null)).toBe('');
    expect(truncate('short', 10)).toBe('short');
    expect(truncate('abcdefghij', 5)).toBe('abcd…');
  });

  it('serialises Person data with `<` escaped so it cannot close the script block', () => {
    const json = personJsonLd({
      name: 'Kai </script><b>',
      role: 'Writer',
      url: 'https://lumen.example/team/kai',
      organizationUrl: 'https://lumen.example/',
      sameAs: ['https://example.com/kai'],
      description: 'Hi',
    });
    expect(json).not.toContain('<');
    const parsed = JSON.parse(json);
    expect(parsed['@type']).toBe('Person');
    expect(parsed.name).toBe('Kai </script><b>');
    expect(parsed.sameAs).toEqual(['https://example.com/kai']);
    expect(
      JSON.parse(
        personJsonLd({
          name: 'A',
          role: 'B',
          url: 'https://x.example/',
          organizationUrl: 'https://x.example/',
          sameAs: [],
          description: 'd',
        })
      ).sameAs
    ).toBeUndefined();
  });
});
