import type { ReactNode } from 'react';

const keywords = new Set(
  'as async await break case catch class const continue def del elif else enum export extends false finally for from function if import in interface let match new null of package private protected public raise return static super switch this throw true try type typeof undefined var void while with yield and or not is lambda pass print None self True False String Integer Boolean int float double decimal boolean bool byte long short number any unknown object str list dict set map SELECT FROM WHERE JOIN LEFT RIGHT INNER ON AS INSERT INTO UPDATE DELETE CREATE TABLE INDEX VALUES SET AND OR NOT NULL TRUE FALSE GROUP BY ORDER LIMIT OFFSET PRIMARY KEY FOREIGN REFERENCES DISTINCT COUNT SUM AVG'.split(
    /\s+/,
  ),
);
function tokenPattern(language: string): RegExp {
  const hashComments = [
    'python',
    'py',
    'bash',
    'sh',
    'shell',
    'yaml',
    'yml',
  ].includes(language)
    ? '|#[^\\n]*'
    : '';
  const sqlComments = ['sql', 'postgresql', 'postgres'].includes(language)
    ? '|--[^\\n]*'
    : '';
  return new RegExp(
    `(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/${hashComments}${sqlComments}|#[0-9a-fA-F]{3,8}\\b|"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\\x60(?:\\\\.|[^\\x60\\\\])*\\x60|<\\/?[A-Za-z][^>]*>|\\b\\d+(?:\\.\\d+)?\\b|\\b[A-Za-z_$][\\w$]*\\b|=>|===?|!==?|<=|>=|[+*%=&|!?:./<>-])`,
    'g',
  );
}

export function CodeHighlight({
  code,
  language,
}: {
  code: string;
  language?: string;
}): ReactNode {
  const tokens: ReactNode[] = [];
  let offset = 0;
  const normalizedLanguage = language?.toLowerCase() ?? '';
  for (const match of code.matchAll(tokenPattern(normalizedLanguage))) {
    const start = match.index!;
    if (start > offset) tokens.push(code.slice(offset, start));
    const value = match[0];
    let kind = '';
    if (
      /^(\/\/|\/\*|--)/.test(value) ||
      (/^#/.test(value) &&
        !/^#[0-9a-fA-F]{3,8}$/.test(value) &&
        ['python', 'py', 'bash', 'sh', 'shell', 'yaml', 'yml'].includes(
          normalizedLanguage,
        ))
    )
      kind = 'comment';
    else if (/^["'`]/.test(value))
      kind =
        normalizedLanguage === 'json' &&
        /^\s*:/.test(code.slice(start + value.length))
          ? 'property'
          : 'string';
    else if (/^(\d|#[0-9a-fA-F]{3,8}$)/.test(value)) kind = 'number';
    else if (/^<\/?[A-Za-z]/.test(value)) kind = 'tag';
    else if (/^[A-Za-z_$]/.test(value) && keywords.has(value)) kind = 'keyword';
    else if (
      normalizedLanguage === 'css' &&
      /^[A-Za-z-]+$/.test(value) &&
      /^\s*:/.test(code.slice(start + value.length))
    )
      kind = 'property';
    else if (
      /^[A-Za-z_$]/.test(value) &&
      /^\s*\(/.test(code.slice(start + value.length))
    )
      kind = 'function';
    else if (/^(=>|===?|!==?|<=|>=|[+*%=&|!?:./<>-])$/.test(value))
      kind = 'operator';
    tokens.push(
      kind ? (
        <span className={`syntax-${kind}`} key={start}>
          {value}
        </span>
      ) : (
        value
      ),
    );
    offset = start + value.length;
  }
  if (offset < code.length) tokens.push(code.slice(offset));
  return (
    <code
      className="syntax-code"
      data-language={normalizedLanguage || undefined}
    >
      {tokens}
    </code>
  );
}
