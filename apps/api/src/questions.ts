import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import {
  approvedBankCsv,
  approvedBankXlsx,
  candidateQuestionSchema,
  questionContentSchema,
  questionDraftSchema,
  type CandidateQuestion,
  type QuestionContent,
  type UploadedImage,
} from '@gdg/shared';
import { z } from 'zod';
import { inTransaction, query } from './db.js';
import {
  allowedEmailDomains,
  rateLimit,
  requireAuth,
  type AuthContext,
} from './auth.js';

const router = Router();
router.use(requireAuth);
router.param('id', (_request, response, next, id) => {
  if (z.uuid().safeParse(id).success) next();
  else sendError(response, 404, 'QUESTION_NOT_FOUND', 'Question not found.');
});

function memberVisibleStatus(status: string): string {
  return status === 'DRAFT' || status.startsWith('CHANGES_REQUESTED_')
    ? status
    : 'SUBMITTED';
}

function canBrowseApprovedBank(auth: AuthContext): boolean {
  return (
    isAdmin(auth) || auth.roles.some((role) => role.role === 'DOMAIN_LEAD')
  );
}

router.get('/domains', async (_request, response) => {
  try {
    const auth = _request.auth!;
    const result = await query<{
      id: string;
      slug: string;
      name: string;
      category: string;
    }>(
      `SELECT id, slug, name, category FROM domains WHERE enabled ORDER BY sort_order, name`,
    );
    response.json({
      data: result.rows.filter(
        (domain) =>
          catalogAccessIsUnrestricted(auth) ||
          !hasAssignedQuestionScope(auth) ||
          auth.roles.some(
            (role) =>
              ['MEMBER', 'DOMAIN_LEAD'].includes(role.role) &&
              role.domainId === domain.id,
          ),
      ),
    });
  } catch {
    sendError(
      response,
      503,
      'QUESTION_DOMAINS_UNAVAILABLE',
      'Available question domains could not be loaded.',
    );
  }
});

const reviewDecisionSchema = z
  .object({
    expectedRevisionId: z.uuid(),
    decision: z.enum(['APPROVE', 'REQUEST_CHANGES', 'REJECT']),
    feedback: z.string().trim().max(10_000).optional(),
  })
  .refine(
    (input) => input.decision === 'APPROVE' || Boolean(input.feedback?.trim()),
    {
      message:
        'Feedback is required when requesting changes or rejecting a question.',
      path: ['feedback'],
    },
  );

router.get('/taxonomy', async (request, response) => {
  try {
    const result = await query<{
      id: string;
      slug: string;
      name: string;
      domain_id: string;
      domain_slug: string;
      domain_name: string;
      category: string;
    }>(`SELECT sd.id, sd.slug, sd.name, sd.domain_id, d.slug AS domain_slug, d.name AS domain_name, d.category FROM subdomains sd JOIN domains d ON d.id = sd.domain_id
      JOIN round_subdomains rs ON rs.subdomain_id = sd.id JOIN rounds rd ON rd.id = rs.round_id AND rd.code = 'R1' AND rd.enabled
      WHERE sd.enabled AND d.enabled ORDER BY d.sort_order, sd.sort_order, sd.name`);
    response.json({
      data: result.rows.filter(
        (subdomain) =>
          catalogAccessIsUnrestricted(request.auth!) ||
          !hasAssignedQuestionScope(request.auth!) ||
          canAccessQuestionScope(
            request.auth!,
            'R1',
            subdomain.domain_id,
            subdomain.id,
          ),
      ),
    });
  } catch {
    sendError(
      response,
      503,
      'QUESTION_TAXONOMY_UNAVAILABLE',
      'Available question subdomains could not be loaded.',
    );
  }
});

router.get('/settings', async (_request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  try {
    const result = await query<{
      code: string;
      allowed_types: string[];
      mcq_answer_modes: string[];
    }>(
      `SELECT code, enabled, allowed_types, mcq_answer_modes FROM rounds ORDER BY code`,
    );
    response.json({ data: result.rows });
  } catch {
    sendError(
      response,
      503,
      'QUESTION_SETTINGS_UNAVAILABLE',
      'Question settings could not be loaded.',
    );
  }
});

router.get('/policies/me', async (request, response) => {
  try {
    const policies = await query<{
      id: string;
      round: string;
      round_enabled: boolean;
      round_open_at: Date | null;
      round_close_at: Date | null;
      round_timezone: string;
      scope_type: string;
      domain_slug: string | null;
      subdomain_slug: string | null;
      cohort_key: string | null;
      timezone: string;
      min_count: number;
      recommended_count: number | null;
      counting_rule: string;
      opens_at: Date | null;
      deadline: Date | null;
      late_submission_rule: string;
      revision_after_deadline_rule: string;
    }>(
      `SELECT p.id, rd.code AS round, rd.enabled AS round_enabled,
         rd.open_at AS round_open_at, rd.close_at AS round_close_at,
         rd.timezone AS round_timezone, p.scope_type, d.slug AS domain_slug, sd.slug AS subdomain_slug, p.cohort_key,
         p.timezone, p.min_count, p.recommended_count, p.counting_rule, p.opens_at, p.deadline,
         p.late_submission_rule, p.revision_after_deadline_rule
       FROM contribution_policies p JOIN rounds rd ON rd.id = p.round_id JOIN users author ON author.id = $1
       LEFT JOIN domains d ON d.id = p.domain_id LEFT JOIN subdomains sd ON sd.id = p.subdomain_id
       WHERE p.enabled AND (
         p.scope_type = 'ROUND' OR
         (p.scope_type = 'COHORT' AND p.cohort_key = author.cohort_key) OR
         (p.scope_type = 'DOMAIN' AND d.enabled AND (
           $2::boolean OR EXISTS (
             SELECT 1 FROM role_assignments member_scope
             WHERE member_scope.user_id = $1 AND member_scope.role IN ('MEMBER', 'DOMAIN_LEAD')
               AND member_scope.domain_id = p.domain_id
           )
         )) OR
         (p.scope_type = 'SUBDOMAIN' AND sd.enabled AND d.enabled AND (
           $2::boolean OR EXISTS (
             SELECT 1 FROM role_assignments member_scope
             WHERE member_scope.user_id = $1 AND member_scope.role IN ('MEMBER', 'DOMAIN_LEAD')
               AND member_scope.scope = 'R1_SUBDOMAIN'
               AND member_scope.domain_id = p.domain_id
               AND member_scope.subdomain_id = p.subdomain_id
           )
         ))
       ) ORDER BY rd.code, CASE p.scope_type WHEN 'SUBDOMAIN' THEN 1 WHEN 'COHORT' THEN 2 WHEN 'DOMAIN' THEN 3 ELSE 4 END`,
      [request.auth!.userId, isAdmin(request.auth!)],
    );
    const data = await Promise.all(
      policies.rows.map(async (policy) => {
        const counts = await query<{ submitted_count: number }>(
          `WITH applicable_questions AS (
         SELECT q.* FROM questions q JOIN rounds rd ON rd.id = q.round_id LEFT JOIN domains d ON d.id = q.domain_id
         WHERE q.author_id = $1 AND q.deleted_at IS NULL AND q.round_id = (SELECT id FROM rounds WHERE code = $2::question_round)
           AND ($3::text <> 'DOMAIN' OR d.slug = $4)
           AND ($3::text <> 'SUBDOMAIN' OR q.subdomain_id = (SELECT id FROM subdomains WHERE slug = $5))
           AND ($3::text <> 'COHORT' OR EXISTS (SELECT 1 FROM users u WHERE u.id = $1 AND u.cohort_key = $6))
         )
         SELECT count(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM audit_events e WHERE e.entity_type = 'QUESTION' AND e.entity_id = q.id
             AND e.action IN ('QUESTION_SUBMITTED', 'ADMIN_LATE_SUBMISSION_EXCEPTION') AND e.summary->>'revisionId' = q.current_revision_id::text
         ))::int AS submitted_count
         FROM applicable_questions q`,
          [
            request.auth!.userId,
            policy.round,
            policy.scope_type,
            policy.domain_slug,
            policy.subdomain_slug,
            policy.cohort_key,
          ],
        );
        const metrics = counts.rows[0] ?? { submitted_count: 0 };
        return {
          ...policy,
          submitted_count: metrics.submitted_count,
        };
      }),
    );
    response.json({ data });
  } catch {
    sendError(
      response,
      503,
      'POLICY_PROGRESS_UNAVAILABLE',
      'Contribution progress could not be loaded.',
    );
  }
});

router.get('/', async (request, response) => {
  try {
    const auth = request.auth!;
    const admin = isAdmin(auth);
    const result = await query<{
      id: string;
      author_id: string;
      author_name: string;
      round: string;
      type: string;
      status: string;
      version: number;
      title: string;
      domain_id: string;
      subdomain_id: string | null;
      domain: string;
      domain_name: string;
      category: string;
      subdomain: string | null;
      updated_at: Date;
      revision_updated_at: Date;
      revision_id: string;
    }>(
      `SELECT q.id, q.author_id, author.display_name AS author_name, rd.code AS round, q.type, q.status, q.version, r.title, q.domain_id, d.slug AS domain, d.name AS domain_name, d.category,
         sd.slug AS subdomain, q.subdomain_id, q.updated_at, r.created_at AS revision_updated_at, r.id AS revision_id
       FROM questions q
       JOIN rounds rd ON rd.id = q.round_id
       JOIN question_revisions r ON r.id = q.current_revision_id
       JOIN users author ON author.id = q.author_id
       JOIN domains d ON d.id = q.domain_id
       LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
       WHERE q.deleted_at IS NULL
         AND (q.status NOT IN ('DRAFT', 'CHANGES_REQUESTED_LEAD', 'CHANGES_REQUESTED_ADMIN') OR q.author_id = $1)
         AND ($2::boolean OR q.author_id = $1)
       ORDER BY CASE WHEN $3::boolean OR q.author_id <> $1 THEN q.updated_at ELSE r.created_at END DESC LIMIT 200`,
      [auth.userId, admin, admin],
    );
    response.json({
      data: result.rows.map(({ author_id, revision_updated_at, ...row }) => {
        const hideReviewOutcomes = !isAdmin(auth) && author_id === auth.userId;
        return {
          ...row,
          updated_at: hideReviewOutcomes ? revision_updated_at : row.updated_at,
          status: hideReviewOutcomes
            ? memberVisibleStatus(row.status)
            : row.status,
        };
      }),
    });
  } catch {
    sendError(
      response,
      503,
      'QUESTION_LIST_UNAVAILABLE',
      'Questions could not be loaded.',
    );
  }
});

