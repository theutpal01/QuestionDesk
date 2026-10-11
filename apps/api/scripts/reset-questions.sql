-- QuestionDesk local database reset. Run with psql, not a generic SQL client.
-- Default mode is read-only. To execute, require both:
--   -v confirm_question_reset=true -v expected_question_count=<count from dry run>
-- This clears QuestionDesk questions and their workflow/sync queue rows only.
-- It preserves users, role_assignments, catalogs, rounds, integration settings,
-- and immutable audit_events. It does not change Google Sheets or Recruitment.

\set ON_ERROR_STOP on

\echo 'Question reset preflight (read-only):'

SELECT 'questions' AS data, COUNT(*) AS rows FROM public.questions
UNION ALL SELECT 'question_revisions', COUNT(*) FROM public.question_revisions
UNION ALL SELECT 'question_options', COUNT(*) FROM public.question_options
UNION ALL SELECT 'attachments', COUNT(*) FROM public.attachments
UNION ALL SELECT 'review_assignments', COUNT(*) FROM public.review_assignments
UNION ALL SELECT 'review_actions', COUNT(*) FROM public.review_actions
UNION ALL SELECT 'sheet_sync_jobs', COUNT(*) FROM public.sheet_sync_jobs
UNION ALL
  SELECT 'question_outbox_events', COUNT(*) FROM public.outbox_events
  WHERE left(event_type, 9) = 'QUESTION_';

SELECT
  (SELECT COUNT(*) FROM public.users) AS users_preserved,
  (SELECT COUNT(*) FROM public.role_assignments) AS role_assignments_preserved;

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
    SELECT 'recruitment_sync_items' AS data, COUNT(*) AS rows
      FROM public.recruitment_sync_items
    UNION ALL SELECT 'recruitment_sync_jobs', COUNT(*)
      FROM public.recruitment_sync_jobs
    UNION ALL SELECT 'recruitment_withdrawal_jobs', COUNT(*)
      FROM public.recruitment_withdrawal_jobs;
  \else
    \echo 'ERROR: Recruitment sync schema is partially present; no cleanup was run.'
    \quit 3
  \endif
\endif

\if :{?confirm_question_reset}
  \if :confirm_question_reset
    \if :{?expected_question_count}
      \echo 'Confirmation provided. Acquiring worker locks and preparing cleanup.'
    \else
      \echo 'ERROR: pass -v expected_question_count=<count from this preflight>.'
      \quit 3
    \endif
  \else
    \echo 'Dry run only. No rows changed. To execute, pass -v confirm_question_reset=true and the expected question count.'
  \endif
\else
  \echo 'Dry run only. No rows changed. To execute, pass -v confirm_question_reset=true and the expected question count.'
\endif

\if :{?confirm_question_reset}
  \if :confirm_question_reset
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
      SELECT id FROM public.questions;
    CREATE TEMP TABLE reset_revision_ids ON COMMIT DROP AS
      SELECT id FROM public.question_revisions
      WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids);

    \echo 'Locked question count:'
    SELECT COUNT(*) AS question_count FROM pg_temp.reset_question_ids;

    SELECT (
      :'expected_question_count'::bigint =
      (SELECT COUNT(*) FROM pg_temp.reset_question_ids)
    ) AS question_count_matches
    \gset
    \if :question_count_matches
    \else
      \echo 'ERROR: question count changed since preflight. No cleanup was run.'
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
        RAISE EXCEPTION 'A Sheets job is still SYNCING; resolve it before reset.';
      END IF;
    END
    $$;

    \if :has_recruitment_sync
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM public.recruitment_sync_jobs WHERE status = 'SENDING'
        ) OR EXISTS (
          SELECT 1 FROM public.recruitment_withdrawal_jobs WHERE status = 'SENDING'
        ) THEN
          RAISE EXCEPTION 'A Recruitment job is still SENDING; resolve it before reset.';
        END IF;
      END
      $$;

      DELETE FROM public.recruitment_sync_items;
      DELETE FROM public.recruitment_withdrawal_jobs;
      DELETE FROM public.recruitment_sync_jobs;
    \endif

    DELETE FROM public.sheet_sync_jobs
    WHERE question_id IN (SELECT id FROM pg_temp.reset_question_ids);

    DELETE FROM public.outbox_events
    WHERE left(event_type, 9) = 'QUESTION_';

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
    BEGIN
      IF EXISTS (SELECT 1 FROM public.questions)
         OR EXISTS (SELECT 1 FROM public.question_revisions)
         OR EXISTS (SELECT 1 FROM public.question_options)
         OR EXISTS (SELECT 1 FROM public.attachments)
         OR EXISTS (SELECT 1 FROM public.review_assignments)
         OR EXISTS (SELECT 1 FROM public.review_actions)
         OR EXISTS (SELECT 1 FROM public.sheet_sync_jobs) THEN
        RAISE EXCEPTION 'Post-cleanup verification failed.';
      END IF;
    END
    $$;

    \if :has_recruitment_sync
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM public.recruitment_sync_items)
           OR EXISTS (SELECT 1 FROM public.recruitment_sync_jobs)
           OR EXISTS (SELECT 1 FROM public.recruitment_withdrawal_jobs) THEN
          RAISE EXCEPTION 'Recruitment cleanup verification failed.';
        END IF;
      END
      $$;
    \endif

    COMMIT;
    SELECT pg_advisory_unlock(1273478503, 82221) AS sheets_worker_lock_released;
    SELECT pg_advisory_unlock(1273478503, 82222) AS recruitment_worker_lock_released;
    \echo 'Question data and local workflow queues were cleared. Users and role assignments were not modified.'
  \endif
\endif
