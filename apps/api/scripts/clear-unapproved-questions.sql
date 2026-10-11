-- Remove QuestionDesk questions whose status is not APPROVED.
-- Run with psql through reset-questions.mjs; default mode is read-only.
-- Execution requires an explicit confirmation and the dry-run row count.
-- Users, roles, APPROVED questions, catalogs, rounds, integration settings,
-- and immutable audit_events are preserved. External systems are not changed.

\set ON_ERROR_STOP on

\echo 'Unapproved-question cleanup preflight (read-only):'

SELECT status, COUNT(*) AS question_count
FROM public.questions
WHERE status <> 'APPROVED'
GROUP BY status
ORDER BY status;

SELECT COUNT(*) AS unapproved_question_count
FROM public.questions
WHERE status <> 'APPROVED';

SELECT
  (SELECT COUNT(*) FROM public.users) AS users_preserved,
  (SELECT COUNT(*) FROM public.role_assignments) AS role_assignments_preserved,
  (SELECT COUNT(*) FROM public.questions WHERE status = 'APPROVED') AS approved_questions_preserved;

SELECT
  (to_regclass('public.recruitment_sync_items') IS NOT NULL
   AND to_regclass('public.recruitment_sync_jobs') IS NOT NULL
   AND to_regclass('public.recruitment_withdrawal_jobs') IS NOT NULL) AS has_recruitment_sync,
  (to_regclass('public.recruitment_sync_items') IS NOT NULL
   OR to_regclass('public.recruitment_sync_jobs') IS NOT NULL
   OR to_regclass('public.recruitment_withdrawal_jobs') IS NOT NULL) AS has_any_recruitment_sync
\gset

\if :has_any_recruitment_sync
  \if :has_recruitment_sync
    SELECT
      (SELECT COUNT(*) FROM public.recruitment_sync_items i
       JOIN public.questions q ON q.id = i.question_id
       WHERE q.status <> 'APPROVED') AS unapproved_recruitment_items,
      (SELECT COUNT(*) FROM public.recruitment_withdrawal_jobs w
       JOIN public.questions q ON q.id = w.source_question_id
       WHERE q.status <> 'APPROVED') AS unapproved_withdrawal_jobs;
  \else
    \echo 'ERROR: Recruitment sync schema is partially present; no cleanup was run.'
    \quit 3
  \endif
\endif

\if :{?confirm_unapproved_cleanup}
  \if :confirm_unapproved_cleanup
    \if :{?expected_unapproved_count}
      \echo 'Confirmation provided. Acquiring worker locks and preparing cleanup.'
    \else
      \echo 'ERROR: pass -v expected_unapproved_count=<count from this dry run>.'
      \quit 3
    \endif
  \else
    \echo 'Dry run only. No rows changed. To execute, pass --confirm <unapproved-question-count>.'
  \endif
\else
  \echo 'Dry run only. No rows changed. To execute, pass --confirm <unapproved-question-count>.'
\endif

