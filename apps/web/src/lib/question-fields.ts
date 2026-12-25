export type QuestionFieldIssue = { message: string; target: string };

export class DraftFieldValidationError extends Error {
  constructor(readonly issues: QuestionFieldIssue[]) {
    super('Question details need attention.');
  }
}

/** The id of the control that fixes a validation problem. */
function fieldTarget(path: string) {
  const field = path.toLowerCase();
  if (field === 'round') return 'question-round';
  if (field.endsWith('subdomainslug')) return 'question-subdomain';
  if (field.endsWith('domainslug')) return 'question-domain';
  if (field.includes('correctoptionids')) return 'choice-correct-0';
  const option = field.match(/\.options\.(\d+)/);
  if (option) return `choice-${option[1]}`;
  if (field.includes('.options')) return 'choice-0';
  if (field.includes('.image')) return 'question-image-alt';
  if (field.endsWith('.prompt')) return 'question-prompt';
  if (field.endsWith('.difficulty')) return 'question-difficulty';
  if (field.endsWith('.durationseconds')) return 'question-duration';
  if (field.includes('.tags')) return 'question-tags';
  if (field.endsWith('.rubric')) return 'question-rubric';
  return 'question-title';
}

function describeQuestionField(path: string, message: string) {
  const field = path.toLowerCase();
  if (field === 'round') return 'Choose a question round.';
  if (field === 'domainslug' || field.endsWith('.domainslug'))
    return 'Choose a main domain.';
  if (field === 'subdomainslug' || field.endsWith('.subdomainslug'))
    return 'Choose a subdomain for Round 1.';
  if (field.endsWith('.title'))
    return message.toLowerCase().includes('too big') ||
      message.toLowerCase().includes('240')
      ? 'Keep the question title to 240 characters or fewer.'
      : 'Enter a question title.';
  if (field.endsWith('.prompt'))
    return message.toLowerCase().includes('too big') ||
      message.toLowerCase().includes('20000')
      ? 'Keep the question prompt to 20,000 characters or fewer.'
      : 'Write the question prompt.';
  if (field.endsWith('.difficulty')) return 'Choose Easy, Medium, or Hard.';
  if (field.endsWith('.durationseconds'))
    return 'Set a question duration between 1 second and 24 hours.';
  if (field.endsWith('.tags'))
    return 'Use no more than 20 tags. Each tag can be up to 50 characters.';
  if (field.includes('correctoptionids')) {
    if (message.toLowerCase().includes('exactly one'))
      return 'Choose exactly one correct answer for single-answer questions.';
    if (message.toLowerCase().includes('at least two'))
      return 'Choose at least two correct answers for multiple-answer questions.';
    return 'Select the correct answer choice or choices.';
  }
  if (field.includes('image') && field.includes('alttext'))
    return 'Add a short description for the image.';
  if (field.includes('.options'))
    return 'Fill in all four answer choices with text or an image.';
  if (field.endsWith('.answermode'))
    return 'Choose single or multiple answers.';
  if (field.endsWith('.rubric'))
    return 'Add the grading rubric for this question.';
  if (field.endsWith('.language')) return 'Enter a programming language.';
  if (field.endsWith('.constraints'))
    return 'Add the coding question constraints.';
  if (field.endsWith('.sampleinput')) return 'Add the sample input.';
  if (field.endsWith('.sampleoutput')) return 'Add the sample output.';
  return 'Check this question detail and try again.';
}

export function questionFieldIssues(error: unknown): QuestionFieldIssue[] {
  if (error instanceof DraftFieldValidationError) return error.issues;
  if (!error || typeof error !== 'object') return [];
  const record = error as {
    issues?: Array<{ path?: PropertyKey[]; message?: string }>;
    fields?: Array<{ path?: string; message?: string }>;
  };
  const problems =
    record.issues?.map((issue) => ({
      path: (issue.path ?? []).map(String).join('.'),
      message: issue.message ?? '',
    })) ??
    record.fields?.map((field) => ({
      path: field.path ?? '',
      message: field.message ?? '',
    })) ??
    [];
  const issues: QuestionFieldIssue[] = [];
  for (const { path, message } of problems) {
    const issue = {
      message: describeQuestionField(path, message),
      target: fieldTarget(path),
    };
    // One entry per field, and one for a problem shared by several fields.
    if (
      !issues.some(
        (known) =>
          known.message === issue.message || known.target === issue.target,
      )
    )
      issues.push(issue);
  }
  return issues;
}
