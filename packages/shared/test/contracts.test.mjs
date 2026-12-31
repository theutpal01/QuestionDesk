import test from 'node:test';
import assert from 'node:assert/strict';
import {
  approvedBankCsv,
  approvedBankXlsx,
  candidateQuestionSchema,
  collectImageUrls,
  parseMarkdown,
  promptWithCode,
  questionContentSchema,
  questionDraftSchema,
  safeImageHref,
  uploadedImageSchema,
} from '../dist/index.js';
import { strFromU8, unzipSync } from 'fflate';

const image = {
  url: 'https://i.ibb.co/example/question.png',
  altText: 'A sample diagram',
  mediaType: 'image/png',
  byteSize: 1024,
};
const base = {
  title: 'Queue order',
  prompt: 'Which item is removed first?',
  difficulty: 'MEDIUM',
  durationSeconds: 45,
  tags: ['queue'],
};
const choices = ['First in', 'Last in', 'Random', 'All at once'].map(
  (text, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    text,
  }),
);

test('uploaded images accept only the configured public ImgBB location and formats', () => {
  assert.equal(uploadedImageSchema.safeParse(image).success, true);
  assert.equal(
    uploadedImageSchema.safeParse({
      ...image,
      url: 'https://example.com/a.png',
    }).success,
    false,
  );
  assert.equal(
    uploadedImageSchema.safeParse({ ...image, mediaType: 'image/svg+xml' })
      .success,
    false,
  );
  assert.equal(
    uploadedImageSchema.safeParse({ ...image, byteSize: 5 * 1024 * 1024 + 1 })
      .success,
    false,
  );
});

test('single-answer and multi-answer MCQs require four choices and valid answer keys', () => {
  const four = {
    ...base,
    type: 'mcq',
    answerMode: 'single',
    options: choices,
    correctOptionIds: [choices[0].id],
    explanation: 'FIFO order.',
  };
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r0',
      domainSlug: 'technical',
      content: four,
    }).success,
    true,
  );
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r0',
      domainSlug: 'technical',
      content: { ...four, options: choices.slice(0, 3) },
    }).success,
    false,
  );
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r0',
      domainSlug: 'technical',
      content: {
        ...four,
        correctOptionIds: ['00000000-0000-4000-8000-000000000099'],
      },
    }).success,
    false,
  );
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r0',
      domainSlug: 'technical',
      content: { ...four, answerMode: 'multiple' },
    }).success,
    false,
  );
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r0',
      domainSlug: 'technical',
      content: {
        ...four,
        answerMode: 'multiple',
        correctOptionIds: [choices[0].id, choices[1].id],
      },
    }).success,
    true,
  );
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r0',
      domainSlug: 'technical',
      content: {
        ...four,
        answerMode: 'multiple',
        correctOptionIds: [choices[0].id, choices[0].id],
      },
    }).success,
    false,
  );
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r0',
      domainSlug: 'technical',
      content: {
        ...four,
        options: choices.map((choice, index) =>
          index ? choice : { id: choice.id, text: '', image },
        ),
      },
    }).success,
    true,
  );
});

test('round and subdomain syntax constraints are enforced before server taxonomy validation', () => {
  const coding = {
    ...base,
    type: 'coding',
    language: 'Python',
    constraints: '',
    sampleInput: '',
    sampleOutput: '',
    referenceSolution: '',
    rubric: '',
  };
  assert.equal(
    questionDraftSchema.safeParse({ round: 'r0', content: coding }).success,
    false,
  );
  assert.equal(
    questionDraftSchema.safeParse({ round: 'r1', content: coding }).success,
    false,
  );
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r1',
      domainSlug: 'technical',
      subdomainSlug: 'python',
      content: coding,
    }).success,
    true,
  );
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r1',
      domainSlug: 'technical',
      subdomainSlug: 'workflow-topic',
      content: coding,
    }).success,
    true,
  );
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r1',
      domainSlug: 'technical',
      subdomainSlug: 'bad_slug',
      content: coding,
    }).success,
    false,
  );
  const mcq = {
    ...base,
    type: 'mcq',
    answerMode: 'single',
    options: choices,
    correctOptionIds: [choices[0].id],
    explanation: '',
  };
  assert.equal(
    questionDraftSchema.safeParse({
      round: 'r0',
      subdomainSlug: 'python',
      content: mcq,
    }).success,
    false,
  );
});