const limitNewQuestions = rateLimit('question-create', 60, 3600, 'user');
router.post('/', limitNewQuestions, async (request, response) => {
  const parsed = questionDraftSchema.safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  const draft = parsed.data;
  try {
    const saved = await inTransaction(async (client) => {
      // A closed submission window should not prevent authors from preparing a
      // draft. The contribution policy is enforced when the draft is submitted
      // and decides whether late submissions are closed, warned, or need an
      // administrator exception.
      const scope = await resolveQuestionScope(
        client,
        draft.round,
        draft.domainSlug,
        draft.subdomainSlug,
        draft.content.type,
        draft.content.durationSeconds,
        true,
        true,
      );
      if (
        !canAccessQuestionScope(
          request.auth!,
          draft.round.toUpperCase() as 'R0' | 'R1',
          scope.domainId,
          scope.subdomainId,
        )
      )
        throw new ApiFailure(
          403,
          'QUESTION_SCOPE_FORBIDDEN',
          'You can only create questions in your assigned domain and subdomain.',
        );

      if (
        draft.content.type === 'mcq' &&
        !scope.mcqAnswerModes.includes(draft.content.answerMode)
      ) {
        throw new ApiFailure(
          422,
          'MCQ_ANSWER_MODE_DISABLED',
          'This round does not allow that MCQ answer mode.',
        );
      }
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO questions (author_id, round_id, type, domain_id, subdomain_id)
         VALUES ($1, $2, $3::question_type, $4, $5) RETURNING id`,
        [
          request.auth!.userId,
          scope.roundId,
          toDatabaseType(draft.content.type),
          scope.domainId,
          scope.subdomainId,
        ],
      );
      const id = inserted.rows[0]!.id;
      const revisionId = await writeRevision(
        client,
        id,
        1,
        draft.content,
        request.auth!.userId,
      );
      await client.query(
        'UPDATE questions SET current_revision_id = $1, updated_at = now() WHERE id = $2',
        [revisionId, id],
      );
      await recordAudit(
        client,
        request.auth!.userId,
        'QUESTION_CREATED',
        'QUESTION',
        id,
        { revisionId },
      );
      return { id, revisionId };
    });
    response.status(201).json({ data: { ...saved, version: 1 } });
  } catch (error) {
    sendPersistenceError(response, error, 'Question could not be saved.');
  }
});

const bankFiltersSchema = z
  .object({
    search: z.string().trim().max(120).optional(),
    round: z.enum(['R0', 'R1']).optional(),
    category: z.enum(['TECHNICAL', 'DESIGN', 'MANAGEMENT']).optional(),
    subdomain: z.string().trim().max(80).optional(),
    type: z.enum(['MCQ', 'CODING', 'WRITTEN']).optional(),
    difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
    tag: z.string().trim().min(1).max(50).optional(),
    author: z.string().trim().max(120).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    minDuration: z.coerce.number().int().min(1).max(86_400).optional(),
    maxDuration: z.coerce.number().int().min(1).max(86_400).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine(
    (filters) => !filters.from || !filters.to || filters.from <= filters.to,
    {
      message: 'The start date must be before the end date.',
      path: ['to'],
    },
  )
  .refine(
    (filters) =>
      filters.minDuration === undefined ||
      filters.maxDuration === undefined ||
      filters.minDuration <= filters.maxDuration,
    {
      message: 'Minimum duration must not exceed maximum duration.',
      path: ['maxDuration'],
    },
  );

const approvedBankAccess = `q.deleted_at IS NULL AND q.published_revision_id = r.id
  AND (q.author_id <> $1 OR $2::boolean)
  AND EXISTS (SELECT 1 FROM review_actions la WHERE la.question_id = q.id AND la.revision_id = r.id AND la.stage = 'LEAD' AND la.decision = 'APPROVE')
  AND EXISTS (SELECT 1 FROM review_actions aa WHERE aa.question_id = q.id AND aa.revision_id = r.id AND aa.stage = 'ADMIN' AND aa.decision = 'APPROVE')
  AND (
    q.author_id = $1 OR $2::boolean OR EXISTS (
      SELECT 1 FROM role_assignments ra WHERE ra.user_id = $1 AND ra.role = 'DOMAIN_LEAD' AND
        ((rd.code = 'R0' AND ra.scope = 'R0_GENERAL' AND ra.domain_id = q.domain_id) OR (rd.code = 'R1' AND ra.scope = 'R1_SUBDOMAIN' AND ra.subdomain_id = q.subdomain_id))
    )
  )`;

router.get('/bank', async (request, response) => {
  if (!canBrowseApprovedBank(request.auth!))
    return sendError(
      response,
      403,
      'BANK_ACCESS_REQUIRED',
      'You do not have access to this view.',
    );
  const filters = bankFiltersSchema.safeParse(request.query);
  if (!filters.success) return validationError(response, filters.error);
  try {
    const auth = request.auth!;
    const admin = isAdmin(auth);
    const f = filters.data;
    const values = [
      auth.userId,
      admin,
      f.round ?? null,
      f.category ?? null,
      f.subdomain ?? null,
      f.type ?? null,
      f.difficulty ?? null,
      f.tag ?? null,
      f.author ? `%${escapeLike(f.author)}%` : null,
      f.search ? `%${escapeLike(f.search)}%` : null,
      f.from ?? null,
      f.to ?? null,
      f.minDuration ?? null,
      f.maxDuration ?? null,
    ];
    const where = `${approvedBankAccess}
      AND ($3::question_round IS NULL OR rd.code = $3)
      AND ($4::text IS NULL OR d.category = $4)
      AND ($5::text IS NULL OR sd.slug = $5)
      AND ($6::question_type IS NULL OR q.type = $6)
      AND ($7::difficulty_level IS NULL OR r.difficulty = $7)
      AND ($8::text IS NULL OR $8 = ANY(r.tags))
      AND ($9::text IS NULL OR author.display_name ILIKE $9 OR author.email ILIKE $9)
      AND ($10::text IS NULL OR r.title ILIKE $10 OR r.prompt_markdown ILIKE $10)
      AND ($11::timestamptz IS NULL OR admin_review.created_at >= $11)
      AND ($12::timestamptz IS NULL OR admin_review.created_at < $12 + interval '1 day')
      AND ($13::integer IS NULL OR r.duration_seconds >= $13)
      AND ($14::integer IS NULL OR r.duration_seconds <= $14)`;
    const [result, totalResult] = await Promise.all([
      query<{
        id: string;
        round: string;
        type: string;
        status: string;
        title: string;
        domain_id: string;
        subdomain: string | null;
        subdomain_id: string | null;
        category: string;
        domain_name: string;
        difficulty: string;
        tags: string[];
        revision_number: number;
        candidate_payload: unknown;
        duration_seconds: number;
        author_name: string;
        created_at: Date;
        approved_at: Date;
      }>(
        `SELECT q.id, rd.code AS round, q.type, 'APPROVED' AS status, r.title, q.domain_id, sd.slug AS subdomain, q.subdomain_id,
         d.category, d.name AS domain_name, r.difficulty, r.tags, r.duration_seconds, author.display_name AS author_name,
         r.revision_number, r.candidate_payload, r.created_at, admin_review.created_at AS approved_at
       FROM questions q
       JOIN rounds rd ON rd.id = q.round_id
       JOIN question_revisions r ON r.id = q.published_revision_id
       JOIN review_actions admin_review ON admin_review.question_id = q.id AND admin_review.revision_id = r.id AND admin_review.stage = 'ADMIN' AND admin_review.decision = 'APPROVE'
       JOIN users author ON author.id = q.author_id
       JOIN domains d ON d.id = q.domain_id
       LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
       WHERE ${where} ORDER BY admin_review.created_at DESC, q.id
       LIMIT $15 OFFSET $16`,
        [...values, f.pageSize, (f.page - 1) * f.pageSize],
      ),
      query<{ total: number }>(
        `SELECT count(*)::int AS total FROM questions q
       JOIN rounds rd ON rd.id = q.round_id
       JOIN question_revisions r ON r.id = q.published_revision_id
       JOIN review_actions admin_review ON admin_review.question_id = q.id AND admin_review.revision_id = r.id AND admin_review.stage = 'ADMIN' AND admin_review.decision = 'APPROVE'
       JOIN users author ON author.id = q.author_id JOIN domains d ON d.id = q.domain_id
       LEFT JOIN subdomains sd ON sd.id = q.subdomain_id WHERE ${where}`,
        values,
      ),
    ]);
    const total = totalResult.rows[0]?.total ?? 0;
    response.json({
      data: result.rows.map((row) => ({
        ...row,
        candidate: parseCandidate(row.candidate_payload),
      })),
      meta: {
        page: f.page,
        pageSize: f.pageSize,
        total,
        pageCount: Math.ceil(total / f.pageSize),
      },
    });
  } catch {
    sendError(
      response,
      503,
      'BANK_UNAVAILABLE',
      'The approved question bank could not be loaded.',
    );
  }
});

router.post('/bank/export', async (request, response) => {
  if (!canBrowseApprovedBank(request.auth!))
    return sendError(
      response,
      403,
      'BANK_ACCESS_REQUIRED',
      'You do not have access to this view.',
    );
  const parsed = z
    .object({
      ids: z
        .array(z.uuid())
        .min(1)
        .max(500)
        .refine(
          (ids) => new Set(ids).size === ids.length,
          'Duplicate question IDs are not allowed.',
        ),
      format: z.enum(['csv', 'xlsx']).default('csv'),
    })
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  try {
    const auth = request.auth!;
    const rows = await query<{
      id: string;
      round: string;
      category: string;
      subdomain: string | null;
      difficulty: string;
      tags: string[];
      approved_at: Date;
      candidate_payload: unknown;
    }>(
      `SELECT q.id, rd.code AS round, d.category, sd.slug AS subdomain, r.difficulty, r.tags,
         admin_review.created_at AS approved_at, r.candidate_payload
       FROM questions q JOIN rounds rd ON rd.id = q.round_id
       JOIN question_revisions r ON r.id = q.published_revision_id
       JOIN review_actions admin_review ON admin_review.question_id = q.id AND admin_review.revision_id = r.id AND admin_review.stage = 'ADMIN' AND admin_review.decision = 'APPROVE'
       JOIN domains d ON d.id = q.domain_id LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
       WHERE q.id = ANY($3::uuid[]) AND ${approvedBankAccess}
       ORDER BY rd.code, admin_review.created_at, q.id`,
      [auth.userId, isAdmin(auth), parsed.data.ids],
    );
    if (rows.rows.length !== parsed.data.ids.length)
      return sendError(
        response,
        404,
        'EXPORT_SELECTION_UNAVAILABLE',
        'One or more selected questions are unavailable for export.',
      );
    const exportRows = rows.rows.map((row) => ({
      id: row.id,
      round: row.round,
      category: row.category,
      subdomain: row.subdomain,
      difficulty: row.difficulty,
      tags: row.tags,
      approvedAt: row.approved_at.toISOString(),
      candidate: parseCandidate(row.candidate_payload),
    }));
    if (parsed.data.format === 'xlsx') {
      response
        .set('Cache-Control', 'no-store')
        .set(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        .set(
          'Content-Disposition',
          'attachment; filename="gdg-approved-question-bank.xlsx"',
        )
        .send(Buffer.from(approvedBankXlsx(exportRows)));
    } else {
      response
        .set('Cache-Control', 'no-store')
        .set('Content-Type', 'text/csv; charset=utf-8')
        .set(
          'Content-Disposition',
          'attachment; filename="gdg-approved-question-bank.csv"',
        )
        .send(approvedBankCsv(exportRows));
    }
  } catch {
    sendError(
      response,
      503,
      'BANK_EXPORT_UNAVAILABLE',
      'The approved question export could not be generated.',
    );
  }
});

router.get('/:id/history', async (request, response) => {
  try {
    const auth = request.auth!;
    const question = await getReadableQuestion(request.params.id!, auth);
    if (!question)
      return sendError(
        response,
        404,
        'QUESTION_NOT_FOUND',
        'Question not found.',
      );
    const [revisions, actions, submissions] = await Promise.all([
      query<{
        id: string;
        revision_number: number;
        title: string;
        edit_source: string;
        created_by: string;
        created_at: Date;
        candidate_payload: unknown;
        private_payload: unknown;
      }>(
        'SELECT id, revision_number, title, edit_source, created_by, created_at, candidate_payload, private_payload FROM question_revisions WHERE question_id = $1 ORDER BY revision_number DESC',
        [question.id],
      ),
      query<{
        id: string;
        revision_id: string;
        revision_number: number;
        stage: string;
        actor_id: string;
        decision: string;
        feedback: string | null;
        created_at: Date;
      }>(
        `SELECT a.id, a.revision_id, r.revision_number, a.stage, a.actor_id, a.decision, a.feedback, a.created_at
         FROM review_actions a JOIN question_revisions r ON r.id = a.revision_id AND r.question_id = a.question_id
         WHERE a.question_id = $1 ORDER BY a.created_at DESC`,
        [question.id],
      ),
      query<{
        id: string;
        action: string;
        actor_id: string;
        revision_id: string | null;
        revision_number: number | null;
        created_at: Date;
      }>(
        `SELECT e.id, e.action, e.actor_id, e.summary->>'revisionId' AS revision_id, r.revision_number, e.created_at
         FROM audit_events e
         LEFT JOIN question_revisions r ON r.question_id = $1 AND r.id::text = e.summary->>'revisionId'
         WHERE e.entity_type = 'QUESTION' AND e.entity_id = $1
           AND e.action IN ('QUESTION_SUBMITTED', 'ADMIN_LATE_SUBMISSION_EXCEPTION')
         ORDER BY e.created_at DESC`,
        [question.id],
      ),
    ]);
    const hideReviewOutcomes =
      question.author_id === auth.userId && !isAdmin(auth);
    const visibleActions = actions.rows.filter(
      (action) => !hideReviewOutcomes || action.decision === 'REQUEST_CHANGES',
    );
    response.json({
      data: {
        revisions: revisions.rows.map((row) => ({
          id: row.id,
          revision_number: row.revision_number,
          title: row.title,
          edit_source: row.edit_source,
          created_by: row.created_by,
          created_at: row.created_at,
          candidate: parseCandidate(row.candidate_payload),
          private: row.private_payload,
        })),
        actions: visibleActions,
        submissions: submissions.rows,
      },
    });
  } catch {
    sendError(
      response,
      503,
      'QUESTION_HISTORY_UNAVAILABLE',
      'Question history could not be loaded.',
    );
  }
});

router.post('/:id/archive', async (request, response) => {
  const parsed = z
    .object({ reason: z.string().trim().min(10).max(1000) })
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  try {
    const archived = await inTransaction(async (client) => {
      const current = await client.query<{
        id: string;
        author_id: string;
        status: string;
        current_revision_id: string | null;
        published_revision_id: string | null;
        round: string;
        domain_id: string;
        subdomain_id: string | null;
      }>(
        `SELECT q.id, q.author_id, q.status, q.current_revision_id, q.published_revision_id, q.domain_id, q.subdomain_id, rd.code AS round FROM questions q JOIN rounds rd ON rd.id = q.round_id WHERE q.id = $1 AND q.deleted_at IS NULL FOR UPDATE OF q`,
        [request.params.id],
      );
      const question = current.rows[0];
      if (!question)
        throw new ApiFailure(
          404,
          'QUESTION_NOT_FOUND',
          'Question not found or already archived.',
        );
      if (
        !isAdmin(request.auth!) &&
        !(await canLeadAdministerQuestion(
          client,
          request.auth!,
          question.round as 'R0' | 'R1',
          question.domain_id,
          question.subdomain_id,
        ))
      )
        throw new ApiFailure(
          403,
          'ADMIN_REQUIRED',
          'A lead can archive questions only within their assigned domain.',
        );
      // Leads cannot open other people's unsubmitted work, so they cannot
      // archive it either.
      if (
        !isAdmin(request.auth!) &&
        question.author_id !== request.auth!.userId &&
        ['DRAFT', 'CHANGES_REQUESTED_LEAD', 'CHANGES_REQUESTED_ADMIN'].includes(
          question.status,
        )
      )
        throw new ApiFailure(
          404,
          'QUESTION_NOT_FOUND',
          'Question not found or already archived.',
        );
      await client.query(
        'UPDATE questions SET deleted_at = now(), updated_at = now() WHERE id = $1',
        [question.id],
      );
      if (question.published_revision_id) {
        await client.query(
          `INSERT INTO outbox_events (event_type, deduplication_key, aggregate_id, payload)
           VALUES ('QUESTION_UNPUBLISHED', $1, $2, $3::jsonb)
           ON CONFLICT (deduplication_key) DO NOTHING`,
          [
            `sheet-unpublish:${question.id}:${question.published_revision_id}`,
            question.id,
            JSON.stringify({
              questionId: question.id,
              revisionId: question.published_revision_id,
              round: question.round,
            }),
          ],
        );
      }
      await recordAudit(
        client,
        request.auth!.userId,
        'QUESTION_ARCHIVED',
        'QUESTION',
        question.id,
        {
          reason: parsed.data.reason,
          priorStatus: question.status,
          currentRevisionId: question.current_revision_id,
          publishedRevisionId: question.published_revision_id,
        },
      );
      return { id: question.id, archived: true };
    });
    response.json({ data: archived });
  } catch (error) {
    sendPersistenceError(
      response,
      error,
      'The question could not be archived.',
    );
  }
});

router.delete('/:id', async (request, response) => {
  try {
    const deleted = await inTransaction(async (client) => {
      const selected = await client.query<{
        id: string;
        author_id: string;
        status: string;
        current_revision_id: string | null;
        round: string;
        domain_id: string;
        subdomain_id: string | null;
      }>(
        `SELECT q.id, q.author_id, q.status, q.current_revision_id, q.domain_id, q.subdomain_id, rd.code AS round
         FROM questions q JOIN rounds rd ON rd.id = q.round_id
         WHERE q.id = $1 AND q.deleted_at IS NULL FOR UPDATE OF q`,
        [request.params.id],
      );
      const question = selected.rows[0];
      if (!question)
        throw new ApiFailure(404, 'QUESTION_NOT_FOUND', 'Question not found.');
      if (question.author_id !== request.auth!.userId)
        throw new ApiFailure(
          403,
          'QUESTION_DELETE_FORBIDDEN',
          'Only the question author can delete this draft.',
        );
      if (
        !canAccessQuestionScope(
          request.auth!,
          question.round as 'R0' | 'R1',
          question.domain_id,
          question.subdomain_id,
        )
      )
        throw new ApiFailure(
          403,
          'QUESTION_SCOPE_FORBIDDEN',
          'You can only manage questions in your assigned domain and subdomain.',
        );
      if (question.status !== 'DRAFT')
        throw new ApiFailure(
          409,
          'QUESTION_NOT_DRAFT',
          'Only questions that are still drafts can be deleted.',
        );
      await client.query(
        'UPDATE questions SET deleted_at = now(), updated_at = now() WHERE id = $1',
        [question.id],
      );
      await recordAudit(
        client,
        request.auth!.userId,
        'QUESTION_DRAFT_DELETED',
        'QUESTION',
        question.id,
        {
          currentRevisionId: question.current_revision_id,
        },
      );
      return { id: question.id, deleted: true };
    });
    response.json({ data: deleted });
  } catch (error) {
    sendPersistenceError(response, error, 'The draft could not be deleted.');
  }
});

router.get('/reviews', async (request, response) => {
  const admin = isAdmin(request.auth!);
  try {
    const result = await query<{
      id: string;
      round: string;
      type: string;
      status: string;
      title: string;
      subdomain: string | null;
      revision_id: string;
      candidate_payload: unknown;
      private_payload: unknown;
      author_name: string;
      author_email: string;
      updated_at: Date;
    }>(
      `SELECT q.id, rd.code AS round, q.type, q.status, r.title, sd.slug AS subdomain,
         r.id AS revision_id, r.candidate_payload, r.private_payload, author.display_name AS author_name, author.email AS author_email, q.updated_at
       FROM questions q JOIN rounds rd ON rd.id = q.round_id JOIN question_revisions r ON r.id = q.current_revision_id
       JOIN users author ON author.id = q.author_id LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
       WHERE q.deleted_at IS NULL AND q.author_id <> $1 AND (
         ($2::boolean AND q.status = 'PENDING_ADMIN' AND r.created_by <> $1 AND NOT EXISTS (
           SELECT 1 FROM review_actions done WHERE done.question_id = q.id AND done.revision_id = q.current_revision_id
             AND done.stage = 'LEAD' AND done.actor_id = $1
         )) OR
         (q.status = 'PENDING_LEAD' AND EXISTS (
           SELECT 1 FROM review_assignments x JOIN role_assignments ra
             ON ra.user_id = x.reviewer_id AND ra.role = 'DOMAIN_LEAD' AND ra.scope = x.scope
               AND ((x.scope = 'R0_GENERAL' AND ra.domain_id = q.domain_id) OR (x.scope = 'R1_SUBDOMAIN' AND ra.subdomain_id = x.subdomain_id))
           WHERE x.question_id = q.id AND x.revision_id = q.current_revision_id AND x.reviewer_id = $1
             AND x.stage = 'LEAD' AND x.completed_at IS NULL
         ))
       ) ORDER BY q.updated_at ASC LIMIT 200`,
      [request.auth!.userId, admin],
    );
    response.json({
      data: result.rows.map((row) => ({
        id: row.id,
        round: row.round,
        type: row.type,
        status: row.status,
        title: row.title,
        subdomain: row.subdomain,
        revisionId: row.revision_id,
        candidate: parseCandidate(row.candidate_payload),
        private: row.private_payload,
        author: { name: row.author_name, email: row.author_email },
        updatedAt: row.updated_at,
      })),
    });
  } catch {
    sendError(
      response,
      503,
      'REVIEW_QUEUE_UNAVAILABLE',
      'The review queue could not be loaded.',
    );
  }
});

router.get('/:id', async (request, response) => {
  try {
    const row = await getReadableQuestion(request.params.id!, request.auth!);
    if (!row)
      return sendError(
        response,
        404,
        'QUESTION_NOT_FOUND',
        'Question not found.',
      );
    response.json({
      data: {
        id: row.id,
        round: toFormRound(row.round),
        type: row.type,
        status:
          row.author_id === request.auth!.userId && !isAdmin(request.auth!)
            ? memberVisibleStatus(row.status)
            : row.status,
        version: row.version,
        currentRevisionId: row.current_revision_id,
        currentEditSource: row.edit_source,
        publishedRevisionId:
          row.author_id === request.auth!.userId && !isAdmin(request.auth!)
            ? null
            : row.published_revision_id,
        domainSlug: row.domain_slug,
        subdomain: row.subdomain,
        candidate: parseCandidate(row.candidate_payload),
        private: row.private_payload,
        editor: row.editor_payload,
      },
    });
  } catch {
    sendError(
      response,
      503,
      'QUESTION_UNAVAILABLE',
      'Question could not be loaded.',
    );
  }
});

router.patch('/:id', async (request, response) => {
  const parsed = questionDraftSchema
    .extend({ expectedVersion: z.number().int().positive() })
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  const { expectedVersion, ...draft } = parsed.data;
  try {
    const saved = await inTransaction(async (client) => {
      const current = await client.query<{
        author_id: string;
        round: string;
        round_id: string;
        type: string;
        domain_id: string;
        domain_slug: string;
        subdomain_id: string | null;
        subdomain: string | null;
        version: number;
        current_revision_id: string | null;
        current_edit_source: string | null;
        published_revision_id: string | null;
        status: string;
      }>(
        `SELECT q.author_id, q.type, q.round_id, q.domain_id, q.subdomain_id, q.status, d.slug AS domain_slug, sd.slug AS subdomain, q.version, q.current_revision_id, current_revision.edit_source AS current_edit_source, q.published_revision_id, rd.code AS round
         FROM questions q JOIN rounds rd ON rd.id = q.round_id JOIN domains d ON d.id = q.domain_id LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
         LEFT JOIN question_revisions current_revision ON current_revision.id = q.current_revision_id
         WHERE q.id = $1 AND q.deleted_at IS NULL FOR UPDATE OF q`,
        [request.params.id],
      );
      const question = current.rows[0];
      const adminCorrection = Boolean(
        question &&
          isAdmin(request.auth!) &&
          (question.status === 'APPROVED' ||
            (question.current_edit_source === 'ADMIN_CORRECTION' &&
              ['DRAFT', 'CHANGES_REQUESTED_LEAD', 'CHANGES_REQUESTED_ADMIN'].includes(
                question.status,
              ))),
      );
      if (
        !question ||
        (question.author_id !== request.auth!.userId && !adminCorrection)
      ) {
        throw new ApiFailure(404, 'QUESTION_NOT_FOUND', 'Question not found.');
      }
      if (
        !adminCorrection &&
        !canAccessQuestionScope(
          request.auth!,
          question.round as 'R0' | 'R1',
          question.domain_id,
          question.subdomain_id,
        )
      )
        throw new ApiFailure(
          403,
          'QUESTION_SCOPE_FORBIDDEN',
          'You can only edit questions in your assigned domain and subdomain.',
        );
      if (
        question.author_id === request.auth!.userId &&
        !['DRAFT', 'CHANGES_REQUESTED_LEAD', 'CHANGES_REQUESTED_ADMIN'].includes(
          question.status,
        ) &&
        !adminCorrection
      ) {
        throw new ApiFailure(
          409,
          'QUESTION_NOT_EDITABLE',
          'Only drafts and approved questions being corrected by an administrator can be edited.',
        );
      }
      if (question.version !== expectedVersion)
        throw new ApiFailure(
          409,
          'STALE_QUESTION_VERSION',
          'This draft changed elsewhere. Reload the latest revision before saving.',
        );
      const scopeChanged =
        toFormRound(question.round) !== draft.round ||
        question.type !== toDatabaseType(draft.content.type) ||
        question.domain_slug !== draft.domainSlug ||
        (draft.round === 'r1' && question.subdomain !== draft.subdomainSlug);
      if (
        scopeChanged &&
        ![
          'DRAFT',
          'CHANGES_REQUESTED_LEAD',
          'CHANGES_REQUESTED_ADMIN',
        ].includes(question.status)
      ) {
        throw new ApiFailure(
          409,
          'QUESTION_SCOPE_LOCKED',
          'Round and domain details can only change while a question is in draft or being revised.',
        );
      }
      const scope = scopeChanged
        ? await resolveQuestionScope(
            client,
            draft.round,
            draft.domainSlug,
            draft.subdomainSlug,
            draft.content.type,
            draft.content.durationSeconds,
            true,
            true,
          )
        : null;
      if (
        scope &&
        !adminCorrection &&
        !canAccessQuestionScope(
          request.auth!,
          draft.round.toUpperCase() as 'R0' | 'R1',
          scope.domainId,
          scope.subdomainId,
        )
      )
        throw new ApiFailure(
          403,
          'QUESTION_SCOPE_FORBIDDEN',
          'You can only move questions into your assigned domain and subdomain.',
        );
      const roundRules = await client.query<{
        enabled: boolean;
        allowed_types: string[];
        mcq_answer_modes: string[];
        min_duration_seconds: number;
        max_duration_seconds: number;
      }>(
        `SELECT enabled, allowed_types, mcq_answer_modes, min_duration_seconds, max_duration_seconds FROM rounds WHERE code = $1::question_round FOR SHARE`,
        [draft.round.toUpperCase()],
      );
      if (
        !roundRules.rows[0]?.enabled ||
        !roundRules.rows[0].allowed_types.includes(
          toDatabaseType(draft.content.type),
        )
      ) {
        throw new ApiFailure(
          409,
          'ROUND_RULES_CHANGED',
          'This round no longer accepts this question type. Contact an administrator.',
        );
      }
      if (
        draft.content.type === 'mcq' &&
        !roundRules.rows[0].mcq_answer_modes.includes(draft.content.answerMode)
      ) {
        throw new ApiFailure(
          409,
          'MCQ_ANSWER_MODE_DISABLED',
          'This round no longer allows this MCQ answer mode. Contact an administrator.',
        );
      }
      if (
        draft.content.durationSeconds <
          roundRules.rows[0].min_duration_seconds ||
        draft.content.durationSeconds > roundRules.rows[0].max_duration_seconds
      ) {
        throw new ApiFailure(
          422,
          'DURATION_OUT_OF_RANGE',
          `Choose a duration between ${roundRules.rows[0].min_duration_seconds} and ${roundRules.rows[0].max_duration_seconds} seconds for this round.`,
        );
      }
      const revisionId = await writeRevision(
        client,
        request.params.id!,
        question.version + 1,
        draft.content,
        request.auth!.userId,
        adminCorrection ? 'ADMIN_CORRECTION' : 'AUTHOR',
      );
      await client.query(
        `UPDATE review_assignments SET completed_at = now()
         WHERE question_id = $1 AND completed_at IS NULL`,
        [request.params.id],
      );
      await client.query(
        `UPDATE questions SET current_revision_id = $1, version = version + 1, status = 'DRAFT',
           round_id = COALESCE($3, round_id), type = COALESCE($4::question_type, type),
           domain_id = COALESCE($5, domain_id), subdomain_id = $6, updated_at = now()
         WHERE id = $2`,
        [
          revisionId,
          request.params.id,
          scope?.roundId ?? null,
          scope ? toDatabaseType(draft.content.type) : null,
          scope?.domainId ?? null,
          scope ? scope.subdomainId : question.subdomain_id,
        ],
      );
      await recordAudit(
        client,
        request.auth!.userId,
        'QUESTION_REVISION_CREATED',
        'QUESTION',
        request.params.id!,
        { revisionId, version: question.version + 1 },
      );
      return {
        id: request.params.id,
        revisionId,
        version: question.version + 1,
        status: 'DRAFT',
      };
    });
    response.json({ data: saved });
  } catch (error) {
    sendPersistenceError(
      response,
      error,
      'A new question revision could not be saved.',
    );
  }
});

router.post('/:id/submit', async (request, response) => {
  const body = z
    .object({ expectedVersion: z.number().int().positive() })
    .safeParse(request.body);
  if (!body.success) return validationError(response, body.error);
  try {
    const result = await inTransaction(async (client) => {
      const selected = await client.query<{
        id: string;
        author_id: string;
        round_id: string;
        round: string;
        domain_id: string;
        subdomain_id: string | null;
        status: string;
        version: number;
        current_revision_id: string | null;
        published_revision_id: string | null;
        current_edit_source: string | null;
      }>(
        `SELECT q.*, rd.code AS round, r.edit_source AS current_edit_source FROM questions q JOIN rounds rd ON rd.id = q.round_id
         LEFT JOIN question_revisions r ON r.id = q.current_revision_id
         WHERE q.id = $1 AND q.deleted_at IS NULL FOR UPDATE OF q`,
        [request.params.id],
      );
      const question = selected.rows[0];
      const adminCorrection = Boolean(
        question &&
          question.current_edit_source === 'ADMIN_CORRECTION' &&
          isAdmin(request.auth!),
      );
      if (
        !question ||
        (question.author_id !== request.auth!.userId && !adminCorrection)
      )
        throw new ApiFailure(404, 'QUESTION_NOT_FOUND', 'Question not found.');
      if (
        !adminCorrection &&
        !canAccessQuestionScope(
          request.auth!,
          question.round as 'R0' | 'R1',
          question.domain_id,
          question.subdomain_id,
        )
      )
        throw new ApiFailure(
          403,
          'QUESTION_SCOPE_FORBIDDEN',
          'You can only submit questions in your assigned domain and subdomain.',
        );
      if (question.version !== body.data.expectedVersion)
        throw new ApiFailure(
          409,
          'STALE_QUESTION_VERSION',
          'Reload the latest revision before submitting.',
        );
      if (
        ![
          'DRAFT',
          'CHANGES_REQUESTED_LEAD',
          'CHANGES_REQUESTED_ADMIN',
        ].includes(question.status)
      ) {
        throw new ApiFailure(
          409,
          'QUESTION_NOT_SUBMITTABLE',
          'The current revision cannot be submitted. Save a new revision and try again.',
        );
      }
      if (!question.current_revision_id)
        throw new ApiFailure(
          422,
          'QUESTION_REVISION_REQUIRED',
          'Save a question revision before submitting.',
        );
      const priorDecision = await client.query(
        `SELECT 1 FROM review_actions WHERE question_id = $1 AND revision_id = $2 LIMIT 1`,
        [question.id, question.current_revision_id],
      );
      if (priorDecision.rowCount)
        throw new ApiFailure(
          409,
          'QUESTION_NOT_SUBMITTABLE',
          'The current revision cannot be submitted. Save a new revision and try again.',
        );
      const policy = await enforcePolicy(client, question, request.auth!);
      return routeToLeadReview(
        client,
        question,
        request.auth!,
        'QUESTION_SUBMITTED',
        { lateWarning: policy.lateWarning },
      );
    });
    response.json({
      data: {
        ...result,
        status: isAdmin(request.auth!)
          ? result.status
          : memberVisibleStatus(result.status),
      },
    });
  } catch (error) {
    sendPersistenceError(response, error, 'Question could not be submitted.');
  }
});

router.post('/:id/late-submit-exception', async (request, response) => {
  const body = z
    .object({
      expectedVersion: z.number().int().positive(),
      reason: z.string().trim().min(10).max(1000),
    })
    .safeParse(request.body);
  if (!body.success) return validationError(response, body.error);
  try {
    const result = await inTransaction(async (client) => {
      const selected = await client.query<{
        id: string;
        author_id: string;
        round_id: string;
        round: string;
        domain_id: string;
        subdomain_id: string | null;
        status: string;
        version: number;
        current_revision_id: string | null;
      }>(
        `SELECT q.*, rd.code AS round FROM questions q JOIN rounds rd ON rd.id = q.round_id WHERE q.id = $1 AND q.deleted_at IS NULL FOR UPDATE OF q`,
        [request.params.id],
      );
      const question = selected.rows[0];
      if (!question)
        throw new ApiFailure(404, 'QUESTION_NOT_FOUND', 'Question not found.');
      if (
        !isAdmin(request.auth!) &&
        !(await canLeadAdministerQuestion(
          client,
          request.auth!,
          question.round,
          question.domain_id,
          question.subdomain_id,
        ))
      )
        throw new ApiFailure(
          403,
          'ADMIN_REQUIRED',
          'A lead can authorize exceptions only within their assigned domain.',
        );
      if (
        question.version !== body.data.expectedVersion ||
        question.status !== 'DRAFT'
      ) {
        throw new ApiFailure(
          409,
          'STALE_OR_SUBMITTED_QUESTION',
          'Reload the latest editable draft before granting an exception.',
        );
      }
      if (!question.current_revision_id)
        throw new ApiFailure(
          422,
          'QUESTION_REVISION_REQUIRED',
          'Save a question revision before submitting.',
        );
      const priorDecision = await client.query(
        `SELECT 1 FROM review_actions WHERE question_id = $1 AND revision_id = $2 LIMIT 1`,
        [question.id, question.current_revision_id],
      );
      if (priorDecision.rowCount)
        throw new ApiFailure(
          409,
          'STALE_OR_SUBMITTED_QUESTION',
          'Reload the latest editable draft before granting an exception.',
        );
      const policy = await enforcePolicy(client, question, request.auth!, true);
      if (!policy.lateExceptionRequired)
        throw new ApiFailure(
          409,
          'LATE_EXCEPTION_NOT_REQUIRED',
          'The configured policy does not require a late submission exception.',
        );
      const routed = await routeToLeadReview(
        client,
        question,
        request.auth!,
        'ADMIN_LATE_SUBMISSION_EXCEPTION',
        { reason: body.data.reason },
      );
      return {
        ...routed,
        status:
          question.author_id === request.auth!.userId && !isAdmin(request.auth!)
            ? memberVisibleStatus(routed.status)
            : routed.status,
      };
    });
    response.json({ data: result });
  } catch (error) {
    sendPersistenceError(
      response,
      error,
      'The late submission exception could not be recorded.',
    );
  }
});

router.post('/:id/lead-review', async (request, response) =>
  handleReview(request, response, 'LEAD'),
);
router.post('/:id/admin-review', async (request, response) =>
  handleReview(request, response, 'ADMIN'),
);

router.post('/admin/routing-issues/:id/assign', async (request, response) => {
  if (!isAdmin(request.auth!))
    return sendError(
      response,
      403,
      'ADMIN_REQUIRED',
      'Administrator access is required.',
    );
  const parsed = z
    .object({
      expectedRevisionId: z.uuid(),
      reason: z.string().trim().min(10).max(1000),
    })
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  try {
    const result = await inTransaction(async (client) => {
      const selected = await client.query<{
        id: string;
        author_id: string;
        round_id: string;
        round: string;
        domain_id: string;
        subdomain_id: string | null;
        status: string;
        current_revision_id: string | null;
      }>(
        `SELECT q.*, rd.code AS round FROM questions q JOIN rounds rd ON rd.id = q.round_id WHERE q.id = $1 AND q.deleted_at IS NULL FOR UPDATE OF q`,
        [request.params.id],
      );
      const question = selected.rows[0];
      if (!question)
        throw new ApiFailure(404, 'QUESTION_NOT_FOUND', 'Question not found.');
      if (
        question.status !== 'PENDING_LEAD' ||
        question.current_revision_id !== parsed.data.expectedRevisionId
      )
        throw new ApiFailure(
          409,
          'ROUTING_ISSUE_STALE',
          'Reload the routing issue before assigning it.',
        );
      const outstanding = await client.query(
        `SELECT 1 FROM review_assignments WHERE question_id = $1 AND revision_id = $2 AND stage = 'LEAD' AND completed_at IS NULL LIMIT 1`,
        [question.id, question.current_revision_id],
      );
      if (outstanding.rowCount)
        throw new ApiFailure(
          409,
          'ROUTING_ALREADY_ASSIGNED',
          'This question already has an active lead assignment.',
        );
      return routeToLeadReview(
        client,
        question,
        request.auth!,
        'QUESTION_ROUTED_BY_ADMIN',
        { reason: parsed.data.reason },
      );
    });
    response.json({ data: result });
  } catch (error) {
    sendPersistenceError(
      response,
      error,
      'The question could not be routed to an eligible lead.',
    );
  }
});

router.get('/admin/routing-issues', async (request, response) => {
  if (!isAdmin(request.auth!))
    return sendError(
      response,
      403,
      'ADMIN_REQUIRED',
      'Administrator access is required.',
    );
  try {
    const result = await query(
      `SELECT q.id, rd.code AS round, r.title, q.status, q.current_revision_id AS revision_id, q.updated_at
       FROM questions q JOIN rounds rd ON rd.id = q.round_id
       JOIN question_revisions r ON r.id = q.current_revision_id
       WHERE q.status = 'PENDING_LEAD' AND NOT EXISTS (
         SELECT 1 FROM review_assignments ra WHERE ra.question_id = q.id AND ra.revision_id = q.current_revision_id
           AND ra.stage = 'LEAD' AND ra.completed_at IS NULL
       ) ORDER BY q.updated_at`,
    );
    response.json({ data: result.rows });
  } catch {
    sendError(
      response,
      503,
      'ROUTING_ISSUES_UNAVAILABLE',
      'Routing issues could not be loaded.',
    );
  }
});

export default router;

async function handleReview(
  request: Request,
  response: Response,
  stage: 'LEAD' | 'ADMIN',
): Promise<void> {
  const parsed = reviewDecisionSchema.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, parsed.error);
    return;
  }
  const { decision, feedback, expectedRevisionId } = parsed.data;
  try {
    const result = await inTransaction(async (client) => {
      const selected = await client.query<{
        id: string;
        author_id: string;
        status: string;
        current_revision_id: string | null;
        current_editor_id: string | null;
        round: string;
        domain_id: string;
        subdomain_id: string | null;
      }>(
        `SELECT q.id, q.author_id, q.status, q.current_revision_id, r.created_by AS current_editor_id, q.domain_id, q.subdomain_id, rd.code AS round
         FROM questions q JOIN rounds rd ON rd.id = q.round_id
         LEFT JOIN question_revisions r ON r.id = q.current_revision_id
         WHERE q.id = $1 AND q.deleted_at IS NULL FOR UPDATE OF q`,
        [request.params.id],
      );
      const question = selected.rows[0];
      if (!question)
        throw new ApiFailure(404, 'QUESTION_NOT_FOUND', 'Question not found.');
      if (question.current_revision_id !== expectedRevisionId)
        throw new ApiFailure(
          409,
          'STALE_REVIEW_REVISION',
          'This review is for an older revision. Refresh the queue.',
        );

      if (
        question.author_id !== request.auth!.userId &&
        question.current_editor_id === request.auth!.userId
      )
        throw new ApiFailure(
          403,
          'SELF_REVIEW_FORBIDDEN',
          'You made the latest edit, so someone else must review it.',
        );

      if (stage === 'LEAD') {
        const auth = request.auth!;
        if (question.author_id === auth.userId)
          throw new ApiFailure(
            403,
            'SELF_REVIEW_FORBIDDEN',
            'Authors cannot review their own questions.',
          );
        const expectedStatus = 'PENDING_LEAD';
        if (question.status !== expectedStatus)
          throw new ApiFailure(
            409,
            'REVIEW_STAGE_CLOSED',
            'This question is no longer waiting for lead review.',
          );
        const assignment = await client.query(
          `SELECT 1 FROM review_assignments x
           JOIN questions q ON q.id = x.question_id
           JOIN role_assignments ra ON ra.user_id = x.reviewer_id AND ra.role = 'DOMAIN_LEAD' AND ra.scope = x.scope
             AND ((x.scope = 'R0_GENERAL' AND ra.domain_id = q.domain_id) OR (x.scope = 'R1_SUBDOMAIN' AND ra.subdomain_id = x.subdomain_id))
           WHERE x.question_id = $1 AND x.revision_id = $2 AND x.stage = 'LEAD' AND x.reviewer_id = $3 AND x.completed_at IS NULL`,
          [question.id, expectedRevisionId, auth.userId],
        );
        if (!assignment.rowCount)
          throw new ApiFailure(
            403,
            'REVIEW_SCOPE_FORBIDDEN',
            'This question is outside your assigned review scope.',
          );
      } else {
        if (!isAdmin(request.auth!))
          throw new ApiFailure(
            403,
            'ADMIN_REQUIRED',
            'Administrator access is required for final approval.',
          );
        if (question.author_id === request.auth!.userId)
          throw new ApiFailure(
            403,
            'SELF_REVIEW_FORBIDDEN',
            'Authors cannot approve their own questions.',
          );
        if (question.status !== 'PENDING_ADMIN')
          throw new ApiFailure(
            409,
            'REVIEW_STAGE_CLOSED',
            'This question is no longer waiting for administrator review.',
          );
        const ownLeadReview = await client.query(
          `SELECT 1 FROM review_actions WHERE question_id = $1 AND revision_id = $2 AND stage = 'LEAD' AND actor_id = $3`,
          [question.id, expectedRevisionId, request.auth!.userId],
        );
        if (ownLeadReview.rowCount)
          throw new ApiFailure(
            403,
            'SECOND_REVIEWER_REQUIRED',
            'You gave the lead review, so a different administrator must make the final decision.',
          );
      }

      const nextStatus =
        stage === 'LEAD'
          ? decision === 'APPROVE'
            ? 'PENDING_ADMIN'
            : decision === 'REQUEST_CHANGES'
              ? 'CHANGES_REQUESTED_LEAD'
              : 'REJECTED_LEAD'
          : decision === 'APPROVE'
            ? 'APPROVED'
            : decision === 'REQUEST_CHANGES'
              ? 'CHANGES_REQUESTED_ADMIN'
              : 'REJECTED_ADMIN';
      await client.query(
        `INSERT INTO review_actions (question_id, revision_id, stage, actor_id, decision, feedback)
         VALUES ($1, $2, $3::review_stage, $4, $5::review_decision, $6)`,
        [
          question.id,
          expectedRevisionId,
          stage,
          request.auth!.userId,
          decision,
          feedback?.trim() || null,
        ],
      );
      await client.query(
        'UPDATE review_assignments SET completed_at = now() WHERE question_id = $1 AND revision_id = $2 AND stage = $3 AND completed_at IS NULL',
        [question.id, expectedRevisionId, stage],
      );

      if (stage === 'ADMIN' && decision === 'APPROVE') {
        await client.query(
          `UPDATE questions SET status = 'APPROVED', published_revision_id = $1, updated_at = now() WHERE id = $2`,
          [expectedRevisionId, question.id],
        );
        await client.query(
          `INSERT INTO outbox_events (event_type, deduplication_key, aggregate_id, payload)
           VALUES ('QUESTION_APPROVED', $1, $2, $3::jsonb) ON CONFLICT (deduplication_key) DO NOTHING`,
          [
            `sheet-sync:${question.id}:${expectedRevisionId}`,
            question.id,
            JSON.stringify({
              questionId: question.id,
              revisionId: expectedRevisionId,
              round: question.round,
            }),
          ],
        );
      } else {
        await client.query(
          'UPDATE questions SET status = $1::question_status, updated_at = now() WHERE id = $2',
          [nextStatus, question.id],
        );
      }
      await recordAudit(
        client,
        request.auth!.userId,
        `${stage}_REVIEW_${decision}`,
        'QUESTION',
        question.id,
        { revisionId: expectedRevisionId, feedback: feedback?.trim() || null },
      );
      return {
        id: question.id,
        revisionId: expectedRevisionId,
        status: nextStatus,
      };
    });
    response.json({ data: result });
  } catch (error) {
    sendPersistenceError(
      response,
      error,
      'The review decision could not be recorded.',
    );
  }
}

async function resolveQuestionScope(
  client: import('pg').PoolClient,
  round: 'r0' | 'r1',
  domainSlug: string | undefined,
  subdomainSlug: string | undefined,
  questionType: QuestionContent['type'],
  durationSeconds: number,
  allowClosed = false,
  allowNotOpen = false,
) {
  const roundRow = await client.query<{
    id: string;
    allowed_types: string[];
    mcq_answer_modes: string[];
    min_duration_seconds: number;
    max_duration_seconds: number;
    open_at: Date | null;
    close_at: Date | null;
  }>(
    `SELECT id, allowed_types, mcq_answer_modes, min_duration_seconds, max_duration_seconds, open_at, close_at FROM rounds WHERE code = $1::question_round AND enabled FOR SHARE`,
    [round.toUpperCase()],
  );
  const domainRow = await client.query<{ id: string }>(
    `SELECT id FROM domains WHERE slug = $1 AND enabled`,
    [domainSlug],
  );
  if (!roundRow.rows[0] || !domainRow.rows[0])
    throw new ApiFailure(
      503,
      'CATALOG_NOT_READY',
      'Question rounds are not configured.',
    );
  const roundConfig = roundRow.rows[0];
  if (!roundConfig.allowed_types.includes(toDatabaseType(questionType)))
    throw new ApiFailure(
      422,
      'ROUND_TYPE_DISABLED',
      'This question type is not enabled for the selected round.',
    );
  if (
    durationSeconds < roundConfig.min_duration_seconds ||
    durationSeconds > roundConfig.max_duration_seconds
  ) {
    throw new ApiFailure(
      422,
      'DURATION_OUT_OF_RANGE',
      `Choose a duration between ${roundConfig.min_duration_seconds} and ${roundConfig.max_duration_seconds} seconds for this round.`,
    );
  }
  const now = Date.now();
  if (
    !allowNotOpen &&
    roundConfig.open_at &&
    roundConfig.open_at.getTime() > now
  )
    throw new ApiFailure(
      409,
      'ROUND_NOT_OPEN',
      'This round is not open for new questions yet.',
    );
  if (
    !allowClosed &&
    roundConfig.close_at &&
    roundConfig.close_at.getTime() <= now
  )
    throw new ApiFailure(
      409,
      'ROUND_CLOSED',
      'This round is closed to new questions.',
    );
  if (round === 'r0')
    return {
      roundId: roundRow.rows[0].id,
      domainId: domainRow.rows[0].id,
      subdomainId: null,
      mcqAnswerModes: roundConfig.mcq_answer_modes,
    };
  const subdomain = await client.query<{ id: string }>(
    `SELECT sd.id FROM subdomains sd JOIN round_subdomains rs ON rs.subdomain_id = sd.id
    WHERE rs.round_id = $1 AND sd.domain_id = $2 AND sd.slug = $3 AND sd.enabled`,
    [roundRow.rows[0].id, domainRow.rows[0].id, subdomainSlug],
  );
  if (!subdomain.rows[0])
    throw new ApiFailure(
      422,
      'INVALID_SUBDOMAIN',
      'Choose a subdomain enabled for Round 1 under the selected domain.',
    );
  return {
    roundId: roundRow.rows[0].id,
    domainId: domainRow.rows[0].id,
    subdomainId: subdomain.rows[0].id,
    mcqAnswerModes: roundConfig.mcq_answer_modes,
  };
}

async function writeRevision(
  client: import('pg').PoolClient,
  questionId: string,
  revisionNumber: number,
  content: QuestionContent,
  actorId: string,
  editSource: 'AUTHOR' | 'ADMIN_CORRECTION' = 'AUTHOR',
): Promise<string> {
  // Option rows have globally unique IDs, so each immutable revision needs fresh option IDs.
  // Keep the answer key and option records in sync with those new IDs.
  const revisionContent: QuestionContent =
    content.type === 'mcq'
      ? (() => {
          const idMap = new Map(
            content.options.map((option) => [option.id, randomUUID()]),
          );
          return {
            ...content,
            options: content.options.map((option) => ({
              ...option,
              id: idMap.get(option.id)!,
            })),
            correctOptionIds: content.correctOptionIds.map((id) =>
              idMap.get(id)!,
            ),
          };
        })()
      : content;
  const candidate = toCandidateQuestion(revisionContent);
  const privatePayload = toPrivatePayload(revisionContent);
  const revision = await client.query<{ id: string }>(
    `INSERT INTO question_revisions (question_id, revision_number, title, prompt_markdown, difficulty, duration_seconds, tags, candidate_payload, private_payload, editor_payload, edit_source, created_by)
     VALUES ($1, $2, $3, $4, $5::difficulty_level, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11, $12) RETURNING id`,
    [
      questionId,
      revisionNumber,
      revisionContent.title,
      revisionContent.prompt,
      revisionContent.difficulty,
      revisionContent.durationSeconds,
      revisionContent.tags,
      JSON.stringify(candidate),
      JSON.stringify(privatePayload),
      JSON.stringify(revisionContent),
      editSource,
      actorId,
    ],
  );
  const revisionId = revision.rows[0]!.id;
  if (revisionContent.type === 'mcq') {
    for (let i = 0; i < revisionContent.options.length; i += 1) {
      const option = revisionContent.options[i]!;
      await client.query(
        `INSERT INTO question_options (id, revision_id, ordinal, text_markdown, is_correct)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          option.id,
          revisionId,
          i + 1,
          option.text,
          revisionContent.correctOptionIds.includes(option.id),
        ],
      );
      if (option.image)
        await insertAttachment(
          client,
          revisionId,
          option.id,
          'OPTION',
          option.image,
        );
    }
  }
  if (revisionContent.image)
    await insertAttachment(
      client,
      revisionId,
      null,
      'QUESTION',
      revisionContent.image,
    );
  return revisionId;
}

