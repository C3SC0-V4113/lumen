import { createElement, type ReactNode } from 'react';

interface RichNode {
  type?: string;
  text?: string;
  marks?: { type?: string; attrs?: { href?: string } }[];
  content?: RichNode[];
}

export function safeRichTextHref(href: string | undefined): string | null {
  if (!href) return null;
  try {
    const parsed = new URL(href);
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? href : null;
  } catch {
    return null;
  }
}

interface RenderOptions {
  /** Only http(s) links become anchors; others, and links without text, stay plain text. */
  webLinksOnly: boolean;
}

function resolveHref(node: RichNode, href: string | undefined, options: RenderOptions) {
  if (!options.webLinksOnly) return safeRichTextHref(href);
  if (!href || (node.text ?? '').trim() === '') return null;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function renderNode(node: RichNode, key: string, options: RenderOptions): ReactNode {
  if (node.type === 'text') {
    let content: ReactNode = node.text ?? '';
    for (const [index, mark] of (node.marks ?? []).entries()) {
      if (mark.type === 'bold')
        content = createElement('strong', { key: `${key}-${index}` }, content);
      else if (mark.type === 'italic')
        content = createElement('em', { key: `${key}-${index}` }, content);
      else if (mark.type === 'link') {
        const href = resolveHref(node, mark.attrs?.href, options);
        if (href) {
          content = createElement(
            'a',
            { href, rel: 'noopener noreferrer', key: `${key}-${index}` },
            content
          );
        }
      }
    }
    return content;
  }
  const children = (node.content ?? []).map((child, index) =>
    renderNode(child, `${key}-${index}`, options)
  );
  if (node.type === 'paragraph') return createElement('p', { key }, children);
  if (node.type === 'doc') return createElement('div', { key }, children);
  return null;
}

export function RichTextRenderer({
  value,
  webLinksOnly = false,
}: {
  value: unknown;
  webLinksOnly?: boolean;
}) {
  const root = value as RichNode | null;
  return root?.type === 'doc' ? renderNode(root, 'doc', { webLinksOnly }) : null;
}
