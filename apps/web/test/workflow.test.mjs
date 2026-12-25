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

const [status, workflow, policy, fields, unsentDraft, unsentList, navigation] =
  await Promise.all(
    [
      'status',
      'workflow',
      'policy',
      'question-fields',
      'unsent-draft',
      'unsent-list',
      'navigation',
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

console.log('Web workflow helpers passed.');
