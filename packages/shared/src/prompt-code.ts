const fenceTags: Record<string, string> = { 'c++': 'cpp', 'c#': 'csharp' };

/**
 * Joins the separate code example onto the prompt as a fenced Markdown block,
 * for receivers that only have one prompt field. The code itself is unchanged
 * apart from line endings and trailing blank lines.
 */
export function promptWithCode(prompt: string, codeBlock: unknown): string {
  if (typeof codeBlock !== 'object' || codeBlock === null) return prompt;
  const { code, language } = codeBlock as {
    code?: unknown;
    language?: unknown;
  };
  if (typeof code !== 'string' || !code.trim()) return prompt;
  const body = code.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  // The fence must be longer than any backtick run inside the code.
  const longestRun = Math.max(
    0,
    ...(body.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  const name =
    typeof language === 'string' ? language.trim().toLowerCase() : '';
  const tag = fenceTags[name] ?? name.replace(/[^\w.+-]+/g, '-');
  const openFence = unclosedFence(prompt);
  return `${prompt.trimEnd()}${openFence ? `\n${openFence}` : ''}\n\n${fence}${tag}\n${body}\n${fence}`;
}

/** The fence needed to close a code block the author left open, if any. */
function unclosedFence(markdown: string): string | null {
  let open: string | null = null;
  for (const line of markdown.split(/\r\n?|\n/)) {
    const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!match) continue;
    const [, marker, rest] = match as unknown as [string, string, string];
    if (open === null) {
      // Backticks after a backtick fence make it inline code, not a block.
      if (marker[0] === '~' || !rest.includes('`')) open = marker;
    } else if (
      marker[0] === open[0] &&
      marker.length >= open.length &&
      !rest.trim()
    )
      open = null;
  }
  return open;
}
