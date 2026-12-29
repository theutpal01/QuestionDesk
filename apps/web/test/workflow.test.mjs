import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

async function load(name) {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(new URL(`../src/lib/${name}.ts`, import.meta.url)),
        formats: ['es'],
      },
    },
  });
  const code = [result].flat()[0].output[0].code;
  return import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  );
}

const [
  status,
  workflow,
  policy,
  fields,
  unsentDraft,
  unsentList,
  navigation,
  overview,
  table,
  zoned,
  people,
  history,
  each,
  bank,
  insertImage,
] = await Promise.all(
  [
    'status',
    'workflow',
    'policy',
    'question-fields',
    'unsent-draft',
    'unsent-list',
    'navigation',
    'admin-overview',
    'table-view',
    'zoned-time',
    'people-filter',
    'history',
    'run-each',
    'bank-filter',
    'insert-image',
  ].map(load),
);

// Status wording and tone
assert.equal(status.statusLabel('PENDING_LEAD'), 'Waiting for lead');
assert.equal(status.statusLabel('SOMETHING_NEW'), 'Something new');
assert.equal(status.statusLabel(undefined), 'Draft');
assert.equal(status.statusTone('CHANGES_REQUESTED_ADMIN'), 'attention');
assert.equal(status.statusTone('REJECTED_LEAD'), 'danger');
assert.equal(status.statusTone('APPROVED'), 'success');

// Queue order after a decision
const { nextInQueue } = workflow;
assert.equal(nextInQueue(['a', 'b', 'c'], ['a', 'c'], 'b'), 'c');
assert.equal(nextInQueue(['a', 'b'], ['a'], 'b'), 'a');
assert.equal(nextInQueue(['a'], [], 'a'), null);
// A decided question can stay in the queue for its next stage.
assert.equal(nextInQueue(['a', 'b'], ['a', 'b'], 'a'), 'b');
assert.equal(nextInQueue(['a'], ['a'], 'a'), 'a');
assert.equal(nextInQueue(['a', 'b'], ['x'], 'a'), 'x');

// Revision changes
const candidate = {
  type: 'mcq',
  title: 'T',
  prompt: 'P',
  durationSeconds: 60,
  answerMode: 'single',
  options: [{ id: '1', text: 'one' }],
};
const details = { correctOptionIds: ['1'], explanation: 'E' };
const revision = { candidate, private: details };
assert.deepEqual(workflow.changedParts(revision, revision), []);
assert.deepEqual(
  workflow.changedParts(revision, {
    candidate: { ...candidate, prompt: 'New', durationSeconds: 90 },
    private: { ...details, correctOptionIds: ['2'] },
  }),
  ['prompt', 'time limit', 'correct answer'],
);

// Placement links
assert.equal(
  workflow.newQuestionHref({ round: 'R1', domain: 'tech', subdomain: 'web' }),
  '/questions/new?round=r1&domain=tech&subdomain=web',
);
assert.equal(
  workflow.newQuestionHref({ round: 'R0', domain: 'tech', subdomain: 'web' }),
  '/questions/new?round=r0&domain=tech',
);
assert.deepEqual(
  workflow.readPlacement('?round=r1&domain=tech&subdomain=web'),
  { round: 'r1', domain: 'tech', subdomain: 'web' },
);
assert.deepEqual(workflow.readPlacement('?round=r9&domain=<b>'), {});

// Policy windows
const base = {
  round: 'R0',
  round_enabled: true,
  round_open_at: null,
  round_close_at: null,
  round_timezone: 'UTC',
  opens_at: null,
  deadline: null,
  timezone: 'UTC',
  late_submission_rule: 'WARN',
  revision_after_deadline_rule: 'ALLOW',
};
const now = Date.parse('2026-01-10T00:00:00Z');
assert.equal(policy.policyWindow(base, now).label, 'Open');
assert.equal(
  policy.policyWindow({ ...base, round_enabled: false }, now).label,
  'Closed',
);
assert.equal(
  policy.policyWindow({ ...base, opens_at: '2026-01-11T00:00:00Z' }, now).label,
  'Not open yet',
);
assert.equal(
  policy.policyWindow({ ...base, deadline: '2026-01-09T00:00:00Z' }, now).label,
  'Open late',
);
assert.equal(
  policy.policyWindow({ ...base, round_close_at: '2026-01-09T00:00:00Z' }, now)
    .label,
  'Closed',
);
assert.equal(policy.timeLeft('2026-01-12T01:00:00Z', now), '2 days left');
assert.equal(policy.timeLeft('2026-01-10T01:30:00Z', now), '1 hour left');
assert.equal(policy.timeLeft('2026-01-09T00:00:00Z', now), null);

