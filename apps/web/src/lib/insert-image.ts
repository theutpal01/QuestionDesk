/**
 * Builds a Markdown image reference. `]` is removed from alt text and line
 * breaks become spaces so the reference cannot break out of its brackets.
 * Spaces and parentheses in the URL are percent-encoded so a literal `)`
 * cannot truncate the reference.
 */
export function imageMarkdown(alt: string, url: string): string {
  const cleanAlt = alt.replace(/\]/g, '').replace(/[\r\n]/g, ' ');
  const encodedUrl = url
    .replace(/ /g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
  return `![${cleanAlt}](${encodedUrl})`;
}

/** Replaces the [selectionStart, selectionEnd) range with `insert`. */
export function insertAtCursor(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  insert: string,
): { value: string; caret: number } {
  return {
    value:
      value.slice(0, selectionStart) + insert + value.slice(selectionEnd),
    caret: selectionStart + insert.length,
  };
}