test('candidate projection discards answer keys and private evaluation fields', () => {
  const privateFields = {
    ...base,
    type: 'mcq',
    answerMode: 'single',
    options: choices,
    correctOptionIds: [choices[0].id],
    explanation: 'Private explanation',
    reviewerNotes: 'Private note',
    referenceSolution: 'secret',
  };
  const candidate = candidateQuestionSchema.parse({
    ...privateFields,
    durationSeconds: 45,
  });
  assert.equal('correctOptionId' in candidate, false);
  assert.equal('explanation' in candidate, false);
  assert.equal('reviewerNotes' in candidate, false);
  assert.equal('referenceSolution' in candidate, false);
});

test('candidate Markdown renders common structure while keeping raw HTML inert and unsafe links unlinked', () => {
  const blocks = parseMarkdown(
    '## Queue order\n\nUse **FIFO** and `pop()` from [the docs](https://example.test).\n\n```python\nprint("safe")\n```\n\n<script>alert(1)</script> [bad](javascript:alert(1))',
  );
  assert.deepEqual(
    blocks.map((block) => block.type),
    ['heading', 'paragraph', 'code', 'paragraph'],
  );
  assert.equal(blocks[0].level, 2);
  assert.ok(blocks[1].children.some((node) => node.type === 'strong'));
  assert.ok(
    blocks[1].children.some(
      (node) => node.type === 'code' && node.value === 'pop()',
    ),
  );
  assert.ok(
    blocks[1].children.some(
      (node) => node.type === 'link' && node.href === 'https://example.test/',
    ),
  );
  assert.equal(blocks[2].language, 'python');
  assert.equal(blocks[2].value, 'print("safe")');
  const finalText = blocks[3].children
    .filter((node) => node.type === 'text')
    .map((node) => node.value)
    .join('');
  assert.match(finalText, /<script>alert\(1\)<\/script>/);
  assert.match(finalText, /\[bad\]\(javascript:alert\(1\)\)/);
  assert.ok(!blocks[3].children.some((node) => node.type === 'link'));
});

test('Markdown emphasis obeys flanking rules so identifiers and stray asterisks stay literal', () => {
  const textOf = (nodes) =>
    nodes
      .map((node) =>
        node.type === 'text'
          ? node.value
          : node.children
            ? textOf(node.children)
            : node.type === 'code'
              ? node.value
              : '',
      )
      .join('');
  const hasType = (nodes, type) =>
    nodes.some(
      (node) =>
        node.type === type || (node.children && hasType(node.children, type)),
    );

  // Underscores inside a word are literal, not emphasis.
  const idBlocks = parseMarkdown('Set MAX_RETRY_COUNT and user_id here');
  assert.equal(hasType(idBlocks[0].children, 'emphasis'), false);
  assert.equal(
    textOf(idBlocks[0].children),
    'Set MAX_RETRY_COUNT and user_id here',
  );

  // A pair of stray asterisks around spaces does not become emphasis.
  const mathBlocks = parseMarkdown('Use 2 * 3 and 4 * 5 here');
  assert.equal(hasType(mathBlocks[0].children, 'emphasis'), false);
  assert.equal(textOf(mathBlocks[0].children), 'Use 2 * 3 and 4 * 5 here');

  // Genuine emphasis still works.
  const emBlocks = parseMarkdown(
    'This is _really_ and *very* and __bold__ text',
  );
  assert.equal(hasType(emBlocks[0].children, 'emphasis'), true);
  assert.equal(hasType(emBlocks[0].children, 'strong'), true);
  const really = emBlocks[0].children.find((node) => node.type === 'emphasis');
  assert.equal(textOf([really]), 'really');
});