// Missing details point at the field that fixes them
const issues = fields.questionFieldIssues({
  issues: [
    { path: ['content', 'title'], message: 'Too small' },
    { path: ['content', 'options', 0], message: 'Needs text' },
    { path: ['content', 'options', 1], message: 'Needs text' },
    { path: ['content', 'correctOptionIds'], message: 'exactly one' },
    { path: ['content', 'correctOptionIds'], message: 'Too small' },
    { path: ['subdomainSlug'], message: 'Required' },
  ],
});
assert.deepEqual(
  issues.map((issue) => issue.target),
  ['question-title', 'choice-0', 'choice-correct-0', 'question-subdomain'],
);
assert.equal(issues[0].message, 'Enter a question title.');

// Unfinished questions kept on the device
const unsent = { ...unsentDraft, ...unsentList };
class MemoryStorage {
  items = new Map();
  get length() {
    return this.items.size;
  }
  key = (index) => [...this.items.keys()][index] ?? null;
  getItem = (key) => this.items.get(key) ?? null;
  setItem = (key, value) => void this.items.set(key, value);
  removeItem = (key) => void this.items.delete(key);
}
const storage = new MemoryStorage();
const emptyFields = {
  round: 'r0',
  domainSlug: 'tech',
  subdomain: '',
  type: 'mcq',
  title: '',
  prompt: '',
  options: [0, 1, 2, 3].map((n) => ({
    id: `1111111${n}-1111-4111-8111-111111111111`,
    text: '',
  })),
  correctOptions: [],
  answerMode: 'single',
  explanation: '',
  source: '',
  tags: '',
  duration: 45,
  language: 'Python',
  codeLanguage: 'Python',
  codeBlock: '',
  sampleInput: '',
  sampleOutput: '',
  constraints: '',
  referenceSolution: '',
  rubric: '',
  difficulty: 'Medium',
};
assert.equal(unsent.hasContent(emptyFields), false);
const kept = {
  savedAt: now,
  version: 1,
  fields: { ...emptyFields, title: 'Half done' },
};
assert.equal(unsent.hasContent(kept.fields), true);
assert.equal(unsent.keepUnsent(storage, 'u1', undefined, kept), true);
assert.deepEqual(unsent.readUnsent(storage, 'u1', undefined, now), kept);
assert.equal(unsent.readUnsent(storage, 'u2', undefined, now), null);
assert.equal(unsent.unsentTitle(storage, 'u1', now), 'Half done');
assert.equal(unsent.unsentTitle(storage, 'u2', now), null);
assert.equal(unsent.unsentTitle(storage, 'u1', now + 31 * 86_400_000), null);
// Kept for 30 days, then removed.
assert.equal(
  unsent.readUnsent(storage, 'u1', undefined, now + 31 * 86_400_000),
  null,
);
assert.equal(storage.length, 0);
// Unreadable copies never reach the form.
storage.setItem('gdg-unsent:u1:new', '{"fields":{}}');
assert.equal(unsent.readUnsent(storage, 'u1', undefined, now), null);
unsent.keepUnsent(storage, 'u1', undefined, { ...kept, savedAt: Date.now() });
unsent.moveUnsent(storage, 'u1', undefined, 'q1', 2);
assert.equal(unsent.readUnsent(storage, 'u1'), null);
assert.equal(unsent.readUnsent(storage, 'u1', 'q1').version, 2);
unsent.keepUnsent(storage, 'u2', undefined, { ...kept, savedAt: Date.now() });
unsent.clearUnsent(storage, 'u1');
assert.equal(unsent.countUnsent(storage, 'u1'), 0);
assert.equal(unsent.countUnsent(storage, 'u2'), 1);
const blocked = {
  setItem() {
    throw new Error('blocked');
  },
};
assert.equal(unsent.keepUnsent(blocked, 'u1', undefined, kept), false);