\if :{?confirm_unapproved_cleanup}
  \if :confirm_unapproved_cleanup
    SELECT pg_try_advisory_lock(1273478503, 82221) AS sheets_worker_lock_acquired
    \gset
    \if :sheets_worker_lock_acquired
    \else
      \echo 'ERROR: the Sheets worker is active. Stop it and retry; no cleanup was run.'
      \quit 3
    \endif

    SELECT pg_try_advisory_lock(1273478503, 82222) AS recruitment_worker_lock_acquired
    \gset
    \if :recruitment_worker_lock_acquired
    \else
      \echo 'ERROR: the Recruitment worker is active. Stop it and retry; no cleanup was run.'
      \quit 3
    \endif

    BEGIN ISOLATION LEVEL SERIALIZABLE;
    SET LOCAL lock_timeout = '5s';
    LOCK TABLE
      public.questions,
      public.question_revisions,
      public.question_options,
      public.attachments,
      public.review_assignments,
      public.review_actions,
      public.sheet_sync_jobs,
      public.outbox_events
    IN SHARE ROW EXCLUSIVE MODE;

    \if :has_recruitment_sync
      LOCK TABLE
        public.recruitment_sync_items,
        public.recruitment_sync_jobs,
        public.recruitment_withdrawal_jobs
      IN SHARE ROW EXCLUSIVE MODE;
    \endif

    CREATE TEMP TABLE reset_question_ids ON COMMIT DROP AS
      SELECT id FROM public.questions WHERE status <> 'APPROVED';
    CREATE TEMP TABLE reset_revision_ids ON COMMIT DROP AS
      SELECT id FROM public.question_revisions
      WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids);
    CREATE TEMP TABLE preserved_approved_count ON COMMIT DROP AS
      SELECT COUNT(*) AS count FROM public.questions WHERE status = 'APPROVED';

    SELECT COUNT(*) AS unapproved_question_count
    FROM pg_temp.reset_question_ids;
    SELECT (
      :'expected_unapproved_count'::bigint =
      (SELECT COUNT(*) FROM pg_temp.reset_question_ids)
    ) AS question_count_matches
    \gset
    \if :question_count_matches
    \else
      \echo 'ERROR: unapproved question count changed since dry run. No cleanup was run.'
      ROLLBACK;
      \quit 3
    \endif

    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM public.sheet_sync_jobs
        WHERE status = 'SYNCING'
          AND question_id IN (SELECT id FROM pg_temp.reset_question_ids)
      ) THEN
        RAISE EXCEPTION 'A Sheets job for an unapproved question is still SYNCING.';
      END IF;
    END
    $$;

    \if :has_recruitment_sync
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM public.recruitment_sync_jobs j
          JOIN public.recruitment_sync_items i ON i.job_id = j.id
          WHERE j.status = 'SENDING'
            AND i.question_id IN (SELECT id FROM pg_temp.reset_question_ids)
        ) OR EXISTS (
          SELECT 1 FROM public.recruitment_withdrawal_jobs w
          WHERE w.status = 'SENDING'
            AND w.source_question_id IN (SELECT id FROM pg_temp.reset_question_ids)
        ) THEN
          RAISE EXCEPTION 'A Recruitment job for an unapproved question is still SENDING.';
        END IF;

        IF EXISTS (
          SELECT 1
          FROM public.recruitment_sync_items target_item
          JOIN public.recruitment_sync_items other_item
            ON other_item.job_id = target_item.job_id
          WHERE target_item.question_id IN (SELECT id FROM pg_temp.reset_question_ids)
            AND other_item.question_id NOT IN (SELECT id FROM pg_temp.reset_question_ids)
        ) THEN
          RAISE EXCEPTION 'A Recruitment batch contains both approved and unapproved questions; resolve the mixed batch before cleanup.';
        END IF;
      END
      $$;

      CREATE TEMP TABLE reset_recruitment_job_ids ON COMMIT DROP AS
        SELECT DISTINCT job_id
        FROM public.recruitment_sync_items
        WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids);

      DELETE FROM public.recruitment_sync_items
      WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids);
      DELETE FROM public.recruitment_withdrawal_jobs
      WHERE source_question_id IN (SELECT id FROM pg_temp.reset_question_ids);
      DELETE FROM public.recruitment_sync_jobs j
      WHERE j.id IN (SELECT job_id FROM pg_temp.reset_recruitment_job_ids)
        AND NOT EXISTS (
          SELECT 1 FROM public.recruitment_sync_items i WHERE i.job_id = j.id
        );
    \endif

    DELETE FROM public.sheet_sync_jobs
    WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids);
    DELETE FROM public.outbox_events
    WHERE left(event_type, 9) = 'QUESTION_'
      AND aggregate_id IN (SELECT id FROM pg_temp.reset_question_ids);

    ALTER TABLE public.review_actions
      DISABLE TRIGGER review_actions_immutable;
    ALTER TABLE public.attachments
      DISABLE TRIGGER attachments_immutable;
    ALTER TABLE public.question_options
      DISABLE TRIGGER question_options_immutable;
    ALTER TABLE public.question_revisions
      DISABLE TRIGGER question_revisions_immutable;

    DELETE FROM public.review_assignments
    WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids);
    DELETE FROM public.review_actions
    WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids);
    DELETE FROM public.attachments
    WHERE revision_id IN (SELECT id FROM pg_temp.reset_revision_ids);
    DELETE FROM public.question_options
    WHERE revision_id IN (SELECT id FROM pg_temp.reset_revision_ids);
    DELETE FROM public.question_revisions
    WHERE id IN (SELECT id FROM pg_temp.reset_revision_ids);
    DELETE FROM public.questions
    WHERE id IN (SELECT id FROM pg_temp.reset_question_ids);

    SET CONSTRAINTS ALL IMMEDIATE;

    ALTER TABLE public.review_actions
      ENABLE TRIGGER review_actions_immutable;
    ALTER TABLE public.attachments
      ENABLE TRIGGER attachments_immutable;
    ALTER TABLE public.question_options
      ENABLE TRIGGER question_options_immutable;
    ALTER TABLE public.question_revisions
      ENABLE TRIGGER question_revisions_immutable;

    DO $$
    DECLARE
      original_approved_count bigint;
      current_approved_count bigint;
    BEGIN
      SELECT count INTO original_approved_count
      FROM pg_temp.preserved_approved_count;
      SELECT COUNT(*) INTO current_approved_count
      FROM public.questions WHERE status = 'APPROVED';

      IF EXISTS (SELECT 1 FROM public.questions
                 WHERE id IN (SELECT id FROM pg_temp.reset_question_ids))
         OR current_approved_count <> original_approved_count
         OR EXISTS (SELECT 1 FROM public.question_revisions
                    WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids))
         OR EXISTS (SELECT 1 FROM public.sheet_sync_jobs
                    WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids)) THEN
        RAISE EXCEPTION 'Post-cleanup verification failed.';
      END IF;
    END
    $$;

    \if :has_recruitment_sync
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM public.recruitment_sync_items
                   WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids))
           OR EXISTS (SELECT 1 FROM public.recruitment_withdrawal_jobs
                      WHERE source_question_id IN (SELECT id FROM pg_temp.reset_question_ids)) THEN
          RAISE EXCEPTION 'Recruitment cleanup verification failed.';
        END IF;
      END
      $$;
    \endif

    COMMIT;
    SELECT pg_advisory_unlock(1273478503, 82221) AS sheets_worker_lock_released;
    SELECT pg_advisory_unlock(1273478503, 82222) AS recruitment_worker_lock_released;
    \echo 'Unapproved questions and their local workflow rows were cleared. Approved questions, users, and roles were preserved.'
  \endif
\endif
