import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { RichTextRenderer, safeRichTextHref } from '../../src/components/common/rich-text-renderer';

describe('rich text renderer links', () => {
  it.each(['https://example.com', 'http://example.com', 'mailto:press@example.com'])(
    'allows %s links',
    (href) => expect(safeRichTextHref(href)).toBe(href)
  );
  it('rejects javascript links', () => expect(safeRichTextHref('javascript:alert(1)')).toBeNull());
  it('rejects relative and malformed links', () => {
    expect(safeRichTextHref('/team')).toBeNull();
    expect(safeRichTextHref('not a url')).toBeNull();
  });
  it('renders only paragraph, emphasis, and safe links', () => {
    const view = renderToStaticMarkup(
      createElement(RichTextRenderer, {
        value: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'hello', marks: [{ type: 'bold' }, { type: 'italic' }] },
                {
                  type: 'text',
                  text: ' unsafe',
                  marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
                },
              ],
            },
          ],
        },
      })
    );
    expect(view).toContain('<p><em><strong>hello</strong></em> unsafe</p>');
    expect(view).not.toContain('<a');
  });

  describe('with webLinksOnly', () => {
    const doc = (text: string, href: string) => ({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }],
        },
      ],
    });
    const render = (value: unknown, webLinksOnly: boolean) =>
      renderToStaticMarkup(createElement(RichTextRenderer, { value, webLinksOnly }));

    it('keeps https and http links', () => {
      expect(render(doc('site', 'https://example.com/a'), true)).toContain(
        '<a href="https://example.com/a" rel="noopener noreferrer">site</a>'
      );
      expect(render(doc('site', 'http://example.com'), true)).toContain('<a href=');
    });
    it('keeps a valid web URL with surrounding whitespace, using the parsed address', () => {
      expect(render(doc('site', ' https://example.com'), true)).toContain(
        '<a href="https://example.com/" rel="noopener noreferrer">site</a>'
      );
    });
    it('renders mailto and unsafe links as plain text', () => {
      expect(render(doc('write', 'mailto:kai@example.com'), true)).toBe('<div><p>write</p></div>');
      expect(render(doc('x', 'javascript:alert(1)'), true)).not.toContain('<a');
    });
    it('renders a link with no visible text as nothing', () => {
      expect(render(doc('', 'https://example.com'), true)).not.toContain('<a');
      expect(render(doc('  ', 'https://example.com'), true)).not.toContain('<a');
    });
    it('leaves the default behavior for other callers unchanged', () => {
      expect(render(doc('write', 'mailto:kai@example.com'), false)).toContain('<a href="mailto:');
    });
  });
});
