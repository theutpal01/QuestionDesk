import type { Pool } from 'pg';
import { promptWithCode, type RecruitmentMcqExport } from '@gdg/shared';

export async function loadRecruitmentMcqExport(
  pool: Pick<Pool, 'query'>,
): Promise<RecruitmentMcqExport> {
  const [domains, subdomains, questions, options] = await Promise.all([
    pool.query<{ id: string; name: string; category: string }>(
      `SELECT id, name, category FROM domains WHERE enabled ORDER BY name`,
    ),
    pool.query<{
      id: string;
      name: string;
      domain_id: string;
      domain_name: string;
    }>(
      `SELECT sd.id, sd.name, sd.domain_id, d.name AS domain_name
       FROM subdomains sd JOIN domains d ON d.id = sd.domain_id
       WHERE sd.enabled AND d.enabled ORDER BY d.name, sd.name`,
    ),
    pool.query<{
      id: string;
      revision_id: string;
      round: string;
      domain_id: string;
      domain_name: string;
      subdomain_id: string | null;
      subdomain_name: string | null;
      title: string;
      prompt_markdown: string;
      duration_seconds: number;
      difficulty: string;
      candidate_payload: Record<string, unknown>;
      private_payload: Record<string, unknown>;
      image_url: string | null;
    }>(
      `SELECT q.id, r.id AS revision_id, rd.code::text AS round, d.id AS domain_id,
         d.name AS domain_name, sd.id AS subdomain_id, sd.name AS subdomain_name,
         r.title, r.prompt_markdown, r.duration_seconds, r.difficulty::text AS difficulty,
         r.candidate_payload, r.private_payload, image.public_url AS image_url
       FROM questions q JOIN rounds rd ON rd.id = q.round_id
       JOIN domains d ON d.id = q.domain_id LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
       JOIN question_revisions r ON r.id = q.published_revision_id
       LEFT JOIN attachments image ON image.revision_id = r.id AND image.location = 'QUESTION'
       WHERE q.status = 'APPROVED' AND q.deleted_at IS NULL
         AND q.published_revision_id = q.current_revision_id
         AND r.candidate_payload->>'type' = 'mcq'
       ORDER BY rd.code, d.name, sd.name NULLS FIRST, r.created_at, q.id`,
    ),
    pool.query<{
      id: string;
      question_id: string;
      ordinal: number;
      value: string;
      is_correct: boolean;
      image_url: string | null;
    }>(
      `SELECT o.id, r.question_id, o.ordinal, o.text_markdown AS value,
         o.is_correct, image.public_url AS image_url
       FROM question_options o JOIN question_revisions r ON r.id = o.revision_id
       JOIN questions q ON q.published_revision_id = r.id
       LEFT JOIN attachments image ON image.revision_id = r.id AND image.option_id = o.id AND image.location = 'OPTION'
       WHERE q.status = 'APPROVED' AND q.deleted_at IS NULL
         AND q.published_revision_id = q.current_revision_id
         AND r.candidate_payload->>'type' = 'mcq'
       ORDER BY r.question_id, o.ordinal`,
    ),
  ]);

  const tests = new Map<string, RecruitmentMcqExport['tests'][number]>();
  const exportedQuestions: RecruitmentMcqExport['questions'] = questions.rows.map((row) => {
    const testKey = `${row.round}:${row.domain_id}:${row.subdomain_id ?? 'general'}`;
    const test = tests.get(testKey) ?? {
      sourceKey: testKey,
      name: `${row.round} ${row.domain_name}${row.subdomain_name ? ` - ${row.subdomain_name}` : ''}`,
      round: row.round,
      domainId: row.domain_id,
      domainName: row.domain_name,
      subdomainId: row.subdomain_id ?? '',
      subdomainName: row.subdomain_name ?? '',
      questionCount: 0,
    };
    test.questionCount += 1;
    tests.set(testKey, test);
    const candidate = row.candidate_payload;
    const privatePayload = row.private_payload;
    const candidateImage = candidate.image as Record<string, unknown> | undefined;
    return {
      id: row.id,
      revisionId: row.revision_id,
      testKey,
      title: row.title,
      prompt: promptWithCode(row.prompt_markdown, candidate.codeBlock),
      durationSeconds: row.duration_seconds,
      difficulty: row.difficulty,
      answerMode: typeof privatePayload.answerMode === 'string' ? privatePayload.answerMode : 'single',
      explanation: typeof privatePayload.explanation === 'string' ? privatePayload.explanation : '',
      imageUrl: row.image_url ?? (typeof candidateImage?.url === 'string' ? candidateImage.url : ''),
    };
  });

  return {
    domains: domains.rows,
    subdomains: subdomains.rows.map((row) => ({
      id: row.id,
      name: row.name,
      domainId: row.domain_id,
      domainName: row.domain_name,
    })),
    tests: [...tests.values()],
    questions: exportedQuestions,
    options: options.rows.map((row) => ({
      questionId: row.question_id,
      optionId: row.id,
      ordinal: row.ordinal,
      value: row.value,
      isCorrect: row.is_correct,
      imageUrl: row.image_url ?? '',
    })),
  };
}
