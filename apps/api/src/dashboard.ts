import { Router } from 'express';
import { query } from './db.js';
import { requireAuth } from './auth.js';

const router = Router();
router.use(requireAuth);

function memberVisibleStatus(status: string): string {
  return status === 'DRAFT' || status.startsWith('CHANGES_REQUESTED_')
    ? status
    : 'SUBMITTED';
}

router.get('/me', async (request, response) => {
  const auth = request.auth!;
  const isAdmin = auth.roles.some(
    (role) => role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD',
  );
  const isLead = auth.roles.some((role) => role.role === 'DOMAIN_LEAD');
  try {
    const [summary, questions, queue] = await Promise.all([
      query(
        `SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status = 'DRAFT')::int AS drafts,
          count(*) FILTER (WHERE status IN ('CHANGES_REQUESTED_LEAD', 'CHANGES_REQUESTED_ADMIN'))::int AS changes_requested,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM audit_events e WHERE e.entity_type = 'QUESTION' AND e.entity_id = q.id
            AND e.action IN ('QUESTION_SUBMITTED', 'ADMIN_LATE_SUBMISSION_EXCEPTION') AND e.summary->>'revisionId' = q.current_revision_id::text))::int AS submitted
        FROM questions q WHERE q.author_id = $1 AND q.deleted_at IS NULL`,
        [auth.userId],
      ),
      query(
        `SELECT q.id, r.title, q.status::text AS status, rd.code AS round, sd.name AS subdomain,
          q.updated_at, r.created_at AS revision_updated_at
        FROM questions q JOIN question_revisions r ON r.id = q.current_revision_id JOIN rounds rd ON rd.id = q.round_id
        LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
        WHERE q.author_id = $1 AND q.deleted_at IS NULL
        ORDER BY CASE WHEN $2::boolean THEN q.updated_at ELSE r.created_at END DESC LIMIT 8`,
        [auth.userId, isAdmin],
      ),
      isLead || isAdmin
        ? query(
            `SELECT count(DISTINCT q.id)::int AS count FROM questions q
        JOIN question_revisions r ON r.id = q.current_revision_id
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
        )`,
            [auth.userId, isAdmin],
          )
        : Promise.resolve({ rows: [{ count: 0 }] }),
    ]);
    const metrics = summary.rows[0] ?? {};
    response.json({
      data: {
        metrics: {
          total: metrics.total ?? 0,
          drafts: metrics.drafts ?? 0,
          changesRequested: metrics.changes_requested ?? 0,
          submitted: metrics.submitted ?? 0,
        },
        recentQuestions: questions.rows.map((row) => ({
          id: row.id,
          title: row.title,
          status: !isAdmin ? memberVisibleStatus(row.status) : row.status,
          round: row.round,
          subdomain: row.subdomain,
          updatedAt: !isAdmin ? row.revision_updated_at : row.updated_at,
        })),
        reviewQueueCount: queue.rows[0]?.count ?? 0,
      },
    });
  } catch {
    response.status(503).json({
      error: {
        code: 'DASHBOARD_UNAVAILABLE',
        message: 'Your workspace summary could not be loaded.',
      },
    });
  }
});

export default router;