test('inline images parse to image nodes with raw href preserved', () => {
  const [paragraph] = parseMarkdown(
    'see ![a diagram](https://i.ibb.co/x.png) here',
  );
  assert.deepEqual(paragraph.children, [
    { type: 'text', value: 'see ' },
    { type: 'image', href: 'https://i.ibb.co/x.png', alt: 'a diagram' },
    { type: 'text', value: ' here' },
  ]);

  // The parser does not validate hosts: a bad URL is still an image node.
  assert.deepEqual(
    parseMarkdown('![bad](https://evil.test/x.png)')[0].children,
    [{ type: 'image', href: 'https://evil.test/x.png', alt: 'bad' }],
  );
  assert.deepEqual(
    parseMarkdown('![alt](https://i.ibb.co/x.png "t")')[0].children,
    [{ type: 'image', href: 'https://i.ibb.co/x.png', alt: 'alt' }],
  );
  assert.deepEqual(parseMarkdown('![](https://i.ibb.co/x.png)')[0].children, [
    { type: 'image', href: 'https://i.ibb.co/x.png', alt: '' },
  ]);
  assert.deepEqual(parseMarkdown('cost is 5! really')[0].children, [
    { type: 'text', value: 'cost is 5! really' },
  ]);
});

test('safeImageHref enforces the ImgBB host rule', () => {
  assert.equal(
    safeImageHref('https://i.ibb.co/a/b.png'),
    'https://i.ibb.co/a/b.png',
  );
  for (const url of [
    'http://i.ibb.co/x',
    'https://ibb.co/x',
    'https://i.ibb.co.evil.test/x',
    'https://i.ibb.co:8443/x.png',
    'https:i.ibb.co/x.png',
    'javascript:alert(1)',
    'not a url',
  ])
    assert.equal(safeImageHref(url), null, url);
});

test('collectImageUrls extracts every image reference in order', () => {
  assert.deepEqual(
    collectImageUrls(
      'First ![one](https://i.ibb.co/1.png) and [a link](https://example.com)\n\n- ![two](https://evil.test/2.png "title")',
    ),
    [
      { alt: 'one', href: 'https://i.ibb.co/1.png' },
      { alt: 'two', href: 'https://evil.test/2.png' },
    ],
  );
  assert.deepEqual(collectImageUrls('no images! [here](https://x.test)'), []);
});

test('collectImageUrls ignores image syntax that renders as code', () => {
  const source = [
    'Real ![real](https://i.ibb.co/real.png) and `![x](https://evil.test/x.png)`',
    '',
    '```',
    '![x](https://evil.test/x.png)',
    '```',
  ].join('\n');
  assert.deepEqual(collectImageUrls(source), [
    { alt: 'real', href: 'https://i.ibb.co/real.png' },
  ]);

  // Images nested in headings, quotes, lists and formatting are all found.
  assert.deepEqual(
    collectImageUrls(
      '# ![h](https://a.test/h)\n> **![q](https://a.test/q)**\n\n- _![l](https://a.test/l)_',
    ).map((image) => image.alt),
    ['h', 'q', 'l'],
  );
});

