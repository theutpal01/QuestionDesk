export type MarkdownInline =
  | { type: 'text' | 'code'; value: string }
  | { type: 'strong' | 'emphasis' | 'strike'; children: MarkdownInline[] }
  | { type: 'link'; href: string; children: MarkdownInline[] }
  | { type: 'break' };

export type MarkdownBlock =
  | {
      type: 'paragraph' | 'heading' | 'quote';
      level?: number;
      children: MarkdownInline[];
    }
  | { type: 'list'; ordered: boolean; items: MarkdownInline[][] }
  | { type: 'code'; language: string; value: string }
  | { type: 'rule' };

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
  // CommonMark. Capture-group order is unchanged: 1 link text, 2 href,
  // 3 `**`, 4 `__`, 5 `~~`, 6 `*`, 7 `_`, 8 code.
  const token =
    /\[([^\]]+)\]\(([^\s)]+)(?:\s+"[^"]*")?\)|\*\*(?!\s)([^*]+?)(?<!\s)\*\*|(?<!\w)__(?!\s)([^_]+?)(?<!\s)__(?!\w)|~~([^~]+)~~|\*(?!\s)([^*\n]+?)(?<!\s)\*|(?<!\w)_(?!\s)([^_\n]+?)(?<!\s)_(?!\w)|`([^`]+)`|\n/g;
  let offset = 0;
  for (const match of value.matchAll(token)) {
    const start = match.index!;
    if (start > offset)
      nodes.push({ type: 'text', value: value.slice(offset, start) });
    if (match[1] !== undefined) {
      const href = safeMarkdownHref(match[2]!);
      if (href)
        nodes.push({ type: 'link', href, children: parseInline(match[1]) });
      else nodes.push({ type: 'text', value: match[0] });
    } else if (match[3] !== undefined || match[4] !== undefined)
      nodes.push({
        type: 'strong',
        children: parseInline(match[3] ?? match[4]!),
      });
    else if (match[5] !== undefined)
      nodes.push({ type: 'strike', children: parseInline(match[5]) });
    else if (match[6] !== undefined || match[7] !== undefined)
      nodes.push({
        type: 'emphasis',
        children: parseInline(match[6] ?? match[7]!),
      });
    else if (match[8] !== undefined)
      nodes.push({ type: 'code', value: match[8] });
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
