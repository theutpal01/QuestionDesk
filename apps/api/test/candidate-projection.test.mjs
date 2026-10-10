import test from 'node:test';
import assert from 'node:assert/strict';
import { toCandidateQuestion } from '../dist/questions.js';

test('candidate projection preserves answer mode, code blocks, image placement, and excludes private MCQ data', () => {
  const candidate = toCandidateQuestion({
    type: 'mcq',
    title: 'Trace this function',
    prompt: 'What does this return?',
    difficulty: 'MEDIUM',
    durationSeconds: 90,
    tags: ['python'],
    image: {
      url: 'https://i.ibb.co/example/question.png',
      altText: 'Question diagram',
      mediaType: 'image/png',
      byteSize: 32,
    },
    imagePlacement: 'before',
    codeBlock: {
      language: 'Python',
      code: 'def total(values):\n    return sum(values)',
    },
    answerMode: 'multiple',
    options: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        text: '3',
        image: {
          url: 'https://i.ibb.co/example/choice.png',
          altText: 'Choice diagram',
          mediaType: 'image/png',
          byteSize: 32,
        },
        imagePlacement: 'before',
      },
      { id: '22222222-2222-4222-8222-222222222222', text: '4' },
      { id: '33333333-3333-4333-8333-333333333333', text: '5' },
      { id: '44444444-4444-4444-8444-444444444444', text: '6' },
    ],
    correctOptionIds: [
      '33333333-3333-4333-8333-333333333333',
      '44444444-4444-4444-8444-444444444444',
    ],
    explanation: 'Private answer explanation',
    source: 'Private source attribution',
  });

  assert.deepEqual(candidate.codeBlock, {
    language: 'Python',
    code: 'def total(values):\n    return sum(values)',
  });
  assert.equal(candidate.imagePlacement, 'before');
  assert.equal(
    candidate.type === 'mcq' ? candidate.options[0]?.imagePlacement : undefined,
    'before',
  );
  assert.equal(candidate.answerMode, 'multiple');
  assert.equal('correctOptionIds' in candidate, false);
  assert.equal('explanation' in candidate, false);
  assert.equal('source' in candidate, false);
});
