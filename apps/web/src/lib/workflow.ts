import type { CandidateQuestion } from '@gdg/shared';

/** The question to open after `decided`, keeping the reviewer's place in line. */
export function nextInQueue(
  before: string[],
  after: string[],
  decided: string,
): string | null {
  const remaining = new Set(after);
  const position = before.indexOf(decided);
  return (
    before.slice(position + 1).find((id) => remaining.has(id)) ??
    after.find((id) => id !== decided) ??
    after[0] ??
    null
  );
}

type RevisionContent = {
  candidate: CandidateQuestion;
  private: Record<string, unknown>;
};

const CANDIDATE_PARTS: Record<string, string> = {
  title: 'title',
  prompt: 'prompt',
  image: 'image',
  codeBlock: 'code example',
  options: 'answer choices',
  answerMode: 'answer mode',
  language: 'answer language',
  constraints: 'constraints',
  sampleInput: 'example input',
  sampleOutput: 'example output',
  durationSeconds: 'time limit',
};
const PRIVATE_PARTS: Record<string, string> = {
  correctOptionIds: 'correct answer',
  explanation: 'explanation',
  rubric: 'rubric',
  referenceSolution: 'reference solution',
  source: 'source',
};

export function changedParts(
  previous: RevisionContent,
  current: RevisionContent,
): string[] {
  const differing = (
    left: Record<string, unknown>,
    right: Record<string, unknown>,
    parts: Record<string, string>,
  ) =>
    Object.entries(parts)
      .filter(
        ([key]) => JSON.stringify(left[key]) !== JSON.stringify(right[key]),
      )
      .map(([, label]) => label);
  return [
    ...differing(previous.candidate, current.candidate, CANDIDATE_PARTS),
    ...differing(previous.private, current.private, PRIVATE_PARTS),
  ];
}

export type Placement = {
  round?: 'r0' | 'r1';
  domain?: string;
  subdomain?: string;
};

export function newQuestionHref(placement: {
  round: string;
  domain?: string | null;
  subdomain?: string | null;
}) {
  const round = placement.round.toLowerCase();
  const params = new URLSearchParams({ round });
  if (placement.domain) params.set('domain', placement.domain);
  if (round === 'r1' && placement.subdomain)
    params.set('subdomain', placement.subdomain);
  return `/questions/new?${params}`;
}

export function readPlacement(search: string): Placement {
  const params = new URLSearchParams(search);
  const round = params.get('round');
  const slug = (key: string) => {
    const value = params.get(key);
    return value && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
      ? value
      : undefined;
  };
  const domain = slug('domain');
  const subdomain = slug('subdomain');
  return {
    ...(round === 'r0' || round === 'r1' ? { round } : {}),
    ...(domain ? { domain } : {}),
    ...(subdomain ? { subdomain } : {}),
  };
}