async function insertAttachment(
  client: import('pg').PoolClient,
  revisionId: string,
  optionId: string | null,
  location: 'QUESTION' | 'OPTION',
  image: import('@gdg/shared').UploadedImage,
): Promise<void> {
  await client.query(
    `INSERT INTO attachments (revision_id, location, option_id, public_url, media_type, byte_size, alt_text)
     VALUES ($1, $2::attachment_location, $3, $4, $5, $6, $7)`,
    [
      revisionId,
      location,
      optionId,
      image.url,
      image.mediaType,
      image.byteSize,
      image.altText,
    ],
  );
}

export function toCandidateQuestion(
  content: QuestionContent,
): CandidateQuestion {
  const base = {
    title: content.title,
    prompt: content.prompt,
    durationSeconds: content.durationSeconds,
    ...(content.image
      ? {
          image: { url: content.image.url, altText: content.image.altText },
          imagePlacement: content.imagePlacement ?? 'after',
        }
      : {}),
    ...(content.codeBlock ? { codeBlock: content.codeBlock } : {}),
  };
  if (content.type === 'mcq')
    return candidateQuestionSchema.parse({
      ...base,
      type: 'mcq',
      answerMode: content.answerMode,
      options: content.options.map((option) => ({
        id: option.id,
        text: option.text,
        ...(option.image
          ? {
              image: { url: option.image.url, altText: option.image.altText },
              imagePlacement: option.imagePlacement ?? 'after',
            }
          : {}),
      })),
    });
  if (content.type === 'coding')
    return candidateQuestionSchema.parse({
      ...base,
      type: 'coding',
      language: content.language,
      constraints: content.constraints,
      sampleInput: content.sampleInput,
      sampleOutput: content.sampleOutput,
    });
  return candidateQuestionSchema.parse({ ...base, type: 'written' });
}

