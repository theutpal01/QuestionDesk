import { Router, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { databasePool, inTransaction, query } from './db.js';
import { allowedEmailDomains, requireAuth, type AuthContext } from './auth.js';
import {
  syncRecruitmentWorkbook,
  testSheetsConnection,
} from './sheets-worker.js';
import { loadRecruitmentMcqExport } from './recruitment-export-data.js';
import { promptWithCode, recruitmentMcqXlsx, type RecruitmentMcqExport } from '@gdg/shared';
import { randomUUID } from 'node:crypto';
import { eligibleDomainLeadExists } from './review-visibility.js';
import {
  loadRecruitmentImportSelection,
  validateRecruitmentBatchPayload,
} from './recruitment-import-data.js';
import {
  canonicalJson,
  payloadDigest,
  recruitmentIntegrationConfigured,
  recruitmentIntegrationEnabled,
} from './recruitment-sync-worker.js';

const router = Router();
router.use(requireAuth);
const adminOnly: RequestHandler = (request, response, next) => {
  if (
    !request.auth?.roles.some(
      (assignment) =>
        assignment.role === 'ADMIN' || assignment.role === 'COMMUNITY_LEAD',
    )
  ) {
    response.status(403).json({
      error: {
        code: 'ADMIN_REQUIRED',
        message: 'Administrator access is required.',
      },
    });
    return;
  }
  next();
};
router.use(adminOnly);

router.get('/recruitment/export.xlsx', async (_request, response) => {
  try {
    const [taxonomy, questions, options] = await Promise.all([
      query<{ id: string; name: string; category: string }>(
        `SELECT id, name, category FROM domains WHERE enabled ORDER BY name`,
      ),
      query<{
        id: string;
        revision_id: string;
        round: string;
        domain_id: string;
        domain_name: string;
        domain_category: string;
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
           d.name AS domain_name, d.category AS domain_category, sd.id AS subdomain_id,
           sd.name AS subdomain_name, r.title, r.prompt_markdown, r.duration_seconds,
           r.difficulty::text AS difficulty, r.candidate_payload, r.private_payload,
           image.public_url AS image_url
         FROM questions q
         JOIN rounds rd ON rd.id = q.round_id
         JOIN domains d ON d.id = q.domain_id
         LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
         JOIN question_revisions r ON r.id = q.published_revision_id
         LEFT JOIN attachments image ON image.revision_id = r.id AND image.location = 'QUESTION'
         WHERE q.status = 'APPROVED' AND q.deleted_at IS NULL
           AND q.published_revision_id = q.current_revision_id
           AND r.candidate_payload->>'type' = 'mcq'
         ORDER BY rd.code, d.name, sd.name NULLS FIRST, r.created_at, q.id`,
      ),
      query<{
        id: string;
        revision_id: string;
        question_id: string;
        ordinal: number;
        value: string;
        is_correct: boolean;
        image_url: string | null;
      }>(
        `SELECT o.id, o.revision_id, r.question_id, o.ordinal,
           o.text_markdown AS value, o.is_correct, image.public_url AS image_url
         FROM question_options o JOIN question_revisions r ON r.id = o.revision_id
         JOIN questions q ON q.published_revision_id = r.id
         LEFT JOIN attachments image ON image.revision_id = r.id AND image.option_id = o.id AND image.location = 'OPTION'
         WHERE q.status = 'APPROVED' AND q.deleted_at IS NULL
           AND q.published_revision_id = q.current_revision_id
           AND r.candidate_payload->>'type' = 'mcq'
         ORDER BY r.question_id, o.ordinal`,
      ),
    ]);
    const groups = new Map<string, RecruitmentMcqExport['tests'][number]>();
    const exportedQuestions: RecruitmentMcqExport['questions'] = questions.rows.map((row) => {
      const testKey = `${row.round}:${row.domain_id}:${row.subdomain_id ?? 'general'}`;
      const group = groups.get(testKey) ?? {
        sourceKey: testKey,
        name: `${row.round} ${row.domain_name}${row.subdomain_name ? ` - ${row.subdomain_name}` : ''}`,
        round: row.round,
        domainId: row.domain_id,
        domainName: row.domain_name,
        subdomainId: row.subdomain_id ?? '',
        subdomainName: row.subdomain_name ?? '',
        questionCount: 0,
      };
      group.questionCount += 1;
      groups.set(testKey, group);
      const candidate = row.candidate_payload;
      const privatePayload = row.private_payload;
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
        imageUrl: row.image_url ?? (typeof (candidate.image as Record<string, unknown> | undefined)?.url === 'string' ? (candidate.image as Record<string, unknown>).url as string : ''),
      };
    });
    const data: RecruitmentMcqExport = {
      domains: taxonomy.rows,
      subdomains: (await query<{ id: string; name: string; domain_id: string; domain_name: string }>(
        `SELECT sd.id, sd.name, sd.domain_id, d.name AS domain_name
         FROM subdomains sd JOIN domains d ON d.id = sd.domain_id
         WHERE sd.enabled AND d.enabled ORDER BY d.name, sd.name`,
      )).rows.map((row) => ({ id: row.id, name: row.name, domainId: row.domain_id, domainName: row.domain_name })),
      tests: [...groups.values()],
      questions: exportedQuestions,
      options: options.rows.map((option) => ({
        questionId: option.question_id,
        optionId: option.id,
        ordinal: option.ordinal,
        value: option.value,
        isCorrect: option.is_correct,
        imageUrl: option.image_url ?? '',
      })),
    };
    const workbook = recruitmentMcqXlsx(data);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', 'attachment; filename="recruitment-portal-mcq-import.xlsx"');
    response.send(Buffer.from(workbook));
  } catch (error) {
    console.error('Recruitment MCQ workbook export failed', error);
    response.status(503).json({ error: { code: 'RECRUITMENT_EXPORT_UNAVAILABLE', message: 'The Recruitment Portal workbook could not be generated.' } });
  }
});

router.get('/dashboard', async (_request, response) => {
  try {
    const [
      counts,
      routing,
      sync,
      contributors,
      submitted,
      leadApproved,
      fullyApproved,
      breakdown,
      recentActivity,
    ] = await Promise.all([
      query(
        `SELECT status::text AS status, count(*)::int AS count FROM questions WHERE deleted_at IS NULL GROUP BY status`,
      ),
      query(
        `SELECT count(*)::int AS count FROM questions q JOIN rounds rd ON rd.id = q.round_id
        WHERE q.deleted_at IS NULL AND q.status = 'PENDING_LEAD' AND NOT ${eligibleDomainLeadExists('$1')}`,
        [allowedEmailDomains()],
      ),
      query(
        `SELECT count(*)::int AS count FROM sheet_sync_jobs WHERE status = 'FAILED'`,
      ),
      query(
        `SELECT count(DISTINCT author_id)::int AS count FROM questions WHERE deleted_at IS NULL`,
      ),
      query(`SELECT count(DISTINCT q.id)::int AS count FROM questions q WHERE q.deleted_at IS NULL AND EXISTS (
        SELECT 1 FROM audit_events e WHERE e.entity_type = 'QUESTION' AND e.entity_id = q.id
          AND e.action IN ('QUESTION_SUBMITTED', 'ADMIN_LATE_SUBMISSION_EXCEPTION', 'APPROVED_QUESTION_EDITED') AND e.summary->>'revisionId' = q.current_revision_id::text
      )`),
      query(`SELECT count(DISTINCT q.id)::int AS count FROM questions q WHERE q.deleted_at IS NULL AND (q.status = 'APPROVED' OR EXISTS (
        SELECT 1 FROM review_actions a WHERE a.question_id = q.id AND a.revision_id = q.current_revision_id AND a.stage = 'LEAD' AND a.decision = 'APPROVE'
      ))`),
      query(
        `SELECT count(*)::int AS count FROM questions q WHERE q.deleted_at IS NULL AND q.status = 'APPROVED' AND q.published_revision_id = q.current_revision_id`,
      ),
      query(`SELECT rd.code AS round, COALESCE(d.name, 'General / no domain') AS domain, count(*)::int AS count
        FROM questions q JOIN rounds rd ON rd.id = q.round_id LEFT JOIN domains d ON d.id = q.domain_id
        WHERE q.deleted_at IS NULL GROUP BY rd.code, d.name ORDER BY rd.code, d.name`),
      query(`SELECT e.action, e.entity_type, e.entity_id, e.summary, e.created_at, u.email AS actor_email
        FROM audit_events e LEFT JOIN users u ON u.id = e.actor_id ORDER BY e.created_at DESC LIMIT 10`),
    ]);
    response.json({
      data: {
        questionCounts: counts.rows,
        questionsWithoutLead: routing.rows[0]?.count ?? 0,
        failedSheetJobs: sync.rows[0]?.count ?? 0,
        uniqueContributors: contributors.rows[0]?.count ?? 0,
        submittedCount: submitted.rows[0]?.count ?? 0,
        leadApprovedCount: leadApproved.rows[0]?.count ?? 0,
        fullyApprovedCount: fullyApproved.rows[0]?.count ?? 0,
        roundDomainCounts: breakdown.rows,
        recentActivity: recentActivity.rows,
      },
    });
  } catch {
    response.status(503).json({
      error: {
        code: 'ADMIN_DASHBOARD_UNAVAILABLE',
        message: 'The administrator dashboard could not be loaded.',
      },
    });
  }
});

router.get('/allowlist', async (_request, response) => {
  try {
    const result = await query(
      `SELECT al.email, al.enabled, al.created_at, u.display_name AS approved_by_name FROM membership_allowlist al LEFT JOIN users u ON u.id = al.approved_by ORDER BY al.email`,
    );
    response.json({
      data: { entries: result.rows, allowedDomains: allowedEmailDomains() },
    });
  } catch {
    response.status(503).json({
      error: {
        code: 'ALLOWLIST_UNAVAILABLE',
        message: 'The allowlist could not be loaded.',
      },
    });
  }
});

router.post('/allowlist', async (request, response) => {
  const parsed = z
    .object({ email: z.string().email().max(320) })
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  const email = parsed.data.email.trim().toLowerCase();
  try {
    await inTransaction(async (client) => {
      await client.query(
        `INSERT INTO membership_allowlist (email, enabled, approved_by) VALUES ($1, true, $2)
         ON CONFLICT (email) DO UPDATE SET enabled = true, approved_by = EXCLUDED.approved_by`,
        [email, request.auth!.userId],
      );
      await audit(
        client,
        request.auth!,
        'ALLOWLIST_ENABLED',
        'ALLOWLIST',
        null,
        { email },
      );
    });
    response.status(201).json({ data: { email, enabled: true } });
  } catch {
    response.status(503).json({
      error: {
        code: 'ALLOWLIST_UPDATE_FAILED',
        message: 'The allowlist entry could not be saved.',
      },
    });
  }
});

router.post('/allowlist/bulk', async (request, response) => {
  const parsed = z
    .object({
      emails: z
        .array(z.string().trim().email().max(320))
        .min(1)
        .max(500),
    })
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  const emails = [...new Set(parsed.data.emails.map((email) => email.toLowerCase()))];
  try {
    const approved = await inTransaction(async (client) => {
      const saved = await client.query<{ email: string }>(
        `INSERT INTO membership_allowlist (email, enabled, approved_by)
         SELECT input.email, true, $2 FROM unnest($1::text[]) AS input(email)
         ON CONFLICT (email) DO UPDATE
           SET enabled = true, approved_by = EXCLUDED.approved_by
         RETURNING email`,
        [emails, request.auth!.userId],
      );
      for (const row of saved.rows) {
        await audit(
          client,
          request.auth!,
          'ALLOWLIST_ENABLED',
          'ALLOWLIST',
          null,
          { email: row.email, bulk: true },
        );
      }
      return saved.rows.map((row) => row.email);
    });
    response.status(201).json({ data: { approved, count: approved.length } });
  } catch {
    response.status(503).json({
      error: {
        code: 'ALLOWLIST_BULK_UPDATE_FAILED',
        message: 'The account approvals could not be saved.',
      },
    });
  }
});

router.patch('/allowlist/:email', async (request, response) => {
  const parsed = z.object({ enabled: z.boolean() }).safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  const email = decodeURIComponent(request.params.email!).trim().toLowerCase();
  if (!z.string().email().safeParse(email).success)
    return sendError(
      response,
      422,
      'INVALID_EMAIL',
      'Provide a valid email address.',
    );
  if (!parsed.data.enabled && email === request.auth!.email)
    return sendError(
      response,
      409,
      'SELF_ALLOWLIST_DISABLE',
      'Sign in with another administrator before disabling your account.',
    );
  try {
    const result = await inTransaction(async (client) => {
      const updated = await client.query(
        'UPDATE membership_allowlist SET enabled = $1 WHERE email = $2 RETURNING email, enabled',
        [parsed.data.enabled, email],
      );
      if (!updated.rowCount)
        throw new AdminFailure(
          404,
          'ALLOWLIST_NOT_FOUND',
          'Allowlist entry not found.',
        );
      await audit(
        client,
        request.auth!,
        parsed.data.enabled ? 'ALLOWLIST_ENABLED' : 'ALLOWLIST_DISABLED',
        'ALLOWLIST',
        null,
        { email },
      );
      return updated.rows[0];
    });
    response.json({ data: result });
  } catch (error) {
    sendAdminFailure(
      response,
      error,
      'The allowlist entry could not be updated.',
    );
  }
});

router.get('/taxonomy', async (_request, response) => {
  try {
    const result =
      await query(`SELECT d.id AS domain_id, d.slug AS domain_slug, d.name AS domain_name, d.category,
      d.enabled AS domain_enabled, d.sort_order AS domain_sort_order, s.id AS subdomain_id, s.slug AS subdomain_slug,
      s.name AS subdomain_name, s.enabled AS subdomain_enabled, s.sort_order AS subdomain_sort_order
      FROM domains d LEFT JOIN subdomains s ON s.domain_id = d.id ORDER BY d.sort_order, d.name, s.sort_order, s.name`);
    response.json({ data: result.rows });
  } catch {
    response.status(503).json({
      error: {
        code: 'TAXONOMY_UNAVAILABLE',
        message: 'The question taxonomy could not be loaded.',
      },
    });
  }
});

router.post('/taxonomy/domains', async (request, response) => {
  const parsed = z
    .object({
      slug: z
        .string()
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .max(80),
      name: z.string().trim().min(2).max(120),
      category: z.enum(['TECHNICAL', 'DESIGN', 'MANAGEMENT']),
      sortOrder: z.number().int().min(0).max(10000).default(0),
    })
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  try {
    const data = await inTransaction(async (client) => {
      const created = await client.query(
        `INSERT INTO domains (slug, name, category, sort_order) VALUES ($1, $2, $3, $4) RETURNING id, slug, name, category, enabled, sort_order`,
        [
          parsed.data.slug,
          parsed.data.name,
          parsed.data.category,
          parsed.data.sortOrder,
        ],
      );
      await audit(
        client,
        request.auth!,
        'TAXONOMY_DOMAIN_CREATED',
        'DOMAIN',
        created.rows[0].id,
        { slug: parsed.data.slug, category: parsed.data.category },
      );
      return created.rows[0];
    });
    response.status(201).json({ data });
  } catch (error) {
    sendAdminFailure(response, error, 'The domain could not be created.');
  }
});

router.patch('/taxonomy/domains/:id', async (request, response) => {
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(120).optional(),
      enabled: z.boolean().optional(),
      sortOrder: z.number().int().min(0).max(10000).optional(),
    })
    .refine((value) => Object.keys(value).length > 0)
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  try {
    const data = await inTransaction(async (client) => {
      const updated = await client.query(
        `UPDATE domains SET name = COALESCE($2, name), enabled = COALESCE($3, enabled), sort_order = COALESCE($4, sort_order) WHERE id = $1 RETURNING id, slug, name, category, enabled, sort_order`,
        [
          request.params.id,
          parsed.data.name ?? null,
          parsed.data.enabled ?? null,
          parsed.data.sortOrder ?? null,
        ],
      );
      if (!updated.rowCount)
        throw new AdminFailure(404, 'DOMAIN_NOT_FOUND', 'Domain not found.');
      await audit(
        client,
        request.auth!,
        'TAXONOMY_DOMAIN_UPDATED',
        'DOMAIN',
        request.params.id!,
        parsed.data,
      );
      return updated.rows[0];
    });
    response.json({ data });
  } catch (error) {
    sendAdminFailure(response, error, 'The domain could not be updated.');
  }
});

router.post('/taxonomy/subdomains', async (request, response) => {
  const parsed = z
    .object({
      domainSlug: z.string().min(1),
      slug: z
        .string()
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .max(80),
      name: z.string().trim().min(2).max(120),
      sortOrder: z.number().int().min(0).max(10000).default(0),
    })
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  try {
    const data = await inTransaction(async (client) => {
      const created = await client.query(
        `INSERT INTO subdomains (domain_id, slug, name, sort_order)
        SELECT id, $2, $3, $4 FROM domains WHERE slug = $1 AND enabled
        RETURNING id, domain_id, slug, name, enabled, sort_order`,
        [
          parsed.data.domainSlug,
          parsed.data.slug,
          parsed.data.name,
          parsed.data.sortOrder,
        ],
      );
      if (!created.rowCount)
        throw new AdminFailure(
          422,
          'DOMAIN_REQUIRED',
          'Choose an enabled domain.',
        );
      await audit(
        client,
        request.auth!,
        'TAXONOMY_SUBDOMAIN_CREATED',
        'SUBDOMAIN',
        created.rows[0].id,
        { domainSlug: parsed.data.domainSlug, slug: parsed.data.slug },
      );
      return created.rows[0];
    });
    response.status(201).json({ data });
  } catch (error) {
    sendAdminFailure(response, error, 'The subdomain could not be created.');
  }
});

router.patch('/taxonomy/subdomains/:id', async (request, response) => {
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(120).optional(),
      enabled: z.boolean().optional(),
      sortOrder: z.number().int().min(0).max(10000).optional(),
    })
    .refine((value) => Object.keys(value).length > 0)
    .safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  try {
    const data = await inTransaction(async (client) => {
      const updated = await client.query(
        `UPDATE subdomains SET name = COALESCE($2, name), enabled = COALESCE($3, enabled), sort_order = COALESCE($4, sort_order) WHERE id = $1 RETURNING id, domain_id, slug, name, enabled, sort_order`,
        [
          request.params.id,
          parsed.data.name ?? null,
          parsed.data.enabled ?? null,
          parsed.data.sortOrder ?? null,
        ],
      );
      if (!updated.rowCount)
        throw new AdminFailure(
          404,
          'SUBDOMAIN_NOT_FOUND',
          'Subdomain not found.',
        );
      await audit(
        client,
        request.auth!,
        'TAXONOMY_SUBDOMAIN_UPDATED',
        'SUBDOMAIN',
        request.params.id!,
        parsed.data,
      );
      return updated.rows[0];
    });
    response.json({ data });
  } catch (error) {
    sendAdminFailure(response, error, 'The subdomain could not be updated.');
  }
});

const roundSettingsSchema = z
  .object({
    enabled: z.boolean(),
    allowedTypes: z
      .array(z.enum(['MCQ', 'WRITTEN']))
      .min(1)
      .max(2),
    mcqAnswerModes: z
      .array(z.enum(['single', 'multiple']))
      .min(1)
      .max(2)
      .refine(
        (values) => new Set(values).size === values.length,
        'MCQ answer modes must be unique.',
      ),
    eligibleSubdomainIds: z
      .array(z.uuid())
      .refine(
        (values) => new Set(values).size === values.length,
        'Subdomains must be unique.',
      ),
    difficultyMarks: z.object({
      EASY: z.number().int().min(1).max(10_000),
      MEDIUM: z.number().int().min(1).max(10_000),
      HARD: z.number().int().min(1).max(10_000),
    }),
    minDurationSeconds: z.number().int().min(1).max(86400),
    maxDurationSeconds: z.number().int().min(1).max(86400),
    openAt: z.string().datetime({ offset: true }).nullable(),
    closeAt: z.string().datetime({ offset: true }).nullable(),
    timezone: z.string().min(1).max(100),
  })
  .superRefine((value, context) => {
    if (
      value.openAt &&
      value.closeAt &&
      Date.parse(value.closeAt) <= Date.parse(value.openAt)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['closeAt'],
        message: 'Closing time must be later than opening time.',
      });
    }
    if (value.maxDurationSeconds < value.minDurationSeconds) {
      context.addIssue({
        code: 'custom',
        path: ['maxDurationSeconds'],
        message: 'Maximum duration must be at least the minimum duration.',
      });
    }
    try {
      new Intl.DateTimeFormat('en', { timeZone: value.timezone });
    } catch {
      context.addIssue({
        code: 'custom',
        path: ['timezone'],
        message: 'Choose a valid time zone.',
      });
    }
  });

router.get('/rounds', async (_request, response) => {
  try {
    const result =
      await query(`SELECT r.code, r.label, r.enabled, array_to_json(r.allowed_types) AS allowed_types, r.mcq_answer_modes, r.difficulty_marks, r.min_duration_seconds, r.max_duration_seconds, r.open_at, r.close_at, r.timezone,
        COALESCE(array_agg(rs.subdomain_id) FILTER (WHERE rs.subdomain_id IS NOT NULL), ARRAY[]::uuid[]) AS eligible_subdomain_ids
      FROM rounds r LEFT JOIN round_subdomains rs ON rs.round_id = r.id
      GROUP BY r.id ORDER BY r.code`);
    response.json({ data: result.rows });
  } catch (error) {
    console.error('[admin] failed to load round settings', error);
    response.status(503).json({
      error: {
        code: 'ROUND_SETTINGS_UNAVAILABLE',
        message:
          'Round settings could not be loaded. Check that database migrations are current, then retry.',
      },
    });
  }
});

router.put('/rounds/:code', async (request, response) => {
  const code = String(request.params.code).toUpperCase();
  if (code !== 'R0' && code !== 'R1')
    return response.status(404).json({
      error: { code: 'ROUND_NOT_FOUND', message: 'Round not found.' },
    });
  const parsed = roundSettingsSchema.safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  if (code === 'R0' && parsed.data.eligibleSubdomainIds.length) {
    return response.status(422).json({
      error: {
        code: 'INVALID_ROUND_SUBDOMAINS',
        message:
          'Round 0 questions are general and cannot be assigned subdomains.',
      },
    });
  }
  try {
    const saved = await inTransaction(async (client) => {
      if (parsed.data.eligibleSubdomainIds.length) {
        const eligible = await client.query(
          `SELECT sd.id FROM subdomains sd JOIN domains d ON d.id = sd.domain_id
          WHERE sd.id = ANY($1::uuid[]) AND sd.enabled AND d.enabled`,
          [parsed.data.eligibleSubdomainIds],
        );
        if (eligible.rowCount !== parsed.data.eligibleSubdomainIds.length)
          throw new AdminFailure(
            422,
            'INVALID_ROUND_SUBDOMAINS',
            'Choose only enabled subdomains.',
          );
      }
      const updated = await client.query(
        `UPDATE rounds SET enabled = $2, allowed_types = $3::question_type[], mcq_answer_modes = $4::text[], difficulty_marks = $5::jsonb, min_duration_seconds = $6, max_duration_seconds = $7, open_at = $8, close_at = $9, timezone = $10
        WHERE code = $1::question_round RETURNING code, label, enabled, array_to_json(allowed_types) AS allowed_types, mcq_answer_modes, difficulty_marks, min_duration_seconds, max_duration_seconds, open_at, close_at, timezone`,
        [
          code,
          parsed.data.enabled,
          parsed.data.allowedTypes,
          parsed.data.mcqAnswerModes,
          JSON.stringify(parsed.data.difficultyMarks),
          parsed.data.minDurationSeconds,
          parsed.data.maxDurationSeconds,
          parsed.data.openAt,
          parsed.data.closeAt,
          parsed.data.timezone,
        ],
      );
      if (!updated.rowCount)
        throw new AdminFailure(404, 'ROUND_NOT_FOUND', 'Round not found.');
      await client.query(
        'DELETE FROM round_subdomains WHERE round_id = (SELECT id FROM rounds WHERE code = $1::question_round)',
        [code],
      );
      if (parsed.data.eligibleSubdomainIds.length) {
        await client.query(
          `INSERT INTO round_subdomains (round_id, subdomain_id)
          SELECT r.id, selected.id FROM rounds r CROSS JOIN unnest($2::uuid[]) AS selected(id) WHERE r.code = $1::question_round`,
          [code, parsed.data.eligibleSubdomainIds],
        );
      }
      await audit(
        client,
        request.auth!,
        'ROUND_SETTINGS_UPDATED',
        'ROUND',
        null,
        { code, ...parsed.data },
      );
      return {
        ...updated.rows[0],
        eligible_subdomain_ids: parsed.data.eligibleSubdomainIds,
      };
    });
    response.json({ data: saved });
  } catch (error) {
    sendAdminFailure(response, error, 'Round settings could not be saved.');
  }
});

router.get('/users', async (_request, response) => {
  try {
    const result = await query(
      `SELECT u.id, u.email, u.display_name, u.email_verified, u.enabled, u.cohort_key, u.created_at,
         COALESCE(json_agg(json_build_object('role', ra.role, 'scope', ra.scope, 'domainId', ra.domain_id, 'domainSlug', rd.slug, 'domainName', rd.name, 'subdomainId', ra.subdomain_id, 'subdomainSlug', sd.slug))
           FILTER (WHERE ra.id IS NOT NULL), '[]'::json) AS roles
       FROM users u LEFT JOIN role_assignments ra ON ra.user_id = u.id LEFT JOIN domains rd ON rd.id = ra.domain_id LEFT JOIN subdomains sd ON sd.id = ra.subdomain_id
       GROUP BY u.id ORDER BY u.email LIMIT 1000`,
    );
    response.json({ data: result.rows });
  } catch {
    response.status(503).json({
      error: {
        code: 'USERS_UNAVAILABLE',
        message: 'User assignments could not be loaded.',
      },
    });
  }
});

router.patch('/users/:id/status', async (request, response) => {
  const parsed = z.object({ enabled: z.boolean() }).safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  if (!z.uuid().safeParse(request.params.id).success)
    return sendError(response, 404, 'USER_NOT_FOUND', 'User not found.');
  if (!parsed.data.enabled && request.params.id === request.auth!.userId) {
    return sendError(
      response,
      409,
      'SELF_DISABLE',
      'Sign in with another administrator before disabling your account.',
    );
  }
  try {
    const updated = await inTransaction(async (client) => {
      // Serialize account state changes with role updates so the last active admin
      // cannot be disabled while another admin is being demoted concurrently.
      await client.query('LOCK TABLE role_assignments IN EXCLUSIVE MODE');
      const target = await client.query<{ id: string; enabled: boolean }>(
        'SELECT id, enabled FROM users WHERE id = $1 FOR UPDATE',
        [request.params.id],
      );
      if (!target.rows[0])
        throw new AdminFailure(404, 'USER_NOT_FOUND', 'User not found.');
      if (target.rows[0].enabled === parsed.data.enabled) return target.rows[0];
      if (!parsed.data.enabled) {
        const admin = await client.query(
          "SELECT 1 FROM role_assignments WHERE user_id = $1 AND role IN ('ADMIN', 'COMMUNITY_LEAD')",
          [request.params.id],
        );
        if (admin.rowCount) {
          const activeAdmins = await client.query<{ count: number }>(
            `SELECT count(DISTINCT ra.user_id)::int AS count FROM role_assignments ra
             JOIN users u ON u.id = ra.user_id AND u.enabled = true WHERE ra.role IN ('ADMIN', 'COMMUNITY_LEAD')`,
          );
          if ((activeAdmins.rows[0]?.count ?? 0) <= 1)
            throw new AdminFailure(
              409,
              'LAST_ACTIVE_ADMIN',
              'At least one enabled administrator must remain.',
            );
        }
      }
      const result = await client.query<{ id: string; enabled: boolean }>(
        'UPDATE users SET enabled = $1, updated_at = now() WHERE id = $2 RETURNING id, enabled',
        [parsed.data.enabled, request.params.id],
      );
      // End existing sessions so enabling the account later needs a new sign-in.
      if (!parsed.data.enabled)
        await client.query(
          'UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
          [request.params.id],
        );
      await audit(
        client,
        request.auth!,
        parsed.data.enabled ? 'USER_ENABLED' : 'USER_DISABLED',
        'USER',
        request.params.id!,
        { enabled: parsed.data.enabled },
      );
      return result.rows[0]!;
    });
    response.json({ data: updated });
  } catch (error) {
    sendAdminFailure(
      response,
      error,
      'The account status could not be updated.',
    );
  }
});

const roleAssignmentsSchema = z.object({
  roles: z
    .array(
      z.union([
        z.object({
          role: z.literal('MEMBER'),
          scope: z.literal('R0_GENERAL'),
          domainId: z.uuid(),
        }),
        z.object({
          role: z.literal('MEMBER'),
          scope: z.literal('R1_SUBDOMAIN'),
          subdomainId: z.uuid(),
        }),
        z.object({ role: z.literal('MEMBER') }),
        z.object({ role: z.enum(['ADMIN', 'COMMUNITY_LEAD']) }),
        z.object({
          role: z.literal('DOMAIN_LEAD'),
          scope: z.literal('R0_GENERAL'),
          domainId: z.uuid(),
        }),
        z.object({
          role: z.literal('DOMAIN_LEAD'),
          scope: z.literal('R1_SUBDOMAIN'),
          subdomainId: z.uuid(),
        }),
      ]),
    )
    .max(200),
  cohortKey: z.string().trim().min(1).max(120).nullable().optional(),
});

router.put('/users/:id/roles', async (request, response) => {
  const parsed = roleAssignmentsSchema.safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  if (!z.uuid().safeParse(request.params.id).success)
    return sendError(response, 404, 'USER_NOT_FOUND', 'User not found.');
  const incoming = parsed.data.roles.some(
    (item) => item.role === 'MEMBER' && !('scope' in item),
  )
    ? parsed.data.roles
    : [{ role: 'MEMBER' as const }, ...parsed.data.roles];
  try {
    const result = await inTransaction(async (client) => {
      await client.query('LOCK TABLE role_assignments IN EXCLUSIVE MODE');
      const target = await client.query<{
        id: string;
        cohort_key: string | null;
        enabled: boolean;
      }>('SELECT id, cohort_key, enabled FROM users WHERE id = $1 FOR UPDATE', [
        request.params.id,
      ]);
      if (!target.rows[0])
        throw new AdminFailure(404, 'USER_NOT_FOUND', 'User not found.');
      const previousAdmin = await client.query(
        "SELECT 1 FROM role_assignments WHERE user_id = $1 AND role IN ('ADMIN', 'COMMUNITY_LEAD')",
        [request.params.id],
      );
      if (
        previousAdmin.rowCount &&
        !incoming.some(
          (item) => item.role === 'ADMIN' || item.role === 'COMMUNITY_LEAD',
        )
      ) {
        const count = await client.query<{ count: number }>(
          `SELECT count(DISTINCT ra.user_id)::int AS count FROM role_assignments ra JOIN users u ON u.id = ra.user_id AND u.enabled = true WHERE ra.role IN ('ADMIN', 'COMMUNITY_LEAD')`,
        );
        if (target.rows[0].enabled && (count.rows[0]?.count ?? 0) <= 1)
          throw new AdminFailure(
            409,
            'LAST_ACTIVE_ADMIN',
            'At least one enabled administrator must remain.',
          );
      }
      await client.query('DELETE FROM role_assignments WHERE user_id = $1', [
        request.params.id,
      ]);
      const cohortKey =
        parsed.data.cohortKey === undefined
          ? target.rows[0].cohort_key
          : parsed.data.cohortKey;
      await client.query(
        'UPDATE users SET cohort_key = $1, updated_at = now() WHERE id = $2',
        [cohortKey, request.params.id],
      );
      let memberDomainId: string | null = null;
      let memberSubdomainId: string | null = null;
      for (const assignment of incoming) {
        if (assignment.role === 'MEMBER' && !('scope' in assignment)) {
          await client.query(
            "INSERT INTO role_assignments (user_id, role, scope, created_by) VALUES ($1, $2::user_role, 'NONE', $3)",
            [request.params.id, assignment.role, request.auth!.userId],
          );
        } else if (
          (assignment.role === 'ADMIN' || assignment.role === 'COMMUNITY_LEAD')
        ) {
          await client.query(
            "INSERT INTO role_assignments (user_id, role, scope, created_by) VALUES ($1, $2::user_role, 'NONE', $3)",
            [request.params.id, assignment.role, request.auth!.userId],
          );
        } else if (
          assignment.role === 'MEMBER' &&
          'scope' in assignment &&
          assignment.scope === 'R0_GENERAL'
        ) {
          const domain = await client.query<{ id: string }>(
            'SELECT id FROM domains WHERE id = $1 AND enabled',
            [assignment.domainId],
          );
          if (!domain.rows[0])
            throw new AdminFailure(422, 'INVALID_DOMAIN', 'Choose an enabled domain.');
          if (memberDomainId && memberDomainId !== domain.rows[0].id)
            throw new AdminFailure(
              422,
              'MEMBER_DOMAIN_CONFLICT',
              'A member can only be assigned to one domain.',
            );
          memberDomainId = domain.rows[0].id;
          await client.query(
            `INSERT INTO role_assignments (user_id, role, scope, domain_id, created_by) VALUES ($1, 'MEMBER', 'R0_GENERAL', $2, $3)`,
            [request.params.id, domain.rows[0].id, request.auth!.userId],
          );
        } else if (
          assignment.role === 'MEMBER' &&
          'scope' in assignment &&
          assignment.scope === 'R1_SUBDOMAIN'
        ) {
          const subdomain = await client.query<{ id: string; domain_id: string }>(
            `SELECT sd.id, sd.domain_id FROM subdomains sd JOIN domains d ON d.id = sd.domain_id WHERE d.enabled AND sd.id = $1 AND sd.enabled`,
            [assignment.subdomainId],
          );
          if (!subdomain.rows[0])
            throw new AdminFailure(422, 'INVALID_SUBDOMAIN', 'Choose an enabled subdomain.');
          if (memberDomainId && memberDomainId !== subdomain.rows[0].domain_id)
            throw new AdminFailure(
              422,
              'MEMBER_DOMAIN_CONFLICT',
              'A member can only be assigned to one domain.',
            );
          if (memberSubdomainId && memberSubdomainId !== subdomain.rows[0].id)
            throw new AdminFailure(
              422,
              'MEMBER_SUBDOMAIN_CONFLICT',
              'A member can only be assigned to one subdomain.',
            );
          memberDomainId = subdomain.rows[0].domain_id;
          memberSubdomainId = subdomain.rows[0].id;
          await client.query(
            `INSERT INTO role_assignments (user_id, role, scope, domain_id, subdomain_id, created_by) VALUES ($1, 'MEMBER', 'R1_SUBDOMAIN', $2, $3, $4)`,
            [request.params.id, subdomain.rows[0].domain_id, subdomain.rows[0].id, request.auth!.userId],
          );
        } else if (
          assignment.role === 'DOMAIN_LEAD' &&
          assignment.scope === 'R0_GENERAL'
        ) {
          const domain = await client.query<{ id: string }>(
            'SELECT id FROM domains WHERE id = $1 AND enabled',
            [assignment.domainId],
          );
          if (!domain.rows[0])
            throw new AdminFailure(
              422,
              'INVALID_DOMAIN',
              'Choose an enabled domain for the Round 0 assignment.',
            );
          await client.query(
            `INSERT INTO role_assignments (user_id, role, scope, domain_id, created_by) VALUES ($1, 'DOMAIN_LEAD', 'R0_GENERAL', $2, $3)`,
            [request.params.id, domain.rows[0].id, request.auth!.userId],
          );
        } else if (
          assignment.role === 'DOMAIN_LEAD' &&
          assignment.scope === 'R1_SUBDOMAIN'
        ) {
          const subdomain = await client.query<{
            id: string;
            domain_id: string;
          }>(
            `SELECT sd.id, sd.domain_id FROM subdomains sd JOIN domains d ON d.id = sd.domain_id WHERE d.enabled AND sd.id = $1 AND sd.enabled`,
            [assignment.subdomainId],
          );
          if (!subdomain.rows[0])
            throw new AdminFailure(
              422,
              'INVALID_SUBDOMAIN',
              'Choose an enabled subdomain.',
            );
          await client.query(
            `INSERT INTO role_assignments (user_id, role, scope, domain_id, subdomain_id, created_by) VALUES ($1, 'DOMAIN_LEAD', 'R1_SUBDOMAIN', $2, $3, $4)`,
            [
              request.params.id,
              subdomain.rows[0].domain_id,
              subdomain.rows[0].id,
              request.auth!.userId,
            ],
          );
        }
      }
      await audit(
        client,
        request.auth!,
        'USER_ACCESS_UPDATED',
        'USER',
        request.params.id!,
        { roles: incoming, cohortKey },
      );
      return incoming;
    });
    response.json({ data: { userId: request.params.id, roles: result } });
  } catch (error) {
    sendAdminFailure(response, error, 'Role assignments could not be saved.');
  }
});

const policySchema = z
  .object({
    round: z.enum(['R0', 'R1']),
    scopeType: z.enum(['ROUND', 'DOMAIN', 'SUBDOMAIN', 'COHORT']),
    domainSlug: z.string().optional(),
    subdomainSlug: z.string().optional(),
    cohortKey: z.string().max(120).optional(),
    timezone: z
      .string()
      .min(1)
      .max(80)
      .refine((timezone) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: timezone });
          return true;
        } catch {
          return false;
        }
      }, 'Choose a valid IANA timezone.'),
    minCount: z.number().int().min(0),
    recommendedCount: z.number().int().min(0).nullable(),
    countingRule: z.enum(['SUBMITTED', 'LEAD_APPROVED', 'FULLY_APPROVED']),
    opensAt: z.string().datetime().nullable(),
    deadline: z.string().datetime().nullable(),
    lateSubmissionRule: z.enum(['CLOSE', 'WARN', 'ADMIN_EXCEPTION']),
    revisionAfterDeadlineRule: z.enum(['ALLOW', 'ADMIN_EXCEPTION']),
    enabled: z.boolean(),
  })
  .refine(
    (item) =>
      item.recommendedCount === null || item.recommendedCount >= item.minCount,
    {
      path: ['recommendedCount'],
      message: 'Recommended count must be at least the minimum.',
    },
  )
  .refine(
    (item) =>
      item.scopeType !== 'ROUND' ||
      (!item.domainSlug && !item.subdomainSlug && !item.cohortKey),
    {
      message:
        'Round policies cannot have a domain, subdomain, or cohort scope.',
    },
  )
  .refine(
    (item) =>
      item.scopeType !== 'DOMAIN' ||
      (Boolean(item.domainSlug) && !item.subdomainSlug && !item.cohortKey),
    { message: 'Domain policies need only a domain scope.' },
  )
  .refine(
    (item) =>
      item.scopeType !== 'SUBDOMAIN' ||
      (Boolean(item.subdomainSlug) && !item.cohortKey),
    { message: 'Subdomain policies require a subdomain.' },
  )
  .refine((item) => item.scopeType !== 'SUBDOMAIN' || item.round === 'R1', {
    message: 'Subdomain contribution policies are available for Round 1 only.',
  })
  .refine((item) => item.scopeType !== 'COHORT' || Boolean(item.cohortKey), {
    message: 'Cohort policies require a cohort key.',
  })
  .refine(
    (item) =>
      !item.opensAt ||
      !item.deadline ||
      new Date(item.deadline) > new Date(item.opensAt),
    {
      path: ['deadline'],
      message: 'Deadline must be later than the opening time.',
    },
  );

router.get('/policies', async (_request, response) => {
  try {
    const result = await query(
      `SELECT p.id, r.code AS round, p.scope_type, d.slug AS domain_slug, s.slug AS subdomain_slug, p.cohort_key,
         p.timezone, p.min_count, p.recommended_count, p.counting_rule, p.opens_at, p.deadline,
         p.late_submission_rule, p.revision_after_deadline_rule, p.enabled
       FROM contribution_policies p JOIN rounds r ON r.id = p.round_id
       LEFT JOIN domains d ON d.id = p.domain_id LEFT JOIN subdomains s ON s.id = p.subdomain_id ORDER BY r.code, p.scope_type`,
    );
    response.json({ data: result.rows });
  } catch {
    response.status(503).json({
      error: {
        code: 'POLICIES_UNAVAILABLE',
        message: 'Contribution policies could not be loaded.',
      },
    });
  }
});

router.post('/policies', async (request, response) =>
  savePolicy(request, response, null),
);
router.patch('/policies/:id', async (request, response) =>
  savePolicy(request, response, request.params.id!),
);
router.delete('/policies/:id', async (request, response) => {
  try {
    const deleted = await inTransaction(async (client) => {
      const selected = await client.query<{
        id: string;
        round: string;
        scope_type: string;
        domain_slug: string | null;
        subdomain_slug: string | null;
      }>(
        `SELECT p.id, r.code AS round, p.scope_type, d.slug AS domain_slug, s.slug AS subdomain_slug
         FROM contribution_policies p JOIN rounds r ON r.id = p.round_id
         LEFT JOIN domains d ON d.id = p.domain_id LEFT JOIN subdomains s ON s.id = p.subdomain_id
         WHERE p.id = $1 FOR UPDATE OF p`,
        [request.params.id],
      );
      const policy = selected.rows[0];
      if (!policy)
        throw new AdminFailure(
          404,
          'POLICY_NOT_FOUND',
          'Contribution policy not found.',
        );
      await client.query('DELETE FROM contribution_policies WHERE id = $1', [
        policy.id,
      ]);
      await audit(
        client,
        request.auth!,
        'CONTRIBUTION_POLICY_DELETED',
        'CONTRIBUTION_POLICY',
        policy.id,
        {
          round: policy.round,
          scopeType: policy.scope_type,
          domainSlug: policy.domain_slug,
          subdomainSlug: policy.subdomain_slug,
        },
      );
      return { id: policy.id, deleted: true };
    });
    response.json({ data: deleted });
  } catch (error) {
    sendAdminFailure(
      response,
      error,
      'Contribution policy could not be deleted.',
    );
  }
});

async function savePolicy(
  request: import('express').Request,
  response: Response,
  id: string | null,
): Promise<void> {
  const parsed = policySchema.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, parsed.error);
    return;
  }
  const data = parsed.data;
  try {
    const saved = await inTransaction(async (client) => {
      const round = await client.query<{ id: string }>(
        'SELECT id FROM rounds WHERE code = $1::question_round',
        [data.round],
      );
      const domain = data.domainSlug
        ? await client.query<{ id: string }>(
            'SELECT id FROM domains WHERE slug = $1 AND enabled',
            [data.domainSlug],
          )
        : null;
      const subdomain = data.subdomainSlug
        ? await client.query<{ id: string; domain_id: string }>(
            `SELECT s.id, s.domain_id FROM subdomains s JOIN domains d ON d.id = s.domain_id
         JOIN round_subdomains rs ON rs.subdomain_id = s.id JOIN rounds eligible_round ON eligible_round.id = rs.round_id
         WHERE s.slug = $1 AND eligible_round.code = $2::question_round AND s.enabled AND d.enabled`,
            [data.subdomainSlug, data.round],
          )
        : null;
      if (!round.rows[0])
        throw new AdminFailure(
          422,
          'INVALID_ROUND',
          'Choose an enabled round.',
        );
      if (data.domainSlug && !domain?.rows[0])
        throw new AdminFailure(
          422,
          'INVALID_DOMAIN',
          'Choose an enabled domain.',
        );
      if (data.scopeType === 'SUBDOMAIN' && !subdomain?.rows[0])
        throw new AdminFailure(
          422,
          'INVALID_SUBDOMAIN',
          'Choose a subdomain enabled for the selected round.',
        );
      const domainId =
        data.scopeType === 'SUBDOMAIN'
          ? subdomain?.rows[0]?.domain_id
          : data.scopeType === 'DOMAIN'
            ? domain?.rows[0]?.id
            : null;
      if (id) {
        const updated = await client.query(
          `UPDATE contribution_policies SET round_id = $1, scope_type = $2, domain_id = $3, subdomain_id = $4,
             cohort_key = $5, timezone = $6, min_count = $7, recommended_count = $8, counting_rule = $9::contribution_counting_rule,
             opens_at = $10, deadline = $11, late_submission_rule = $12, revision_after_deadline_rule = $13,
             enabled = $14, created_by = COALESCE(created_by, $15), updated_at = now() WHERE id = $16 RETURNING id`,
          [
            round.rows[0].id,
            data.scopeType,
            domainId,
            subdomain?.rows[0]?.id ?? null,
            data.scopeType === 'COHORT' ? data.cohortKey : null,
            data.timezone,
            data.minCount,
            data.recommendedCount,
            data.countingRule,
            data.opensAt,
            data.deadline,
            data.lateSubmissionRule,
            data.revisionAfterDeadlineRule,
            data.enabled,
            request.auth!.userId,
            id,
          ],
        );
        if (!updated.rowCount)
          throw new AdminFailure(
            404,
            'POLICY_NOT_FOUND',
            'Contribution policy not found.',
          );
      } else {
        await client.query(
          `INSERT INTO contribution_policies (round_id, scope_type, domain_id, subdomain_id, cohort_key, timezone, min_count, recommended_count, counting_rule, opens_at, deadline, late_submission_rule, revision_after_deadline_rule, enabled, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::contribution_counting_rule, $10, $11, $12, $13, $14, $15)`,
          [
            round.rows[0].id,
            data.scopeType,
            domainId,
            subdomain?.rows[0]?.id ?? null,
            data.scopeType === 'COHORT' ? data.cohortKey : null,
            data.timezone,
            data.minCount,
            data.recommendedCount,
            data.countingRule,
            data.opensAt,
            data.deadline,
            data.lateSubmissionRule,
            data.revisionAfterDeadlineRule,
            data.enabled,
            request.auth!.userId,
          ],
        );
      }
      await audit(
        client,
        request.auth!,
        id ? 'CONTRIBUTION_POLICY_UPDATED' : 'CONTRIBUTION_POLICY_CREATED',
        'CONTRIBUTION_POLICY',
        id,
        {
          round: data.round,
          scopeType: data.scopeType,
          countingRule: data.countingRule,
        },
      );
      return { saved: true };
    });
    response.status(id ? 200 : 201).json({ data: saved });
  } catch (error) {
    sendAdminFailure(
      response,
      error,
      'Contribution policy could not be saved.',
    );
  }
}

const sheetsSchema = z
  .object({
    spreadsheetId: z.string().trim().min(10).max(300),
    round0Tab: z.string().trim().min(1).max(100),
    round1Tab: z.string().trim().min(1).max(100),
    enabled: z.boolean(),
    exportAnswerKeys: z.boolean(),
    exportExplanations: z.boolean(),
    exportAttachmentUrls: z.boolean(),
  })
  .refine((input) => input.round0Tab !== input.round1Tab, {
    path: ['round1Tab'],
    message: 'Round 0 and Round 1 must use separate tabs.',
  });

const recruitmentSelectionSchema = z.object({
  rounds: z.array(z.enum(['R0', 'R1'])).min(1).max(2),
  question_ids: z.array(z.uuid()).max(100).default([]),
  expected_revisions: z.array(z.object({ question_id: z.uuid(), revision_id: z.uuid() })).max(100).optional(),
  preview_digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  limit: z.number().int().min(1).max(100).default(100),
});

router.get('/integrations/recruitment', async (_request, response) => {
  try {
    const [mappings, jobs, withdrawals] = await Promise.all([
      query(`SELECT m.object_type, m.questiondesk_id, m.recruitment_id, m.target_label,
          d.slug AS source_slug, d.name AS source_name, d.enabled AS source_enabled,
          sd.slug AS subdomain_slug, sd.name AS subdomain_name, sd.enabled AS subdomain_enabled
        FROM recruitment_catalog_mappings m
        LEFT JOIN domains d ON m.object_type = 'DOMAIN' AND d.id = m.questiondesk_id
        LEFT JOIN subdomains sd ON m.object_type = 'SUBDOMAIN' AND sd.id = m.questiondesk_id
        WHERE m.active ORDER BY m.object_type, source_name, subdomain_name`),
      query(`SELECT id, source_batch_id, status, item_count, attempts, last_error_code, created_at, updated_at
        FROM recruitment_sync_jobs ORDER BY created_at DESC LIMIT 30`),
      query(`SELECT id, source_operation_id, source_question_id, scope, status, attempts, last_error_code, created_at
        FROM recruitment_withdrawal_jobs ORDER BY created_at DESC LIMIT 20`),
    ]);
    response.json({ data: {
      configured: recruitmentIntegrationConfigured(),
      enabled: recruitmentIntegrationEnabled(),
      environment: process.env.RECRUITMENT_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
      mappings: mappings.rows,
      jobs: jobs.rows,
      withdrawals: withdrawals.rows,
    } });
  } catch {
    response.status(503).json({ error: { code: 'RECRUITMENT_STATE_UNAVAILABLE', message: 'Recruitment integration state could not be loaded.' } });
  }
});

router.post('/integrations/recruitment/catalog/refresh', async (_request, response) => {
  const base = process.env.RECRUITMENT_API_BASE_URL;
  const token = process.env.RECRUITMENT_API_TOKEN;
  if (!base || !token) return sendError(response, 409, 'RECRUITMENT_CREDENTIAL_MISSING', 'Configure the Recruitment API URL and token on the API server.');
  try {
    const url = new URL('/api/integrations/questiondesk/v1/catalog/', base);
    const result = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    if (!result.ok) throw new Error(`Catalog API returned ${result.status}`);
    const catalog = z.object({
      domains: z.array(z.object({ id: z.string().min(1), slug: z.string().min(1), name: z.string().min(1), enabled: z.boolean().default(true) })),
      subdomains: z.array(z.object({ id: z.string().min(1), slug: z.string().min(1), name: z.string().min(1), domain_id: z.string().min(1), enabled: z.boolean().default(true) })),
    }).parse(await result.json());
    if (catalog.domains.length + catalog.subdomains.length > 5000) throw new Error('Catalog exceeds supported size.');
    const refreshed = await inTransaction(async (client) => {
      await client.query(`UPDATE recruitment_catalog_cache SET enabled = false, refreshed_at = now()`);
      for (const item of catalog.domains) await client.query(
        `INSERT INTO recruitment_catalog_cache (object_type, target_id, slug, name, enabled, refreshed_at)
         VALUES ('DOMAIN', $1, $2, $3, $4, now()) ON CONFLICT (object_type, target_id) DO UPDATE
         SET slug = EXCLUDED.slug, name = EXCLUDED.name, enabled = EXCLUDED.enabled, refreshed_at = now()`,
        [item.id, item.slug, item.name, item.enabled]);
      for (const item of catalog.subdomains) await client.query(
        `INSERT INTO recruitment_catalog_cache (object_type, target_id, slug, name, parent_target_id, enabled, refreshed_at)
         VALUES ('SUBDOMAIN', $1, $2, $3, $4, $5, now()) ON CONFLICT (object_type, target_id) DO UPDATE
         SET slug = EXCLUDED.slug, name = EXCLUDED.name, parent_target_id = EXCLUDED.parent_target_id,
             enabled = EXCLUDED.enabled, refreshed_at = now()`,
        [item.id, item.slug, item.name, item.domain_id, item.enabled]);
      return { domains: catalog.domains.length, subdomains: catalog.subdomains.length };
    });
    response.json({ data: refreshed });
  } catch {
    response.status(502).json({ error: { code: 'RECRUITMENT_CATALOG_FAILED', message: 'The Recruitment taxonomy catalog could not be refreshed.' } });
  }
});

router.get('/integrations/recruitment/catalog', async (_request, response) => {
  try {
    const [targets, sources, mapped] = await Promise.all([
      query(`SELECT object_type, target_id, slug, name, parent_target_id, enabled, refreshed_at FROM recruitment_catalog_cache ORDER BY object_type, name`),
      query(`SELECT 'DOMAIN'::text AS object_type, id AS questiondesk_id, slug, name, NULL::uuid AS parent_id FROM domains WHERE enabled
        UNION ALL SELECT 'SUBDOMAIN', id, slug, name, domain_id FROM subdomains WHERE enabled ORDER BY object_type, name`),
      query(`SELECT object_type, questiondesk_id, recruitment_id FROM recruitment_catalog_mappings WHERE active`),
    ]);
    response.json({ data: { targets: targets.rows, sources: sources.rows, mappings: mapped.rows } });
  } catch {
    response.status(503).json({ error: { code: 'RECRUITMENT_CATALOG_UNAVAILABLE', message: 'Taxonomy mappings could not be loaded.' } });
  }
});

router.put('/integrations/recruitment/mappings', async (request, response) => {
  const parsed = z.object({ object_type: z.enum(['DOMAIN', 'SUBDOMAIN']), questiondesk_id: z.uuid(), recruitment_id: z.string().min(1).max(200) }).safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  try {
    const saved = await inTransaction(async (client) => {
      const target = await client.query<{ name: string }>(`SELECT name FROM recruitment_catalog_cache WHERE object_type = $1 AND target_id = $2 AND enabled`, [parsed.data.object_type, parsed.data.recruitment_id]);
      if (!target.rows[0]) throw new AdminFailure(422, 'RECRUITMENT_TARGET_INVALID', 'Choose an enabled target from the refreshed catalog.');
      const sourceTable = parsed.data.object_type === 'DOMAIN' ? 'domains' : 'subdomains';
      const source = await client.query(`SELECT id FROM ${sourceTable} WHERE id = $1 AND enabled`, [parsed.data.questiondesk_id]);
      if (!source.rowCount) throw new AdminFailure(422, 'QUESTIONDESK_SOURCE_INVALID', 'Choose an enabled QuestionDesk taxonomy item.');
      await client.query(`INSERT INTO recruitment_catalog_mappings (object_type, questiondesk_id, recruitment_id, target_label, created_by)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (object_type, questiondesk_id) DO UPDATE
        SET recruitment_id = EXCLUDED.recruitment_id, target_label = EXCLUDED.target_label, active = true, updated_at = now()`,
        [parsed.data.object_type, parsed.data.questiondesk_id, parsed.data.recruitment_id, target.rows[0].name, request.auth!.userId]);
      await audit(client, request.auth!, 'RECRUITMENT_TAXONOMY_MAPPED', 'RECRUITMENT_MAPPING', parsed.data.questiondesk_id, parsed.data);
      return { ...parsed.data, target_label: target.rows[0].name };
    });
    response.json({ data: saved });
  } catch (error) { sendAdminFailure(response, error, 'The taxonomy mapping could not be saved.'); }
});

router.delete('/integrations/recruitment/mappings/:type/:id', async (request, response) => {
  const type = request.params.type;
  if (type !== 'DOMAIN' && type !== 'SUBDOMAIN') return sendError(response, 422, 'INVALID_MAPPING_TYPE', 'Choose DOMAIN or SUBDOMAIN.');
  if (!z.uuid().safeParse(request.params.id).success) return sendError(response, 422, 'INVALID_MAPPING_ID', 'The source taxonomy ID is invalid.');
  try {
    await inTransaction(async (client) => {
      await client.query(`UPDATE recruitment_catalog_mappings SET active = false, updated_at = now() WHERE object_type = $1 AND questiondesk_id = $2`, [type, request.params.id]);
      await audit(client, request.auth!, 'RECRUITMENT_TAXONOMY_UNMAPPED', 'RECRUITMENT_MAPPING', request.params.id!, { object_type: type });
    });
    response.status(204).end();
  } catch { response.status(503).json({ error: { code: 'RECRUITMENT_MAPPING_FAILED', message: 'The mapping could not be removed.' } }); }
});

router.post('/integrations/recruitment/dry-run', async (request, response) => {
  const parsed = recruitmentSelectionSchema.safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  try {
    const selection = await loadRecruitmentImportSelection(databasePool!, { rounds: parsed.data.rounds, questionIds: parsed.data.question_ids, limit: parsed.data.limit });
    response.json({ data: { eligible_question_ids: selection.identities.map((item) => item.questionId),
      eligible_revisions: selection.identities.map((item) => ({ question_id: item.questionId, revision_id: item.revisionId })),
      preview_digest: payloadDigest(selection.items),
      eligible_count: selection.items.length,
      excluded_count: selection.excluded.length, excluded: selection.excluded, estimated_bytes: Buffer.byteLength(canonicalJson(selection.items)) } });
  } catch { response.status(503).json({ error: { code: 'RECRUITMENT_DRY_RUN_FAILED', message: 'The export preview could not be created.' } }); }
});

router.post('/integrations/recruitment/sync-jobs', async (request, response) => {
  if (!recruitmentIntegrationEnabled()) return sendError(response, 409, 'RECRUITMENT_INTEGRATION_DISABLED', 'Enable the Recruitment integration in the API environment first.');
  if (!recruitmentIntegrationConfigured()) return sendError(response, 409, 'RECRUITMENT_CREDENTIAL_MISSING', 'Configure the Recruitment API URL and token on the API server.');
  const parsed = recruitmentSelectionSchema.safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  const expectedRevisions = parsed.data.expected_revisions ?? [];
  if (!parsed.data.preview_digest)
    return sendError(response, 422, 'PREVIEW_DIGEST_REQUIRED', 'Run the dry-run preview again before queueing this sync.');
  const expectedQuestionIds = expectedRevisions.map((item) => item.question_id);
  if (!expectedRevisions.length || new Set(expectedQuestionIds).size !== expectedQuestionIds.length ||
      parsed.data.question_ids.length !== expectedQuestionIds.length ||
      parsed.data.question_ids.some((id) => !expectedQuestionIds.includes(id)))
    return sendError(response, 422, 'PREVIEWED_REVISIONS_REQUIRED', 'Queue the exact question revisions returned by the dry run. Run the preview again if it has expired.');
  try {
    const sourceBatchId = randomUUID();
    const job = await inTransaction(async (client) => {
      // Hold the source rows stable from the final eligibility check through
      // job insertion. Editing, archiving, or withdrawing a question takes the
      // same row lock and therefore cannot invalidate the preview mid-queue.
      const locked = await client.query<{ id: string }>(
        `SELECT id FROM questions WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
        [parsed.data.question_ids],
      );
      if (locked.rowCount !== parsed.data.question_ids.length)
        throw new AdminFailure(422, 'SELECTION_CONTAINS_INELIGIBLE_QUESTIONS', 'A selected question is no longer available. Run the preview again.');

      const selected = await loadRecruitmentImportSelection(client, {
        rounds: parsed.data.rounds,
        questionIds: parsed.data.question_ids,
        expectedRevisions: expectedRevisions.map((item) => ({ questionId: item.question_id, revisionId: item.revision_id })),
        limit: parsed.data.limit,
      });
      if (selected.identities.length !== parsed.data.question_ids.length || selected.excluded.length)
        throw new AdminFailure(422, 'SELECTION_CONTAINS_INELIGIBLE_QUESTIONS', 'Every selected question must still be approved, current, mapped, and integration-ready. Run the preview again.');
      if (!selected.items.length)
        throw new AdminFailure(422, 'NO_ELIGIBLE_QUESTIONS', 'No eligible questions were found for this sync.');
      if (payloadDigest(selected.items) !== parsed.data.preview_digest)
        throw new AdminFailure(409, 'PREVIEW_CONFIGURATION_CHANGED', 'Question mappings or export settings changed after this preview. Run the preview again.');

      const payload = { schema_version: 1 as const, source: 'questiondesk' as const, source_batch_id: sourceBatchId, created_at: new Date().toISOString(), items: selected.items };
      const parsedPayload = validateRecruitmentBatchPayload(payload);
      if (!parsedPayload.success)
        throw new AdminFailure(422, 'INVALID_EXPORT_PAYLOAD', 'The selected questions do not satisfy the integration contract.');
      const body = canonicalJson(parsedPayload.data);
      if (Buffer.byteLength(body) > 2 * 1024 * 1024)
        throw new AdminFailure(413, 'BATCH_TOO_LARGE', 'This batch exceeds 2 MiB; select fewer questions.');
      const digest = payloadDigest(parsedPayload.data);
      const inserted = await client.query<{ id: string }>(`INSERT INTO recruitment_sync_jobs (source_batch_id, environment, status, request_payload, request_digest, item_count, created_by)
        VALUES ($1, $2, 'QUEUED', $3::jsonb, $4, $5, $6) RETURNING id`,
        [sourceBatchId, process.env.RECRUITMENT_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development', body, digest, selected.items.length, request.auth!.userId]);
      const id = inserted.rows[0]!.id;
      for (const identity of selected.identities) await client.query(`INSERT INTO recruitment_sync_items (job_id, question_id, revision_id, item_index, status) VALUES ($1, $2, $3, $4, 'QUEUED')`, [id, identity.questionId, identity.revisionId, identity.itemIndex]);
      await audit(client, request.auth!, 'RECRUITMENT_SYNC_QUEUED', 'RECRUITMENT_SYNC_JOB', id, { sourceBatchId, count: selected.items.length, digest });
      return { id, selectedCount: selected.items.length };
    });
    response.status(202).json({ data: { job_id: job.id, source_batch_id: sourceBatchId, selected_count: job.selectedCount } });
  } catch (error) {
    if (error instanceof AdminFailure) return sendAdminFailure(response, error, error.message);
    response.status(503).json({ error: { code: 'RECRUITMENT_SYNC_QUEUE_FAILED', message: 'The immutable sync job could not be queued.' } });
  }
});

router.get('/integrations/recruitment/sync-jobs/:id', async (request, response) => {
  try {
    const [job, items] = await Promise.all([
      query(`SELECT id, source_batch_id, environment, status, request_digest, item_count, last_error_code, last_error_detail, attempts, next_attempt_at, created_at, updated_at FROM recruitment_sync_jobs WHERE id = $1`, [request.params.id]),
      query(`SELECT item_index, question_id, revision_id, status, target_item_id, error_code, error_detail FROM recruitment_sync_items WHERE job_id = $1 ORDER BY item_index`, [request.params.id]),
    ]);
    if (!job.rows[0]) return sendError(response, 404, 'RECRUITMENT_JOB_NOT_FOUND', 'Sync job not found.');
    response.json({ data: { ...job.rows[0], items: items.rows } });
  } catch { response.status(503).json({ error: { code: 'RECRUITMENT_JOB_UNAVAILABLE', message: 'Sync job details could not be loaded.' } }); }
});

router.post('/integrations/recruitment/sync-jobs/:id/retry', async (request, response) => {
  try {
    const updated = await inTransaction(async (client) => {
      const result = await client.query(`UPDATE recruitment_sync_jobs SET status = 'QUEUED', attempts = 0, last_error_code = NULL, last_error_detail = NULL, next_attempt_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'FAILED' RETURNING id, source_batch_id`, [request.params.id]);
      if (!result.rows[0]) throw new AdminFailure(409, 'RECRUITMENT_JOB_NOT_RETRYABLE', 'Only failed jobs can be retried.');
      await audit(client, request.auth!, 'RECRUITMENT_SYNC_RETRIED', 'RECRUITMENT_SYNC_JOB', request.params.id!, {});
      return result.rows[0];
    });
    response.json({ data: updated });
  } catch (error) { sendAdminFailure(response, error, 'Sync job could not be retried.'); }
});

router.post('/integrations/recruitment/withdrawals', async (request, response) => {
  const parsed = z.object({ source_question_id: z.uuid(), scope: z.enum(['QUESTION', 'REVISION']), source_revision_id: z.uuid().nullable().optional(), reason: z.string().trim().min(5).max(1000) }).superRefine((value, ctx) => {
    if ((value.scope === 'REVISION') !== Boolean(value.source_revision_id)) ctx.addIssue({ code: 'custom', path: ['source_revision_id'], message: 'A revision ID is required only for revision withdrawals.' });
  }).safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  if (!recruitmentIntegrationEnabled()) return sendError(response, 409, 'RECRUITMENT_INTEGRATION_DISABLED', 'Enable the Recruitment integration in the API environment first.');
  if (!recruitmentIntegrationConfigured()) return sendError(response, 409, 'RECRUITMENT_CREDENTIAL_MISSING', 'Configure the Recruitment API URL and token on the API server.');
  try {
    const created = await inTransaction(async (client) => {
      const inserted = await client.query<{ id: string; source_operation_id: string }>(`INSERT INTO recruitment_withdrawal_jobs (source_question_id, scope, source_revision_id, reason, request_digest, status, created_by)
        VALUES ($1, $2, $3, $4, $5, 'QUEUED', $6) RETURNING id, source_operation_id`,
        [parsed.data.source_question_id, parsed.data.scope, parsed.data.source_revision_id ?? null, parsed.data.reason, payloadDigest(parsed.data), request.auth!.userId]);
      await audit(client, request.auth!, 'RECRUITMENT_WITHDRAWAL_QUEUED', 'RECRUITMENT_WITHDRAWAL_JOB', inserted.rows[0]!.id, { scope: parsed.data.scope, sourceQuestionId: parsed.data.source_question_id });
      return inserted.rows[0]!;
    });
    response.status(202).json({ data: { job_id: created.id, operation_id: created.source_operation_id } });
  } catch { response.status(503).json({ error: { code: 'RECRUITMENT_WITHDRAWAL_FAILED', message: 'The withdrawal could not be queued.' } }); }
});

router.get('/integrations/sheets', async (_request, response) => {
  try {
    const result = await query(
      `SELECT id, spreadsheet_id, round0_tab, round1_tab, enabled, export_answer_keys, export_explanations, export_attachment_urls, updated_at FROM sheet_integrations ORDER BY updated_at DESC LIMIT 1`,
    );
    response.json({
      data: result.rows[0] ?? null,
      configuredCredential: Boolean(
        process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON,
      ),
    });
  } catch {
    response.status(503).json({
      error: {
        code: 'SHEETS_CONFIG_UNAVAILABLE',
        message: 'Sheet configuration could not be loaded.',
      },
    });
  }
});

router.put('/integrations/sheets', async (request, response) => {
  const parsed = sheetsSchema.safeParse(request.body);
  if (!parsed.success) return validationError(response, parsed.error);
  const data = parsed.data;
  if (data.enabled && !process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON)
    return sendError(
      response,
      409,
      'SHEETS_CREDENTIAL_MISSING',
      'Configure the service account credential on the API before enabling synchronization.',
    );
  try {
    const result = await inTransaction(async (client) => {
      await client.query('LOCK TABLE sheet_integrations IN EXCLUSIVE MODE');
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM sheet_integrations ORDER BY updated_at DESC LIMIT 1',
      );
      let integrationId: string;
      if (existing.rows[0]) {
        const update = await client.query<{ id: string }>(
          `UPDATE sheet_integrations SET spreadsheet_id = $1, round0_tab = $2, round1_tab = $3, enabled = $4,
             export_answer_keys = $5, export_explanations = $6, export_attachment_urls = $7,
             credential_reference = 'env:GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON', updated_by = $8, updated_at = now() WHERE id = $9 RETURNING id`,
          [
            data.spreadsheetId,
            data.round0Tab,
            data.round1Tab,
            data.enabled,
            data.exportAnswerKeys,
            data.exportExplanations,
            data.exportAttachmentUrls,
            request.auth!.userId,
            existing.rows[0].id,
          ],
        );
        integrationId = update.rows[0]!.id;
      } else {
        const insert = await client.query<{ id: string }>(
          `INSERT INTO sheet_integrations (spreadsheet_id, round0_tab, round1_tab, enabled, export_answer_keys, export_explanations, export_attachment_urls, credential_reference, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'env:GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON', $8) RETURNING id`,
          [
            data.spreadsheetId,
            data.round0Tab,
            data.round1Tab,
            data.enabled,
            data.exportAnswerKeys,
            data.exportExplanations,
            data.exportAttachmentUrls,
            request.auth!.userId,
          ],
        );
        integrationId = insert.rows[0]!.id;
      }
      if (data.enabled)
        await client.query(
          `INSERT INTO sheet_sync_jobs (integration_id, question_id, revision_id)
         SELECT $1, q.id, q.published_revision_id FROM questions q
         WHERE q.status = 'APPROVED' AND q.deleted_at IS NULL AND q.published_revision_id IS NOT NULL
         ON CONFLICT (integration_id, question_id, revision_id) DO UPDATE
           SET status = 'PENDING', attempts = 0, remote_row_key = NULL, last_error = NULL, next_attempt_at = now(), synced_at = NULL`,
          [integrationId],
        );
      await audit(
        client,
        request.auth!,
        'SHEETS_INTEGRATION_UPDATED',
        'SHEETS_INTEGRATION',
        integrationId,
        {
          enabled: data.enabled,
          exportAnswerKeys: data.exportAnswerKeys,
          exportExplanations: data.exportExplanations,
          exportAttachmentUrls: data.exportAttachmentUrls,
        },
      );
      return { id: integrationId, ...data };
    });
    response.json({ data: result });
  } catch (error) {
    sendAdminFailure(
      response,
      error,
      'Sheet configuration could not be saved.',
    );
  }
});

router.post('/integrations/sheets/test', async (request, response) => {
  if (!process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON)
    return sendError(
      response,
      409,
      'SHEETS_CREDENTIAL_MISSING',
      'Configure the Google Sheets service account on the API server first.',
    );
  try {
    const result = await query<{
      id: string;
      spreadsheet_id: string;
      round0_tab: string;
      round1_tab: string;
    }>(
      `SELECT id, spreadsheet_id, round0_tab, round1_tab FROM sheet_integrations ORDER BY updated_at DESC LIMIT 1`,
    );
    const integration = result.rows[0];
    if (!integration)
      return sendError(
        response,
        409,
        'SHEETS_INTEGRATION_MISSING',
        'Save the spreadsheet and tab settings before testing the connection.',
      );
    await testSheetsConnection(integration.spreadsheet_id, [
      integration.round0_tab,
      integration.round1_tab,
    ]);
    await inTransaction(async (client) =>
      audit(
        client,
        request.auth!,
        'SHEETS_CONNECTION_TESTED',
        'SHEETS_INTEGRATION',
        integration.id,
        { success: true },
      ),
    );
    response.json({
      data: {
        connected: true,
        round0Tab: integration.round0_tab,
        round1Tab: integration.round1_tab,
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unknown error';
    console.error('Google Sheets connection test failed:', detail);
    response.status(502).json({
      error: {
        code: 'SHEETS_CONNECTION_FAILED',
        message: `Google Sheets connection failed: ${detail}`,
      },
    });
  }
});

router.post('/integrations/recruitment/sync', async (request, response) => {
  if (!process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON)
    return sendError(
      response,
      409,
      'SHEETS_CREDENTIAL_MISSING',
      'Configure the Google Sheets service account on the API server first.',
    );
  try {
    if (!databasePool) throw new Error('Database is not configured');
    const configured = await query<{
      id: string;
      spreadsheet_id: string;
      export_answer_keys: boolean | null;
      export_explanations: boolean | null;
      export_attachment_urls: boolean | null;
    }>(
      `SELECT id, spreadsheet_id, export_answer_keys, export_explanations, export_attachment_urls
       FROM sheet_integrations ORDER BY updated_at DESC LIMIT 1`,
    );
    const integration = configured.rows[0];
    if (!integration)
      return sendError(
        response,
        409,
        'SHEETS_INTEGRATION_MISSING',
        'Save a Google Sheets spreadsheet ID before syncing the Recruitment workbook.',
      );
    const source = await loadRecruitmentMcqExport(databasePool);
    const synced = await syncRecruitmentWorkbook(integration.spreadsheet_id, {
      ...source,
      questions: source.questions.map((question) => ({
        ...question,
        explanation: integration.export_explanations ? question.explanation : '',
        imageUrl: integration.export_attachment_urls ? question.imageUrl : '',
      })),
      options: source.options.map((option) => ({
        ...option,
        isCorrect: integration.export_answer_keys === true && option.isCorrect,
        imageUrl: integration.export_attachment_urls ? option.imageUrl : '',
      })),
    });
    await inTransaction(async (client) =>
      audit(
        client,
        request.auth!,
        'RECRUITMENT_WORKBOOK_SYNCED',
        'SHEETS_INTEGRATION',
        integration.id,
        synced,
      ),
    );
    response.json({ data: synced });
  } catch (error) {
    sendAdminFailure(
      response,
      error,
      'The Recruitment workbook could not be synced to Google Sheets.',
    );
  }
});

router.get('/integrations/sheets/jobs', async (_request, response) => {
  try {
    const result = await query(
      `SELECT j.id, j.question_id, j.revision_id, j.status, j.attempts, j.last_error, j.next_attempt_at, j.synced_at FROM sheet_sync_jobs j ORDER BY j.created_at DESC LIMIT 500`,
    );
    response.json({ data: result.rows });
  } catch {
    response.status(503).json({
      error: {
        code: 'SHEETS_JOBS_UNAVAILABLE',
        message: 'Sheet synchronization jobs could not be loaded.',
      },
    });
  }
});

router.post('/integrations/sheets/resync', async (request, response) => {
  if (!process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON)
    return sendError(
      response,
      409,
      'SHEETS_CREDENTIAL_MISSING',
      'Configure the Google Sheets service account on the API server first.',
    );
  try {
    const result = await inTransaction(async (client) => {
      const integration = await client.query<{ id: string }>(
        `SELECT id FROM sheet_integrations WHERE enabled = true ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
      );
      if (!integration.rows[0])
        throw new AdminFailure(
          409,
          'SHEETS_INTEGRATION_NOT_ENABLED',
          'Enable and save a Google Sheets integration before re-syncing.',
        );
      const queued = await client.query(
        `INSERT INTO sheet_sync_jobs (integration_id, question_id, revision_id)
         SELECT $1, q.id, q.published_revision_id FROM questions q
         WHERE q.status = 'APPROVED' AND q.deleted_at IS NULL AND q.published_revision_id IS NOT NULL
         ON CONFLICT (integration_id, question_id, revision_id) DO UPDATE
           SET status = 'PENDING', attempts = 0, last_error = NULL, next_attempt_at = now(), synced_at = NULL
           WHERE sheet_sync_jobs.status <> 'SYNCING'
         RETURNING id`,
        [integration.rows[0].id],
      );
      const count = queued.rowCount ?? 0;
      await audit(
        client,
        request.auth!,
        'SHEETS_RESYNC_REQUESTED',
        'SHEETS_INTEGRATION',
        integration.rows[0].id,
        { queued: count },
      );
      return { queued: count };
    });
    response.json({ data: result });
  } catch (error) {
    sendAdminFailure(
      response,
      error,
      'Approved questions could not be queued for re-sync.',
    );
  }
});

router.post(
  '/integrations/sheets/jobs/:id/retry',
  async (request, response) => {
    if (!z.uuid().safeParse(request.params.id).success)
      return sendError(
        response,
        404,
        'SHEET_JOB_NOT_FOUND',
        'Sync job not found.',
      );
    try {
      const result = await inTransaction(async (client) => {
        const job = await client.query<{
          id: string;
          question_id: string;
          revision_id: string;
          status: string;
        }>(
          `SELECT id, question_id, revision_id, status FROM sheet_sync_jobs WHERE id = $1 FOR UPDATE`,
          [request.params.id],
        );
        if (!job.rows[0])
          throw new AdminFailure(
            404,
            'SHEET_JOB_NOT_FOUND',
            'Sync job not found.',
          );
        if (job.rows[0].status !== 'FAILED')
          throw new AdminFailure(
            409,
            'SHEET_JOB_NOT_FAILED',
            'Only failed Sheet sync jobs can be retried.',
          );
        await client.query(
          `UPDATE sheet_sync_jobs SET status = 'PENDING', attempts = 0, next_attempt_at = now(), last_error = NULL WHERE id = $1`,
          [request.params.id],
        );
        await client.query(
          `UPDATE outbox_events SET available_at = now(), last_error = NULL WHERE deduplication_key = $1 AND processed_at IS NULL`,
          [`sheet-sync:${job.rows[0].question_id}:${job.rows[0].revision_id}`],
        );
        await audit(
          client,
          request.auth!,
          'SHEETS_JOB_RETRY_REQUESTED',
          'SHEETS_SYNC_JOB',
          request.params.id!,
          {},
        );
        return { id: request.params.id, status: 'PENDING' };
      });
      response.json({ data: result });
    } catch (error) {
      sendAdminFailure(
        response,
        error,
        'The Sheet sync job could not be retried.',
      );
    }
  },
);

router.get('/audit', async (request, response) => {
  const limit = Math.min(
    Math.max(Number(request.query.limit ?? 100) || 100, 1),
    500,
  );
  try {
    const result = await query(
      `SELECT e.id, e.actor_id, u.email AS actor_email, e.action, e.entity_type, e.entity_id, e.summary, e.created_at
       FROM audit_events e LEFT JOIN users u ON u.id = e.actor_id ORDER BY e.created_at DESC LIMIT $1`,
      [limit],
    );
    response.json({ data: result.rows });
  } catch {
    response.status(503).json({
      error: {
        code: 'AUDIT_UNAVAILABLE',
        message: 'Audit events could not be loaded.',
      },
    });
  }
});

export default router;

async function audit(
  client: import('pg').PoolClient,
  actor: AuthContext,
  action: string,
  type: string,
  id: string | null,
  summary: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (actor_id, action, entity_type, entity_id, summary) VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [actor.userId, action, type, id, JSON.stringify(summary)],
  );
}
function validationError(response: Response, error: z.ZodError): void {
  response.status(422).json({
    error: {
      code: 'VALIDATION_FAILED',
      message: 'Correct the highlighted fields.',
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
function sendAdminFailure(
  response: Response,
  error: unknown,
  message: string,
): void {
  if (error instanceof AdminFailure)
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
      'ADMIN_CONFIGURATION_CONFLICT',
      'A conflicting role or policy already exists.',
    );
  sendError(response, 503, 'ADMIN_STORAGE_UNAVAILABLE', message);
}
class AdminFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