test('approved-bank CSV and XLSX preserve Markdown and image links without exporting private fields or spreadsheet formulas', () => {
  const candidate = candidateQuestionSchema.parse({
    type: 'mcq',
    answerMode: 'single',
    title: '=HYPERLINK("https://attacker.test")',
    prompt: '## Exact Markdown\n- keep this formatting',
    durationSeconds: 45,
    image: { url: image.url, altText: image.altText },
    options: choices.map((choice, index) =>
      index === 0
        ? { ...choice, image: { url: image.url, altText: image.altText } }
        : choice,
    ),
    correctOptionIds: [choices[0].id],
    explanation: 'Private explanation',
    reviewerNotes: 'Private note',
  });
  const csv = approvedBankCsv([
    {
      id: '00000000-0000-4000-8000-000000000101',
      round: 'R0',
      category: 'TECHNICAL',
      subdomain: null,
      difficulty: 'MEDIUM',
      tags: ['queue'],
      approvedAt: '2026-10-09T00:00:00.000Z',
      candidate,
    },
  ]);
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /## Exact Markdown\n- keep this formatting/);
  assert.match(csv, /https:\/\/i\.ibb\.co\/example\/question\.png/);
  assert.doesNotMatch(csv, /correctOptionId|Private explanation|Private note/);

  const workbook = approvedBankXlsx([
    {
      id: '00000000-0000-4000-8000-000000000101',
      round: 'R0',
      category: 'TECHNICAL',
      subdomain: null,
      difficulty: 'MEDIUM',
      tags: ['queue'],
      approvedAt: '2026-10-09T00:00:00.000Z',
      candidate,
    },
  ]);
  assert.deepEqual(Array.from(workbook.subarray(0, 2)), [0x50, 0x4b]);
  const sheet = strFromU8(unzipSync(workbook)['xl/worksheets/sheet1.xml']);
  assert.match(sheet, /\=HYPERLINK/);
  assert.match(sheet, /## Exact Markdown\n- keep this formatting/);
  assert.doesNotMatch(
    sheet,
    /<f[ >]|correctOptionId|Private explanation|Private note/,
  );
});

const mcqWithPrompt = (prompt, options = choices) => ({
  ...base,
  prompt,
  type: 'mcq',
  answerMode: 'single',
  options,
  correctOptionIds: [choices[0].id],
  explanation: '',
});

test('a non-ImgBB inline image URL is rejected on save', () => {
  const result = questionContentSchema.safeParse(
    mcqWithPrompt('Look: ![x](https://evil.test/x.png)'),
  );
  assert.equal(result.success, false);
  assert.deepEqual(
    result.error.issues.map(({ path, message }) => ({ path, message })),
    [
      {
        path: ['prompt'],
        message: 'Image "x" must be inserted with the image button.',
      },
    ],
  );
});

test('ImgBB inline image URLs pass validation', () => {
  assert.equal(
    questionContentSchema.safeParse(
      mcqWithPrompt('Look: ![x](https://i.ibb.co/x.png)'),
    ).success,
    true,
  );
});

test('a non-ImgBB image in an option text is rejected', () => {
  const options = choices.map((choice, index) =>
    index === 2 ? { ...choice, text: '![y](https://evil.test/y.png)' } : choice,
  );
  const result = questionContentSchema.safeParse(
    mcqWithPrompt(base.prompt, options),
  );
  assert.equal(result.success, false);
  assert.deepEqual(
    result.error.issues.map(({ path, message }) => ({ path, message })),
    [
      {
        path: ['options', 2, 'text'],
        message: 'Image "y" must be inserted with the image button.',
      },
    ],
  );
});

test('non-MCQ drafts reject a non-ImgBB inline image in the prompt', () => {
  const prompt = 'Look: ![x](https://evil.test/x.png)';
  const drafts = [
    {
      ...base,
      prompt,
      type: 'coding',
      language: 'Python',
      constraints: '',
      sampleInput: '',
      sampleOutput: '',
      referenceSolution: '',
      rubric: '',
    },
    { ...base, prompt, type: 'written', rubric: '' },
  ];
  for (const draft of drafts) {
    const result = questionContentSchema.safeParse(draft);
    assert.equal(result.success, false, draft.type);
    assert.deepEqual(
      result.error.issues.map((issue) => issue.path),
      [['prompt']],
      draft.type,
    );
  }
});

test('image syntax quoted as code does not block saving', () => {
  const prompt = [
    'Explain `![x](https://evil.test/x.png)`:',
    '',
    '```',
    '![x](https://evil.test/x.png)',
    '```',
  ].join('\n');
  assert.equal(
    questionContentSchema.safeParse(mcqWithPrompt(prompt)).success,
    true,
  );
});

test('the code example is joined to the prompt as one intact code block', () => {
  const lastBlock = (markdown) => parseMarkdown(markdown).at(-1);
  assert.equal(
    promptWithCode('What prints?', {
      language: 'Python',
      code: '  x = 1\r\nprint(x)\n\n',
    }),
    'What prints?\n\n```python\n  x = 1\nprint(x)\n```',
  );
  for (const nothing of [undefined, null, { language: 'SQL', code: '  \n' }])
    assert.equal(promptWithCode('Prompt\n', nothing), 'Prompt\n');
  assert.match(promptWithCode('P', { language: 'C++', code: 'x' }), /```cpp\n/);
  // Code containing a fence needs a longer one around it.
  assert.equal(
    promptWithCode('P', { language: 'JavaScript', code: '```\nx\n```' }),
    'P\n\n````javascript\n```\nx\n```\n````',
  );
  // A code block the author left open must not swallow the example.
  assert.deepEqual(
    lastBlock(
      promptWithCode('P\n```\nopen', { language: 'SQL', code: 'SELECT 1' }),
    ),
    { type: 'code', language: 'sql', value: 'SELECT 1' },
  );
});

