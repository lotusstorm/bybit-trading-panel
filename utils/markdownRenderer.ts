export interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
}

export interface RenderedMarkdown {
  html: string;
  headings: MarkdownHeading[];
}

const escapeHtml = (value: string) => {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const slugify = (value: string) => {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[`*_()[\]{}:;,.!?/\\|+=]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return slug || 'section';
};

const normalizeImageSrc = (src: string) => {
  if (/^(https?:|data:|\/)/.test(src)) return src;
  return src.replace(/^\.\/assets\//, '/docs/assets/');
};

const renderInline = (value: string) => {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)]\(([^)]+)\)/g, (_match, label: string, href: string) => {
      const safeHref = escapeHtml(href);
      return `<a href="${safeHref}" target="_blank" rel="noreferrer">${label}</a>`;
    });
};

export const renderMarkdown = (markdown: string): RenderedMarkdown => {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  const headings: MarkdownHeading[] = [];
  let listType: 'ul' | 'ol' | undefined;
  let paragraph: string[] = [];
  const usedIds = new Map<string, number>();

  const closeList = () => {
    if (!listType) return;
    html.push(`</${listType}>`);
    listType = undefined;
  };

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    html.push(`<p>${renderInline(paragraph.join(' '))}</p>`);
    paragraph = [];
  };

  const getUniqueHeadingId = (text: string) => {
    const base = slugify(text);
    const count = usedIds.get(base) ?? 0;
    usedIds.set(base, count + 1);
    return count === 0 ? base : `${base}-${count + 1}`;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    if (line.trim() === '') {
      flushParagraph();
      closeList();
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      flushParagraph();
      closeList();

      const marker = headingMatch[1] ?? '#';
      const level = marker.length;
      const text = (headingMatch[2] ?? '').trim();
      const id = getUniqueHeadingId(text);

      headings.push({ id, level, text });
      html.push(`<h${level} id="${id}">${renderInline(text)}</h${level}>`);
      continue;
    }

    const imageMatch = /^!\[([^\]]*)]\(([^)]+)\)$/.exec(line.trim());
    if (imageMatch) {
      flushParagraph();
      closeList();

      const alt = (imageMatch[1] ?? '').trim();
      const src = normalizeImageSrc((imageMatch[2] ?? '').trim());
      html.push(
        `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="eager"><figcaption>${renderInline(alt)}</figcaption></figure>`
      );
      continue;
    }

    const unorderedMatch = /^\s*-\s+(.+)$/.exec(line);
    if (unorderedMatch) {
      flushParagraph();
      if (listType !== 'ul') {
        closeList();
        listType = 'ul';
        html.push('<ul>');
      }
      html.push(`<li>${renderInline(unorderedMatch[1] ?? '')}</li>`);
      continue;
    }

    const orderedMatch = /^\s*\d+\.\s+(.+)$/.exec(line);
    if (orderedMatch) {
      flushParagraph();
      if (listType !== 'ol') {
        closeList();
        listType = 'ol';
        html.push('<ol>');
      }
      html.push(`<li>${renderInline(orderedMatch[1] ?? '')}</li>`);
      continue;
    }

    const quoteMatch = /^>\s+(.+)$/.exec(line);
    if (quoteMatch) {
      flushParagraph();
      closeList();
      html.push(`<blockquote>${renderInline(quoteMatch[1] ?? '')}</blockquote>`);
      continue;
    }

    closeList();
    paragraph.push(line.trim());
  }

  flushParagraph();
  closeList();

  return {
    html: html.join('\n'),
    headings,
  };
};
