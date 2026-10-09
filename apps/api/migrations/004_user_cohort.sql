BEGIN;

ALTER TABLE users ADD COLUMN cohort_key text;

INSERT INTO public.schema_migrations (version) VALUES ('004_user_cohort');

COMMIT;