function toPrivatePayload(content: QuestionContent): Record<string, unknown> {
  if (content.type === 'mcq')
    return {
      answerMode: content.answerMode,
      correctOptionIds: content.correctOptionIds,
      explanation: content.explanation,
      source: content.source ?? null,
    };
  if (content.type === 'coding')
    return {
      referenceSolution: content.referenceSolution,
      rubric: content.rubric,
      source: content.source ?? null,
    };
  return { rubric: content.rubric, source: content.source ?? null };
}

async function enforcePolicy(
  client: import('pg').PoolClient,
  question: {
    id: string;
    author_id: string;
    round_id: string;
    round: string;
    domain_id: string;
    subdomain_id: string | null;
    current_revision_id: string | null;
  },
  auth: AuthContext,
  allowAdminException = false,
): Promise<{ lateWarning: boolean; lateExceptionRequired: boolean }> {
  const roundSchedule = await client.query<{
    enabled: boolean;
    open_at: Date | null;
    close_at: Date | null;
    min_duration_seconds: number;
    max_duration_seconds: number;
  }>(
    `SELECT enabled, open_at, close_at, min_duration_seconds, max_duration_seconds FROM rounds WHERE id = $1 FOR SHARE`,
    [question.round_id],
  );
  const schedule = roundSchedule.rows[0];
  if (!schedule?.enabled)
    throw new ApiFailure(
      409,
      'ROUND_DISABLED',
      'This round is disabled. Contact an administrator.',
    );
  if (schedule.open_at && schedule.open_at.getTime() > Date.now())
    throw new ApiFailure(
      409,
      'SUBMISSIONS_NOT_OPEN',
      'The round has not opened yet.',
    );
  if (schedule.close_at && schedule.close_at.getTime() <= Date.now())
    throw new ApiFailure(
      409,
      'ROUND_CLOSED',
      'The round-wide submission schedule has ended.',
    );
  const currentDuration = await client.query<{ duration_seconds: number }>(
    `SELECT duration_seconds FROM question_revisions WHERE id = $1`,
    [question.current_revision_id],
  );
  const duration = currentDuration.rows[0]?.duration_seconds;
  if (
    duration === undefined ||
    duration < schedule.min_duration_seconds ||
    duration > schedule.max_duration_seconds
  ) {
    throw new ApiFailure(
      422,
      'DURATION_OUT_OF_RANGE',
      `The current revision must use a duration between ${schedule.min_duration_seconds} and ${schedule.max_duration_seconds} seconds before submission.`,
    );
  }
  const policy = await client.query<{
    opens_at: Date | null;
    deadline: Date | null;
    late_submission_rule: string;
    revision_after_deadline_rule: string;
  }>(
    `SELECT p.opens_at, p.deadline, p.late_submission_rule, p.revision_after_deadline_rule FROM contribution_policies p
     JOIN users author ON author.id = $4
     WHERE p.enabled AND p.round_id = $1 AND (
       (p.scope_type = 'SUBDOMAIN' AND p.subdomain_id = $2) OR
       (p.scope_type = 'DOMAIN' AND p.domain_id = $3) OR
       (p.scope_type = 'COHORT' AND p.cohort_key = author.cohort_key AND author.cohort_key IS NOT NULL) OR
       (p.scope_type = 'ROUND' AND p.domain_id IS NULL AND p.subdomain_id IS NULL)
     )
     ORDER BY CASE p.scope_type WHEN 'SUBDOMAIN' THEN 1 WHEN 'COHORT' THEN 2 WHEN 'DOMAIN' THEN 3 ELSE 4 END LIMIT 1`,
    [
      question.round_id,
      question.subdomain_id,
      question.domain_id,
      question.author_id,
    ],
  );
  const effective = policy.rows[0];
  if (!effective)
    throw new ApiFailure(
      409,
      'POLICY_NOT_CONFIGURED',
      'An administrator must configure a contribution policy before submissions can open.',
    );
  const now = Date.now();
  if (effective.opens_at && effective.opens_at.getTime() > now)
    throw new ApiFailure(
      409,
      'SUBMISSIONS_NOT_OPEN',
      'The contribution window has not opened yet.',
    );
  const isLate = Boolean(
    effective.deadline && effective.deadline.getTime() <= now,
  );
  const canAuthorizeException =
    isAdmin(auth) ||
    (await canLeadAdministerQuestion(
      client,
      auth,
      question.round,
      question.domain_id,
      question.subdomain_id,
    ));
  if (
    isLate &&
    effective.late_submission_rule === 'ADMIN_EXCEPTION' &&
    (!allowAdminException || !canAuthorizeException)
  ) {
    throw new ApiFailure(
      409,
      'ADMIN_EXCEPTION_REQUIRED',
      'An administrator must authorize a late submission.',
    );
  }
  if (isLate && effective.late_submission_rule === 'CLOSE')
    throw new ApiFailure(
      409,
      'SUBMISSION_DEADLINE_PASSED',
      'The submission deadline has passed.',
    );
  let revisionRequiresException = false;
  if (isLate && effective.revision_after_deadline_rule === 'ADMIN_EXCEPTION') {
    const revision = question.current_revision_id
      ? await client.query<{ revision_number: number; created_at: Date }>(
          'SELECT revision_number, created_at FROM question_revisions WHERE id = $1',
          [question.current_revision_id],
        )
      : null;
    if (
      effective.deadline &&
      revision?.rows[0] &&
      revision.rows[0].revision_number > 1 &&
      revision.rows[0].created_at.getTime() >= effective.deadline.getTime()
    ) {
      revisionRequiresException = true;
      if (!allowAdminException || !canAuthorizeException)
        throw new ApiFailure(
          409,
          'REVISION_EXCEPTION_REQUIRED',
          'An administrator must authorize a revision after the deadline.',
        );
    }
  }
  return {
    lateWarning: isLate && effective.late_submission_rule === 'WARN',
    lateExceptionRequired:
      isLate &&
      (effective.late_submission_rule === 'ADMIN_EXCEPTION' ||
        revisionRequiresException),
  };
}

