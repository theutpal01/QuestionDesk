BEGIN;

ALTER TABLE question_revisions
  ADD COLUMN editor_payload jsonb NOT NULL DEFAULT '{}'::jsonb;

INSERT INTO public.schema_migrations (version) VALUES ('003_editor_payload');

COMMIT;
