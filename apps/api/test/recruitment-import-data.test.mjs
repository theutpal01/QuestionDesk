import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRecruitmentImportSelection } from '../dist/recruitment-import-data.js';

test('Recruitment queue selection excludes a question whose revision changed after preview', async () => {
  const question = {
    id: '11111111-1111-4111-8111-111111111111',
    revision_id: '22222222-2222-4222-8222-222222222222',
    round: 'R0', type: 'MCQ', domain_id: '33333333-3333-4333-8333-333333333333',
    domain_slug: 'computer-science', domain_name: 'Computer Science',
    subdomain_id: null, subdomain_slug: null, subdomain_name: null,
    title: 'Question', prompt_markdown: 'Prompt', code_block: null, tags: [], duration_seconds: 60,
    difficulty: 'EASY', difficulty_marks: { EASY: 1, MEDIUM: 2, HARD: 3 },
    private_payload: {}, question_image_url: null, question_image_alt: null,
    question_image_type: null,
  };
  let queryIndex = 0;
  const pool = {
    async query() {
      queryIndex += 1;
      if (queryIndex === 1) return { rows: [question] };
      return { rows: [] };
    },
  };

  const selection = await loadRecruitmentImportSelection(pool, {
    rounds: ['R0'],
    questionIds: [question.id],
    expectedRevisions: [{ questionId: question.id, revisionId: '44444444-4444-4444-8444-444444444444' }],
    limit: 100,
  });

  assert.deepEqual(selection.items, []);
  assert.deepEqual(selection.identities, []);
  assert.deepEqual(selection.excluded, [{
    question_id: question.id,
    revision_id: question.revision_id,
    reason: 'REVISION_CHANGED',
  }]);
});