async function routeToLeadReview(
  client: import('pg').PoolClient,
  question: {
    id: string;
    author_id: string;
    round: string;
    domain_id: string;
    subdomain_id: string | null;
    current_revision_id: string | null;
  },
  auth: AuthContext,
  auditAction: string,
  details: Record<string, unknown>,
) {
  const leads = await client.query<{ user_id: string }>(
    `SELECT DISTINCT ra.user_id FROM role_assignments ra
     JOIN users u ON u.id = ra.user_id AND u.enabled = true
     WHERE (EXISTS (SELECT 1 FROM membership_allowlist al WHERE al.email = u.email_normalized AND al.enabled = true)
       OR split_part(u.email_normalized, '@', 2) = ANY($5::text[]))
       AND ra.role = 'DOMAIN_LEAD' AND
       (($1 = 'R0' AND ra.scope = 'R0_GENERAL' AND ra.domain_id = $2) OR ($1 = 'R1' AND ra.scope = 'R1_SUBDOMAIN' AND ra.subdomain_id = $3))
       AND ra.user_id <> $4
       AND ra.user_id IS DISTINCT FROM (SELECT created_by FROM question_revisions WHERE id = $6)`,
    [
      question.round,
      question.domain_id,
      question.subdomain_id,
      question.author_id,
      allowedEmailDomains(),
      question.current_revision_id,
    ],
  );
  await client.query(
    `UPDATE questions SET status = 'PENDING_LEAD', updated_at = now() WHERE id = $1`,
    [question.id],
  );
  for (const lead of leads.rows)
    await client.query(
      `INSERT INTO review_assignments (question_id, revision_id, stage, reviewer_id, scope, subdomain_id)
     VALUES ($1, $2, 'LEAD', $3, $4::review_scope, $5) ON CONFLICT DO NOTHING`,
      [
        question.id,
        question.current_revision_id,
        lead.user_id,
        question.round === 'R0' ? 'R0_GENERAL' : 'R1_SUBDOMAIN',
        question.subdomain_id,
      ],
    );
  await recordAudit(client, auth.userId, auditAction, 'QUESTION', question.id, {
    revisionId: question.current_revision_id,
    eligibleLeadCount: leads.rowCount ?? 0,
    routingIssue: leads.rowCount === 0,
    ...details,
  });
  return {
    id: question.id,
    status: 'PENDING_LEAD',
    eligibleLeadCount: leads.rowCount ?? 0,
    routingIssue: leads.rowCount === 0,
    ...details,
  };
}