// In-app links, leaving everything else to the browser
const click = {
  button: 0,
  modified: false,
  defaultPrevented: false,
  target: '',
  download: false,
  href: '/bank?status=DRAFT',
  current: 'https://desk.test/dashboard',
};
const opens = (change) => navigation.inAppTarget({ ...click, ...change });
assert.equal(opens({}), '/bank?status=DRAFT');
assert.equal(opens({ modified: true }), null);
assert.equal(opens({ button: 1 }), null);
assert.equal(opens({ target: '_blank' }), null);
assert.equal(opens({ href: '/api/v1/auth/google/start' }), null);
assert.equal(opens({ href: 'https://example.com/' }), null);
assert.equal(opens({ href: '#main-content' }), null);

// Where a round stands, from its switch and its dates
const roundNow = new Date('2026-12-25T12:00:00Z');
const round = (change) =>
  overview.roundState(
    { enabled: true, open_at: null, close_at: null, ...change },
    roundNow,
  );
assert.equal(round({}).state, 'open');
assert.equal(round({ enabled: false }).state, 'off');
assert.equal(round({ open_at: '2026-12-26T00:00:00Z' }).state, 'upcoming');
assert.equal(round({ close_at: '2026-12-25T11:59:00Z' }).state, 'closed');
assert.equal(round({ close_at: '2026-12-25T12:00:00Z' }).state, 'closed');
assert.deepEqual(round({ close_at: '2026-12-26T00:00:00Z' }), {
  state: 'open',
  date: '2026-12-26T00:00:00Z',
});

// Questions by domain, largest first, with counts that may arrive as text
assert.deepEqual(
  overview.domainTotals([
    { round: 'R0', domain: 'Design', count: 2 },
    { round: 'R0', domain: 'Web', count: '3' },
    { round: 'R1', domain: 'Web', count: 4 },
  ]),
  [
    { domain: 'Web', total: 7, byRound: { R0: 3, R1: 4 } },
    { domain: 'Design', total: 2, byRound: { R0: 2 } },
  ],
);
assert.deepEqual(overview.domainTotals([]), []);

// Searching, sorting and paging a table
const rows = [
  { name: 'Item 10', at: 3 },
  { name: 'item 2', at: 1 },
  { name: 'Other', at: null },
];
const view = (change) =>
  table.tableView({
    rows,
    query: '',
    text: (row) => row.name,
    sort: null,
    page: 0,
    pageSize: 25,
    ...change,
  });
const names = (change) => view(change).rows.map((row) => row.name);
assert.deepEqual(names({ query: '  ITEM ' }), ['Item 10', 'item 2']);
const byName = (row) => row.name;
const byAt = (row) => row.at;
assert.deepEqual(names({ sort: { value: byName, descending: false } }), [
  'item 2',
  'Item 10',
  'Other',
]);
// Rows with nothing to sort by stay last in both directions
assert.deepEqual(names({ sort: { value: byAt, descending: false } }), [
  'item 2',
  'Item 10',
  'Other',
]);
assert.deepEqual(names({ sort: { value: byAt, descending: true } }), [
  'Item 10',
  'item 2',
  'Other',
]);
assert.equal(rows[0].name, 'Item 10');
// A page past the end falls back to the last one
assert.deepEqual(names({ page: 9, pageSize: 2 }), ['Other']);
assert.equal(view({ page: 9, pageSize: 2 }).page, 1);
assert.equal(view({ query: 'nothing' }).pageCount, 1);
// Every match, not only the page in view
assert.equal(view({ pageSize: 1 }).matches.length, 3);

// Dates typed in a round's own time zone, whatever the browser's is
assert.equal(
  zoned.zonedToIso('2026-12-25T09:30', 'Asia/Kolkata'),
  '2026-12-25T04:00:00.000Z',
);
assert.equal(
  zoned.isoToZoned('2026-12-25T04:00:00.000Z', 'Asia/Kolkata'),
  '2026-12-25T09:30',
);
assert.equal(zoned.zonedToIso('', 'Asia/Kolkata'), null);
assert.equal(zoned.isoToZoned(null, 'Asia/Kolkata'), '');
assert.equal(zoned.isoToZoned('2026-12-25T04:00:00Z', 'Not/AZone'), '');
assert.throws(
  () => zoned.zonedToIso('2026-03-08T02:30', 'America/New_York'),
  /does not exist/,
);
assert.ok(zoned.timeZones('Asia/Kolkata').includes('Asia/Kolkata'));
assert.ok(zoned.timeZones('Odd/Saved').includes('Odd/Saved'));

