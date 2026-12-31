export type MarkdownInline =
  | { type: 'text' | 'code'; value: string }
  | { type: 'strong' | 'emphasis' | 'strike'; children: MarkdownInline[] }
  | { type: 'link'; href: string; children: MarkdownInline[] }
  | { type: 'image'; href: string; alt: string }
  | { type: 'break' };

export type MarkdownAlign = 'left' | 'center' | 'right' | null;

export type MarkdownBlock =
  | {
      type: 'paragraph' | 'heading' | 'quote';
      level?: number;
      children: MarkdownInline[];
    }
  | { type: 'list'; ordered: boolean; items: MarkdownInline[][] }
  | { type: 'code'; language: string; value: string }
  | {
      type: 'table';
      align: MarkdownAlign[];
      header: MarkdownInline[][];
      rows: MarkdownInline[][][];
    }
  | { type: 'rule' };

// `![alt](url "title")`: captures alt and href; the title is discarded.
const imagePattern = String.raw`!\[([^\]]*)\]\(([^\s)]+)(?:\s+"[^"]*")?\)`;

// Lines that start another block, and so end a table.
const blockStart =
  /^\s{0,3}(?:```|>|#{1,6}\s|(?:[-+*]|\d+[.)])\s+\S|(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$)/;

/** Split a table row on its unescaped pipes; `\|` is a literal pipe. */
function splitTableRow(line: string): string[] {
  const cells = [''];
  for (const part of line.trim().match(/\\[\\|]|\||[^\\|]+|\\/g) ?? []) {
    if (part === '|') cells.push('');
    else cells[cells.length - 1] += part === '\\|' ? '|' : part;
  }
  // The outer pipes are optional and do not make cells of their own.
  if (cells.length > 1 && !cells[0]!.trim()) cells.shift();
  if (cells.length > 1 && line.trim().endsWith('|') && !cells.at(-1))
    cells.pop();
  return cells.map((cell) => cell.trim());
}

/** Column alignments when `delimiter` turns `header` into a table, else null. */
function tableAlignment(
  header: string,
  delimiter: string | undefined,
): MarkdownAlign[] | null {
  if (!delimiter?.includes('|') || !/^\s{0,3}[|:\-\s]+$/.test(delimiter))
    return null;
  const marks = splitTableRow(delimiter);
  if (
    !marks.every((mark) => /^:?-+:?$/.test(mark)) ||
    splitTableRow(header).length !== marks.length
  )
    return null;
  return marks.map((mark) => {
    const right = mark.endsWith(':');
    if (mark.startsWith(':')) return right ? 'center' : 'left';
    return right ? 'right' : null;
  });
}

/** Parse the supported Markdown subset into inert data. Raw HTML is always text. */
export function parseMarkdown(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  const flushParagraph = () => {
    if (paragraph.length)
      blocks.push({
        type: 'paragraph',
        children: parseInline(paragraph.join('\n')),
      });
    paragraph = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const fence = line.match(/^\s{0,3}```\s*([\w.+-]{0,40})\s*$/);
    if (fence) {
      flushParagraph();
      const code: string[] = [];
      while (
        index + 1 < lines.length &&
        !/^\s{0,3}```\s*$/.test(lines[index + 1]!)
      )
        code.push(lines[++index]!);
      if (index + 1 < lines.length) index += 1;
      blocks.push({
        type: 'code',
        language: fence[1] ?? '',
        value: code.join('\n'),
      });
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        level: heading[1]!.length,
        children: parseInline(heading[2]!),
      });
      continue;
    }
    if (/^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line)) {
      flushParagraph();
      blocks.push({ type: 'rule' });
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      flushParagraph();
      const quote: string[] = [];
      while (index < lines.length && /^\s{0,3}>/.test(lines[index]!))
        quote.push(lines[index++]!.replace(/^\s{0,3}>\s?/, ''));
      index -= 1;
      blocks.push({ type: 'quote', children: parseInline(quote.join('\n')) });
      continue;
    }
    const marker = line.match(/^\s{0,3}([-+*]|\d+[.)])\s+(.+)$/);
    if (marker) {
      flushParagraph();
      const ordered = /^\d/.test(marker[1]!);
      const items = [parseInline(marker[2]!)];
      while (index + 1 < lines.length) {
        const next = lines[index + 1]!.match(/^\s{0,3}([-+*]|\d+[.)])\s+(.+)$/);
        if (!next || /^\d/.test(next[1]!) !== ordered) break;
        items.push(parseInline(next[2]!));
        index += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    const align = tableAlignment(line, lines[index + 1]);
    if (align) {
      flushParagraph();
      index += 1;
      const rows: MarkdownInline[][][] = [];
      while (lines[index + 1]?.trim() && !blockStart.test(lines[index + 1]!)) {
        const cells = splitTableRow(lines[++index]!);
        // Short rows are padded and extra cells dropped, as in GitHub tables.
        rows.push(align.map((_, column) => parseInline(cells[column] ?? '')));
      }
      blocks.push({
        type: 'table',
        align,
        header: splitTableRow(line).map(parseInline),
        rows,
      });
      continue;
    }
    paragraph.push(line);
  }
  flushParagraph();
  return blocks;
}

function parseInline(value: string): MarkdownInline[] {
  const nodes: MarkdownInline[] = [];
  // Emphasis runs must be "flanking": a delimiter cannot open directly before
  // whitespace or close directly after it (so `2 * 3 and 4 * 5` stays literal),
  // and `_`/`__` additionally cannot sit inside a word (so `my_variable_name`
  // keeps its underscores). `*`/`**` intra-word emphasis is allowed, matching
  // CommonMark. Capture groups: 1 image alt, 2 image href, 3 link text,
  // 4 link href, 5 `**`, 6 `__`, 7 `~~`, 8 `*`, 9 `_`, 10 code.
  // The image alternative must precede the link one so `!` is consumed with it.
  const token = new RegExp(
    imagePattern +
      '|' +
      /\[([^\]]+)\]\(([^\s)]+)(?:\s+"[^"]*")?\)|\*\*(?!\s)([^*]+?)(?<!\s)\*\*|(?<!\w)__(?!\s)([^_]+?)(?<!\s)__(?!\w)|~~([^~]+)~~|\*(?!\s)([^*\n]+?)(?<!\s)\*|(?<!\w)_(?!\s)([^_\n]+?)(?<!\s)_(?!\w)|`([^`]+)`|\n/
        .source,
    'g',
  );
  let offset = 0;
  for (const match of value.matchAll(token)) {
    const start = match.index!;
    if (start > offset)
      nodes.push({ type: 'text', value: value.slice(offset, start) });
    if (match[2] !== undefined)
      nodes.push({ type: 'image', href: match[2], alt: match[1]! });
    else if (match[3] !== undefined) {
      const href = safeMarkdownHref(match[4]!);
      if (href)
        nodes.push({ type: 'link', href, children: parseInline(match[3]) });
      else nodes.push({ type: 'text', value: match[0] });
    } else if (match[5] !== undefined || match[6] !== undefined)
      nodes.push({
        type: 'strong',
        children: parseInline(match[5] ?? match[6]!),
      });
    else if (match[7] !== undefined)
      nodes.push({ type: 'strike', children: parseInline(match[7]) });
    else if (match[8] !== undefined || match[9] !== undefined)
      nodes.push({
        type: 'emphasis',
        children: parseInline(match[8] ?? match[9]!),
      });
    else if (match[10] !== undefined)
      nodes.push({ type: 'code', value: match[10] });
    else nodes.push({ type: 'break' });
    offset = start + match[0].length;
  }
  if (offset < value.length)
    nodes.push({ type: 'text', value: value.slice(offset) });
  return nodes;
}

function safeMarkdownHref(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * Return the canonical URL only for an HTTPS ImgBB-hosted image, else null.
 * The `//` is required: `new URL` accepts `https:i.ibb.co/x`, but a browser
 * resolves that shorthand against the page's own origin.
 */
export function safeImageHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    // `host` includes any non-default port, so `:8443` is rejected.
    return /^https:\/\//i.test(url) &&
      parsed.protocol === 'https:' &&
      parsed.host === 'i.ibb.co'
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

/**
 * Every image the Markdown renders, in document order, with unvalidated hrefs.
 * Image syntax inside code is not an image, so it is not collected.
 */
export function collectImageUrls(
  markdown: string,
): { alt: string; href: string }[] {
  const images: { alt: string; href: string }[] = [];
  const visit = (nodes: MarkdownInline[]) => {
    for (const node of nodes) {
      if (node.type === 'image')
        images.push({ alt: node.alt, href: node.href });
      else if ('children' in node) visit(node.children);
    }
  };
  for (const block of parseMarkdown(markdown)) {
    if (block.type === 'list') block.items.forEach(visit);
    else if (block.type === 'table')
      [block.header, ...block.rows].forEach((row) => row.forEach(visit));
    else if ('children' in block) visit(block.children);
  }
  return images;
}