async function getReadableQuestion(
  id: string,
  auth: AuthContext,
): Promise<{
  id: string;
  author_id: string;
  round: string;
  type: string;
  status: string;
  version: number;
  domain_slug: string;
  domain_id: string;
  subdomain_id: string | null;
  current_revision_id: string | null;
  published_revision_id: string | null;
  subdomain: string | null;
  candidate_payload: unknown;
  private_payload: unknown;
  editor_payload: unknown;
  difficulty: string;
  duration_seconds: number;
  tags: string[];
  edit_source: string;
} | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const result = await query<{
    id: string;
    author_id: string;
    round: string;
    type: string;
    status: string;
    version: number;
    domain_slug: string;
    domain_id: string;
    subdomain_id: string | null;
    current_revision_id: string | null;
    published_revision_id: string | null;
    subdomain: string | null;
    candidate_payload: unknown;
    private_payload: unknown;
    editor_payload: unknown;
    difficulty: string;
    duration_seconds: number;
    tags: string[];
    edit_source: string;
  }>(
    `SELECT q.id, q.author_id, rd.code AS round, q.type, q.status, q.version, q.domain_id, q.subdomain_id, d.slug AS domain_slug, q.current_revision_id, q.published_revision_id,
       sd.slug AS subdomain, r.candidate_payload, r.private_payload, r.editor_payload,
       r.difficulty::text AS difficulty, r.duration_seconds, r.tags, r.edit_source
     FROM questions q JOIN rounds rd ON rd.id = q.round_id
     JOIN domains d ON d.id = q.domain_id
     LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
     JOIN question_revisions r ON r.id = q.current_revision_id
     WHERE q.id = $1 AND q.deleted_at IS NULL
       AND (q.status NOT IN ('DRAFT', 'CHANGES_REQUESTED_LEAD', 'CHANGES_REQUESTED_ADMIN') OR q.author_id = $2)
       AND (
       q.author_id = $2 OR $3::boolean OR EXISTS (
         SELECT 1 FROM review_assignments x JOIN role_assignments ra
           ON ra.user_id = x.reviewer_id AND ra.role = 'DOMAIN_LEAD' AND ra.scope = x.scope
               AND ((x.scope = 'R0_GENERAL' AND ra.domain_id = q.domain_id) OR (x.scope = 'R1_SUBDOMAIN' AND ra.subdomain_id = x.subdomain_id))
         WHERE x.question_id = q.id AND x.revision_id = q.current_revision_id AND x.reviewer_id = $2
           AND x.stage = 'LEAD' AND x.completed_at IS NULL
       )
     )`,
    [id, auth.userId, isAdmin(auth)],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (
    row.author_id === auth.userId &&
    !canAccessQuestionScope(
      auth,
      row.round as 'R0' | 'R1',
      row.domain_id,
      row.subdomain_id,
    )
  )
    return null;
  if (
    questionContentSchema.safeParse(row.editor_payload).success ||
    !row.current_revision_id
  )
    return row;

  // Older revisions predate editor_payload. Rebuild an editable payload from the
  // candidate/private payloads and normalized option/attachment rows.
  const candidateResult = candidateQuestionSchema.safeParse(
    row.candidate_payload,
  );
  if (!candidateResult.success) return row;
  const candidate = candidateResult.data;
  const privatePayload =
    row.private_payload && typeof row.private_payload === 'object'
      ? (row.private_payload as Record<string, unknown>)
      : {};
  const attachments = await query<{
    location: 'QUESTION' | 'OPTION';
    option_id: string | null;
    public_url: string;
    media_type: UploadedImage['mediaType'];
    byte_size: number;
    alt_text: string;
  }>(
    'SELECT location, option_id, public_url, media_type, byte_size, alt_text FROM attachments WHERE revision_id = $1',
    [row.current_revision_id],
  );
  const imageFor = (
    attachment: (typeof attachments.rows)[number] | undefined,
  ): UploadedImage | undefined =>
    attachment
      ? {
          url: attachment.public_url,
          mediaType: attachment.media_type,
          byteSize: attachment.byte_size,
          altText: attachment.alt_text,
        }
      : undefined;
  const questionImage = imageFor(
    attachments.rows.find((item) => item.location === 'QUESTION'),
  );
  const base = {
    title: candidate.title,
    prompt: candidate.prompt,
    difficulty: row.difficulty as QuestionContent['difficulty'],
    durationSeconds: row.duration_seconds,
    tags: row.tags,
    ...(typeof privatePayload.source === 'string' && privatePayload.source
      ? { source: privatePayload.source }
      : {}),
    ...(questionImage
      ? {
          image: questionImage,
          imagePlacement: candidate.imagePlacement ?? 'after',
        }
      : {}),
    ...(candidate.codeBlock ? { codeBlock: candidate.codeBlock } : {}),
  };
  let recovered: unknown;
  if (candidate.type === 'mcq') {
    const options = await query<{
      id: string;
      text_markdown: string;
      is_correct: boolean;
    }>(
      'SELECT id, text_markdown, is_correct FROM question_options WHERE revision_id = $1 ORDER BY ordinal',
      [row.current_revision_id],
    );
    const correctOptionIds = options.rows
      .filter((option) => option.is_correct)
      .map((option) => option.id);
    const answerMode =
      privatePayload.answerMode === 'multiple' ||
      candidate.answerMode === 'multiple' ||
      correctOptionIds.length > 1
        ? 'multiple'
        : 'single';
    recovered = {
      ...base,
      type: 'mcq',
      answerMode,
      options: options.rows.map((option) => {
        const candidateOption = candidate.options.find(
          (item) => item.id === option.id,
        );
        const attachment = attachments.rows.find(
          (item) => item.location === 'OPTION' && item.option_id === option.id,
        );
        const image = imageFor(attachment);
        return {
          id: option.id,
          text: option.text_markdown,
          ...(image
            ? {
                image,
                imagePlacement: candidateOption?.imagePlacement ?? 'after',
              }
            : {}),
        };
      }),
      correctOptionIds,
      explanation:
        typeof privatePayload.explanation === 'string'
          ? privatePayload.explanation
          : '',
    };
  } else if (candidate.type === 'coding') {
    recovered = {
      ...base,
      type: 'coding',
      language: candidate.language,
      constraints: candidate.constraints,
      sampleInput: candidate.sampleInput,
      sampleOutput: candidate.sampleOutput,
      referenceSolution:
        typeof privatePayload.referenceSolution === 'string'
          ? privatePayload.referenceSolution
          : '',
      rubric:
        typeof privatePayload.rubric === 'string' ? privatePayload.rubric : '',
    };
  } else {
    recovered = {
      ...base,
      type: 'written',
      rubric:
        typeof privatePayload.rubric === 'string' ? privatePayload.rubric : '',
    };
  }
  const parsedContent = questionContentSchema.safeParse(recovered);
  if (parsedContent.success) {
    row.editor_payload = parsedContent.data;
    row.candidate_payload = toCandidateQuestion(parsedContent.data);
  }
  return row;
}