test('Markdown tables follow the GitHub rules', () => {
  const text = (nodes) => nodes.map((node) => node.value ?? '').join('');
  const blocks = parseMarkdown(
    [
      'Look at:',
      '| id | name | n |',
      '|:---|:--:|--:|',
      '| 1 | `a\\|b` | **x** |',
      '| 2 |',
      '| 3 | b | c | extra |',
      '',
      'After',
    ].join('\n'),
  );
  assert.deepEqual(
    blocks.map((block) => block.type),
    ['paragraph', 'table', 'paragraph'],
  );
  const table = blocks[1];
  assert.deepEqual(table.align, ['left', 'center', 'right']);
  assert.deepEqual(table.header.map(text), ['id', 'name', 'n']);
  assert.deepEqual(table.rows[0][1], [{ type: 'code', value: 'a|b' }]);
  assert.equal(table.rows[0][2][0].type, 'strong');
  assert.deepEqual(table.rows[1].map(text), ['2', '', '']);
  assert.deepEqual(table.rows[2].map(text), ['3', 'b', 'c']);

  // The outer pipes are optional, and an empty first or last cell is kept.
  const bare = parseMarkdown('a | b\n--- | ---\n1 | 2\n| | 4 |\n| 5 | |')[0];
  assert.deepEqual(
    bare.rows.map((row) => row.map(text)),
    [
      ['1', '2'],
      ['', '4'],
      ['5', ''],
    ],
  );
  // Another block ends the table.
  assert.deepEqual(
    parseMarkdown('| a |\n|---|\n| 1 |\n```sql\nx\n```').map((b) => b.type),
    ['table', 'code'],
  );
  // Pipes alone, or a mismatched divider, are not a table.
  for (const plain of ['a | b\nc | d', 'x || y', '| a | b |\n|---|\n| 1 |'])
    assert.deepEqual(
      parseMarkdown(plain).map((block) => block.type),
      ['paragraph'],
    );
  assert.equal(parseMarkdown('```\n| a |\n|---|\n```')[0].type, 'code');
  // Images in cells must still reach the image host check.
  assert.deepEqual(
    collectImageUrls(
      '| ![h](https://evil.test/h.png) |\n|---|\n| ![c](https://evil.test/c.png) |',
    ).map((image) => image.alt),
    ['h', 'c'],
  );
});
