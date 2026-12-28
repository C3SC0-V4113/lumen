import { describe, expect, it } from 'vitest';

import {
  formatDeadline,
  getApplyTarget,
  isDeadlineVisible,
  parseJobSlug,
} from '@/features/jobs/shared/apply';
import { isEmbargoed, richTextParagraphs } from '@/features/press-kit/shared/embargo';
import { contentLang, getContentNotices } from '@/i18n/content';
import { buildRobotsTxt, buildSitemap, escapeXml } from '@/lib/seo';

describe('sitemap and robots', () => {
  it('escapes XML special characters', () => {
    expect(escapeXml(`a&b<c>"d"'e'`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;');
  });

  it('lists each locale with alternates only for the locales that exist', () => {
    const xml = buildSitemap(
      [
        { path: '/team', locales: ['en', 'es'] },
        { path: '/jobs/only-english', locales: ['en'] },
      ],
      'https://lumen.example'
    );
    expect(xml).toContain('<loc>https://lumen.example/team</loc>');
    expect(xml).toContain('<loc>https://lumen.example/es/team</loc>');
    expect(xml).toContain('hreflang="es" href="https://lumen.example/es/team"');
    expect(xml).toContain('hreflang="x-default" href="https://lumen.example/team"');
    expect(xml).toContain('<loc>https://lumen.example/jobs/only-english</loc>');
    expect(xml).not.toContain('/es/jobs/only-english');
    expect(xml.startsWith('<?xml')).toBe(true);
  });

  it('escapes slugs that carry XML characters', () => {
    const xml = buildSitemap([{ path: "/jobs/a&b'c", locales: ['en'] }], 'https://lumen.example');
    expect(xml).not.toContain("a&b'c");
    expect(xml).toContain('&amp;');
  });

  it('lists the sitemap only in production, never names the CMS and never blocks crawling', () => {
    const production = buildRobotsTxt('production', 'https://lumen.example');
    expect(production).not.toContain('/cms');
    expect(production).toContain('Allow: /');
    expect(production).toContain('Sitemap: https://lumen.example/sitemap.xml');
    for (const env of ['staging', 'local']) {
      expect(buildRobotsTxt(env, 'https://x.example')).toBe('User-agent: *\nAllow: /\n');
    }
  });
});

describe('job helpers', () => {
  it('accepts web and email apply targets and rejects everything else', () => {
    expect(getApplyTarget('https://example.com/apply')).toEqual({
      kind: 'link',
      href: 'https://example.com/apply',
    });
    expect(getApplyTarget('mailto:jobs@lumen.example')).toEqual({
      kind: 'email',
      href: 'mailto:jobs@lumen.example',
      address: 'jobs@lumen.example',
    });
    for (const bad of [
      'javascript:alert(1)',
      'mailto:not an email',
      'mailto:',
      'mailto:a@b',
      '/relative',
      'nope',
      'data:text/html,x',
    ]) {
      expect(getApplyTarget(bad)).toBeNull();
    }
  });

  it('drops mailto query parameters so a subject or body cannot be injected', () => {
    expect(getApplyTarget('mailto:jobs@lumen.example?bcc=evil@x.co')?.href).toBe(
      'mailto:jobs@lumen.example'
    );
  });

  it('formats deadlines in UTC per language', () => {
    expect(formatDeadline(Date.UTC(2026, 10, 30, 23, 59), 'en')).toBe('November 30, 2026');
    expect(formatDeadline(Date.UTC(2026, 10, 30, 23, 59), 'es')).toBe('30 de noviembre de 2026');
  });

  it('shows the deadline through the end of its UTC day and hides it afterwards', () => {
    const closesAt = Date.UTC(2026, 10, 30, 9, 30);
    expect(isDeadlineVisible(closesAt, new Date('2026-11-29T23:59:59Z'))).toBe(true);
    expect(isDeadlineVisible(closesAt, new Date('2026-11-30T00:00:00Z'))).toBe(true);
    expect(isDeadlineVisible(closesAt, new Date('2026-11-30T23:59:59.999Z'))).toBe(true);
    expect(isDeadlineVisible(closesAt, new Date('2026-12-01T00:00:00Z'))).toBe(false);
    expect(isDeadlineVisible(closesAt, new Date('2027-03-01T00:00:00Z'))).toBe(false);
    expect(isDeadlineVisible(null, new Date('2026-11-30T00:00:00Z'))).toBe(false);
  });

  it('accepts only slug-shaped job identifiers', () => {
    expect(parseJobSlug('technical-sound-designer')).toBe('technical-sound-designer');
    for (const bad of ['', 'A', '../x', 'a_b', 'x'.repeat(81), undefined, 4]) {
      expect(parseJobSlug(bad)).toBeNull();
    }
  });
});

describe('press kit helpers', () => {
  it('holds an embargo until its time and never without one', () => {
    const now = new Date('2026-12-28T12:00:00Z');
    expect(isEmbargoed(new Date('2026-12-28T12:00:01Z'), now)).toBe(true);
    expect(isEmbargoed(new Date('2026-12-28T12:00:00Z'), now)).toBe(false);
    expect(isEmbargoed(new Date('2026-01-01T00:00:00Z'), now)).toBe(false);
    expect(isEmbargoed(null, now)).toBe(false);
    expect(isEmbargoed(undefined, now)).toBe(false);
  });

  it('splits rich text into paragraphs and skips empty ones', () => {
    expect(
      richTextParagraphs({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'One' }] },
          { type: 'paragraph' },
          { type: 'paragraph', content: [{ type: 'text', text: ' Two ' }] },
        ],
      })
    ).toEqual(['One', 'Two']);
    expect(richTextParagraphs(null)).toEqual([]);
  });
});

describe('shared content helpers', () => {
  it('keeps the helpers shared by every page', () => {
    expect(contentLang('es', true)).toBe('en');
    expect(contentLang('en', true)).toBeUndefined();
    expect(getContentNotices([{ fallback: true, stale: false }]).fallback).toBe(true);
  });
});

describe('mailto apply targets', () => {
  it('keeps the validated mailbox through the serialized href', () => {
    for (const address of ['a?b@lumen.example', 'a#b@lumen.example', 'a%b@lumen.example']) {
      const target = getApplyTarget(
        `mailto:${encodeURIComponent(address.split('@')[0])}@lumen.example`
      );
      expect(target).toMatchObject({ kind: 'email', address });
      const reparsed = new URL(target!.href);
      expect(reparsed.search).toBe('');
      expect(reparsed.hash).toBe('');
      expect(decodeURIComponent(reparsed.pathname)).toBe(address);
    }
  });

  it('drops the query, rejects malformed escapes and more than one mailbox', () => {
    expect(getApplyTarget('mailto:jobs@lumen.example?subject=Hi')?.href).toBe(
      'mailto:jobs@lumen.example'
    );
    expect(getApplyTarget('mailto:jobs%E0%A4%A@lumen.example')).toBeNull();
    expect(getApplyTarget('mailto:a@lumen.example,b@lumen.example')).toBeNull();
    expect(getApplyTarget('mailto:a@b@lumen.example')).toBeNull();
    // A control at an edge must not be trimmed away and accepted.
    expect(getApplyTarget('mailto:ab@lumen.example%0A')).toBeNull();
    expect(getApplyTarget('mailto:%0Aab@lumen.example')).toBeNull();
    for (const bad of ['a..b', '.ab', 'ab.', 'a%00b', 'a%7Fb', 'a%0Ab']) {
      expect(getApplyTarget(`mailto:${bad}@lumen.example`)).toBeNull();
    }
  });
});