async function recordAudit(
  client: import('pg').PoolClient,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  summary: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (actor_id, action, entity_type, entity_id, summary) VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [actorId, action, entityType, entityId, JSON.stringify(summary)],
  );
}

function parseCandidate(value: unknown): CandidateQuestion {
  return candidateQuestionSchema.parse(value);
}
function isAdmin(auth: AuthContext): boolean {
  return auth.roles.some(
    (role) => role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD',
  );
}
function catalogAccessIsUnrestricted(auth: AuthContext): boolean {
  return isAdmin(auth);
}
function hasAssignedQuestionScope(auth: AuthContext): boolean {
  return auth.roles.some(
    (role) =>
      ['MEMBER', 'DOMAIN_LEAD'].includes(role.role) &&
      role.domainId !== null &&
      ((role.scope === 'R0_GENERAL' && role.subdomainId === null) ||
        (role.scope === 'R1_SUBDOMAIN' && role.subdomainId !== null)),
  );
}
function canAccessQuestionScope(
  auth: AuthContext,
  round: 'R0' | 'R1',
  domainId: string,
  subdomainId: string | null,
): boolean {
  if (catalogAccessIsUnrestricted(auth)) return true;
  const requiredScope = round === 'R0' ? 'R0_GENERAL' : 'R1_SUBDOMAIN';
  return auth.roles.some(
    (role) =>
      ['MEMBER', 'DOMAIN_LEAD'].includes(role.role) &&
      role.scope === requiredScope &&
      role.domainId === domainId &&
      (round === 'R0'
        ? subdomainId === null
        : role.subdomainId === subdomainId && subdomainId !== null),
  );
}
async function canLeadAdministerQuestion(
  client: import('pg').PoolClient,
  auth: AuthContext,
  round: string,
  domainId: string,
  subdomainId: string | null,
): Promise<boolean> {
  const lead = await client.query(
    `SELECT 1 FROM role_assignments WHERE user_id = $1 AND role = 'DOMAIN_LEAD' AND (($2 = 'R0' AND scope = 'R0_GENERAL' AND domain_id = $3) OR ($2 = 'R1' AND scope = 'R1_SUBDOMAIN' AND subdomain_id = $4)) LIMIT 1`,
    [auth.userId, round, domainId, subdomainId],
  );
  return Boolean(lead.rowCount);
}
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}
function toDatabaseType(
  type: QuestionContent['type'],
): 'MCQ' | 'CODING' | 'WRITTEN' {
  return type.toUpperCase() as 'MCQ' | 'CODING' | 'WRITTEN';
}
function toFormRound(round: string): 'r0' | 'r1' {
  return round.toLowerCase() as 'r0' | 'r1';
}

function validationError(response: Response, error: z.ZodError): void {
  response.status(422).json({
    error: {
      code: 'VALIDATION_FAILED',
      message: 'Correct the highlighted question fields.',
      fields: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    },
  });
}
function sendError(
  response: Response,
  status: number,
  code: string,
  message: string,
): void {
  response.status(status).json({ error: { code, message } });
}
function sendPersistenceError(
  response: Response,
  error: unknown,
  message: string,
): void {
  if (error instanceof ApiFailure)
    return sendError(response, error.status, error.code, error.message);
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  )
    return sendError(
      response,
      409,
      'QUESTION_CONFLICT',
      'A conflicting revision or review action already exists. Refresh and try again.',
    );
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23514'
  )
    return sendError(
      response,
      422,
      'QUESTION_CONSTRAINT_FAILED',
      'The question does not meet the required structure.',
    );
  sendError(response, 503, 'QUESTION_STORAGE_UNAVAILABLE', message);
}
class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