// People filters combine
const subdomainDomain = new Map([['s1', 'd1']]);
const person = (change) => ({
  enabled: true,
  cohort_key: null,
  roles: [{ role: 'MEMBER', scope: 'NONE' }],
  ...change,
});
const lead = person({
  cohort_key: 'none',
  roles: [{ role: 'DOMAIN_LEAD', scope: 'R1_SUBDOMAIN', subdomainId: 's1' }],
});
const matches = (who, change) =>
  people.matchesPerson(
    who,
    { ...people.NO_PEOPLE_FILTERS, ...change },
    subdomainDomain,
  );
assert.equal(matches(lead, {}), true);
assert.equal(matches(lead, { role: 'lead', domain: 'd1' }), true);
assert.equal(matches(lead, { role: 'lead', domain: 'd2' }), false);
assert.equal(matches(lead, { role: 'lead', account: 'disabled' }), false);
assert.equal(matches(person({}), { role: 'none' }), true);
assert.equal(matches(person({}), { role: 'member' }), false);
assert.equal(matches(lead, { role: 'none' }), false);
// A cohort that happens to be called "none" is not the same as having none
assert.equal(matches(lead, { cohort: people.NO_COHORT }), false);
assert.equal(matches(person({}), { cohort: people.NO_COHORT }), true);
assert.equal(matches(lead, { cohort: people.cohortValue('none') }), true);

// History by local day, keeping the order it came in
const localDay = (day, hour) => new Date(2026, 11, day, hour).toISOString();
assert.deepEqual(
  history
    .groupByDay(
      [
        { id: 1, created_at: localDay(25, 9) },
        { id: 2, created_at: localDay(25, 0) },
        { id: 3, created_at: localDay(24, 23) },
        { id: 4, created_at: localDay(20, 5) },
      ],
      new Date(2026, 11, 25, 10),
    )
    .map((day) => [
      ['Today', 'Yesterday'].includes(day.label) ? day.label : 'date',
      day.items.map((item) => item.id),
    ]),
  [
    ['Today', [1, 2]],
    ['Yesterday', [3]],
    ['date', [4]],
  ],
);

// One failure does not stop the rest, and says who it was
const tried = [];
assert.deepEqual(
  await each.runEach(['a', 'b', 'c'], async (item) => {
    tried.push(item);
    if (item === 'b') throw new Error('No');
  }),
  { done: 2, failed: [{ item: 'b', message: 'No' }] },
);
assert.deepEqual(tried, ['a', 'b', 'c']);

// Question list filters
{
  const { matchesQuestion, NO_LIST_FILTERS } = bank;
  const item = {
    title: 'Closures',
    round: 'R0',
    type: 'MCQ',
    domain_id: 'd1',
    domain_name: 'Web',
    subdomain: null,
    status: 'CHANGES_REQUESTED_LEAD',
  };
  const fits = (filters) =>
    matchesQuestion(item, { ...NO_LIST_FILTERS, ...filters });
  assert.ok(fits({}));
  assert.ok(fits({ search: ' closure ', domain: 'd1', round: 'R0' }));
  assert.ok(fits({ status: 'CHANGES_REQUESTED' }));
  assert.ok(!fits({ search: 'closures', round: 'R1' }));
  assert.ok(!fits({ domain: 'd2' }));
  // A question with no status is not swept into a status filter.
  assert.ok(
    !matchesQuestion(
      { ...item, status: undefined },
      { ...NO_LIST_FILTERS, status: 'DRAFT' },
    ),
  );
}

// Inline image insertion at the caret
assert.deepEqual(insertImage.insertAtCursor('ab', 1, 1, 'X'), {
  value: 'aXb',
  caret: 2,
});
assert.deepEqual(insertImage.insertAtCursor('abc', 0, 2, 'Z'), {
  value: 'Zc',
  caret: 1,
});
assert.equal(
  insertImage.imageMarkdown('a ] b\nc', 'https://i.ibb.co/x.png'),
  '![a  b c](https://i.ibb.co/x.png)',
);
assert.equal(
  insertImage.imageMarkdown('x', 'https://i.ibb.co/a/(1).png'),
  '![x](https://i.ibb.co/a/%281%29.png)',
);

console.log('Web workflow helpers passed.');
