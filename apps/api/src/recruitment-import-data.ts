import type { Pool } from 'pg';
import {
  promptWithCode,
  recruitmentImportBatchSchema,
  recruitmentImportItemSchema,
  type RecruitmentImportItemV1,
} from '@gdg/shared';

type Selection = {
  rounds: Array<'R0' | 'R1'>;
  questionIds: string[];
  expectedRevisions?: Array<{ questionId: string; revisionId: string }>;
  limit: number;
};

type SourceQuestion = {
  id: string;
  revision_id: string;
  round: 'R0' | 'R1';
  type: 'MCQ' | 'WRITTEN';
  domain_id: string;
  domain_slug: string;
  domain_name: string;
  subdomain_id: string | null;
  subdomain_slug: string | null;
  subdomain_name: string | null;
  title: string;
  prompt_markdown: string;
  code_block: unknown;
  tags: string[];
  duration_seconds: number;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  difficulty_marks: Record<'EASY' | 'MEDIUM' | 'HARD', number> | null;
  private_payload: Record<string, unknown>;
  question_image_url: string | null;
  question_image_alt: string | null;
  question_image_type: 'image/png' | 'image/jpeg' | 'image/webp' | null;
};

type Mapping = { object_type: 'DOMAIN' | 'SUBDOMAIN'; questiondesk_id: string; recruitment_id: string };
type OptionRow = {
  revision_id: string;
  id: string;
  ordinal: number;
  text_markdown: string;
  is_correct: boolean;
  image_url: string | null;
  image_alt: string | null;
  image_type: 'image/png' | 'image/jpeg' | 'image/webp' | null;
};

export type RecruitmentSelection = {
  items: RecruitmentImportItemV1[];
  identities: Array<{ questionId: string; revisionId: string; itemIndex: number }>;
  excluded: Array<{ question_id: string; revision_id: string | null; reason: string }>;
};

export async function loadRecruitmentImportSelection(
  pool: Pick<Pool, 'query'>,
  selection: Selection,
): Promise<RecruitmentSelection> {
  const ids = selection.questionIds.length ? selection.questionIds : null;
  const questions = await pool.query<SourceQuestion>(
    `SELECT q.id, r.id AS revision_id, rd.code::text AS round, q.type::text AS type,
       d.id AS domain_id, d.slug AS domain_slug, d.name AS domain_name,
       sd.id AS subdomain_id, sd.slug AS subdomain_slug, sd.name AS subdomain_name,
       r.title, r.prompt_markdown, r.candidate_payload->'codeBlock' AS code_block, r.tags,
       r.duration_seconds, r.difficulty::text AS difficulty,
       rd.difficulty_marks, r.private_payload,
       qi.public_url AS question_image_url, qi.alt_text AS question_image_alt,
       qi.media_type AS question_image_type
     FROM questions q
     JOIN rounds rd ON rd.id = q.round_id AND rd.enabled
     JOIN domains d ON d.id = q.domain_id AND d.enabled
     LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
     JOIN question_revisions r ON r.id = q.published_revision_id
     LEFT JOIN attachments qi ON qi.revision_id = r.id AND qi.location = 'QUESTION'
     WHERE q.status = 'APPROVED' AND q.deleted_at IS NULL
       AND q.published_revision_id = q.current_revision_id
       AND q.type IN ('MCQ', 'WRITTEN') AND q.type = ANY(rd.allowed_types)
       AND rd.code::text = ANY($1::text[])
       AND ($2::uuid[] IS NULL OR q.id = ANY($2::uuid[]))
       AND ($2::uuid[] IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM recruitment_sync_items si
         WHERE si.question_id = q.id AND si.revision_id = r.id
           AND si.status IN ('STAGED', 'ALREADY_STAGED')
       ))
     ORDER BY r.created_at, q.id
     LIMIT 5000`,
    [selection.rounds, ids],
  );

  const mappingsResult = await pool.query<Mapping>(
    `SELECT object_type, questiondesk_id::text, recruitment_id
     FROM recruitment_catalog_mappings WHERE active`,
  );
  const mappings = new Map(
    mappingsResult.rows.map((row) => [`${row.object_type}:${row.questiondesk_id}`, row.recruitment_id]),
  );
  const revisionIds = questions.rows.map((row) => row.revision_id);
  const options = revisionIds.length
    ? await pool.query<OptionRow>(
        `SELECT o.revision_id, o.id, o.ordinal, o.text_markdown, o.is_correct,
           image.public_url AS image_url, image.alt_text AS image_alt,
           image.media_type AS image_type
         FROM question_options o
         LEFT JOIN attachments image ON image.revision_id = o.revision_id
           AND image.option_id = o.id AND image.location = 'OPTION'
         WHERE o.revision_id = ANY($1::uuid[])
         ORDER BY o.revision_id, o.ordinal`,
        [revisionIds],
      )
    : { rows: [] as OptionRow[] };
  const optionsByRevision = new Map<string, OptionRow[]>();
  for (const option of options.rows) {
    const bucket = optionsByRevision.get(option.revision_id) ?? [];
    bucket.push(option);
    optionsByRevision.set(option.revision_id, bucket);
  }

  const excluded: RecruitmentSelection['excluded'] = [];
  const selectedIds = new Set(selection.questionIds);
  const expectedRevisions = new Map(
    (selection.expectedRevisions ?? []).map(({ questionId, revisionId }) => [questionId, revisionId]),
  );
  const seenIds = new Set(questions.rows.map((row) => row.id));
  const items: RecruitmentImportItemV1[] = [];
  const identities: RecruitmentSelection['identities'] = [];
  for (const row of questions.rows) {
    const expectedRevisionId = expectedRevisions.get(row.id);
    if (expectedRevisionId && expectedRevisionId !== row.revision_id) {
      excluded.push({ question_id: row.id, revision_id: row.revision_id, reason: 'REVISION_CHANGED' });
      continue;
    }
    const domainTarget = mappings.get(`DOMAIN:${row.domain_id}`);
    const subdomainTarget = row.subdomain_id
      ? mappings.get(`SUBDOMAIN:${row.subdomain_id}`)
      : undefined;
    if (!domainTarget) {
      excluded.push({ question_id: row.id, revision_id: row.revision_id, reason: 'DOMAIN_MAPPING_MISSING' });
      continue;
    }
    if (row.round === 'R1' && (!row.subdomain_id || !subdomainTarget)) {
      excluded.push({ question_id: row.id, revision_id: row.revision_id, reason: 'SUBDOMAIN_MAPPING_MISSING' });
      continue;
    }
    const maxMarks = row.difficulty_marks?.[row.difficulty];
    if (!maxMarks || maxMarks < 1) {
      excluded.push({ question_id: row.id, revision_id: row.revision_id, reason: 'DIFFICULTY_MARKS_NOT_CONFIGURED' });
      continue;
    }
    const privatePayload = row.private_payload ?? {};
    const base = {
      source_question_id: row.id,
      source_revision_id: row.revision_id,
      round: row.round,
      domain: {
        source_id: row.domain_id,
        slug: row.domain_slug,
        name: row.domain_name,
        target_id: domainTarget,
      },
      subdomain: row.subdomain_id && subdomainTarget
        ? {
            source_id: row.subdomain_id,
            slug: row.subdomain_slug!,
            name: row.subdomain_name!,
            target_id: subdomainTarget,
          }
        : null,
      title: row.title,
      prompt_markdown: promptWithCode(row.prompt_markdown, row.code_block),
      duration_seconds: row.duration_seconds,
      difficulty: row.difficulty,
      max_marks: maxMarks,
      question_image: media(row.question_image_url, row.question_image_alt, row.question_image_type),
      tags: row.tags,
      source_reference: typeof privatePayload.source === 'string' && privatePayload.source.trim()
        ? privatePayload.source
        : null,
    };
    const content: RecruitmentImportItemV1 = row.type === 'MCQ'
      ? {
          ...base,
          type: 'MCQ',
          content: {
            answer_mode: privatePayload.answerMode === 'multiple' ? 'multiple' : 'single',
            options: (optionsByRevision.get(row.revision_id) ?? []).map((option) => ({
              source_option_id: option.id,
              ordinal: option.ordinal as 1 | 2 | 3 | 4,
              text_markdown: option.text_markdown,
              image: media(option.image_url, option.image_alt, option.image_type),
              is_correct: option.is_correct,
            })),
            explanation: typeof privatePayload.explanation === 'string' ? privatePayload.explanation : '',
          },
        }
      : {
          ...base,
          type: 'WRITTEN',
          content: {
            rubric_markdown: typeof privatePayload.rubric === 'string' ? privatePayload.rubric : '',
            reference_answer_markdown: null,
          },
        };
    const parsed = recruitmentImportItemSchema.safeParse(content);
    if (!parsed.success) {
      excluded.push({ question_id: row.id, revision_id: row.revision_id, reason: 'INVALID_CONTENT' });
      continue;
    }
    items.push(parsed.data);
    if (items.length >= selection.limit) break;
  }

  for (const id of selectedIds) {
    if (!seenIds.has(id)) excluded.push({
      question_id: id,
      revision_id: null,
      reason: 'NOT_APPROVED_CURRENT_OR_ENABLED',
    });
  }

  for (let index = 0; index < items.length; index += 1) {
    identities.push({
      questionId: items[index]!.source_question_id,
      revisionId: items[index]!.source_revision_id,
      itemIndex: index,
    });
  }
  return { items, identities, excluded };
}

export function validateRecruitmentBatchPayload(value: unknown) {
  return recruitmentImportBatchSchema.safeParse(value);
}

function media(
  url: string | null,
  altText: string | null,
  mediaType: OptionRow['image_type'] | SourceQuestion['question_image_type'],
) {
  if (!url || !altText || !mediaType) return null;
  return { url, alt_text: altText, media_type: mediaType };
}
