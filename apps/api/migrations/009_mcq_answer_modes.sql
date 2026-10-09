BEGIN;

ALTER TABLE rounds
  ADD COLUMN IF NOT EXISTS mcq_answer_modes text[] NOT NULL DEFAULT ARRAY['single', 'multiple']::text[];

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rounds_mcq_answer_modes_valid' AND conrelid = 'public.rounds'::regclass) THEN
    ALTER TABLE rounds ADD CONSTRAINT rounds_mcq_answer_modes_valid CHECK (
      cardinality(mcq_answer_modes) BETWEEN 1 AND 2 AND
      mcq_answer_modes <@ ARRAY['single', 'multiple']::text[]
    );
  END IF;
END;
$$;

-- Existing questions remain single-answer MCQs and become editable with the new contract.
-- This is a one-time schema conversion of immutable history; normal application writes
-- remain protected by the immutability trigger.
ALTER TABLE question_revisions DISABLE TRIGGER question_revisions_immutable;
UPDATE question_revisions
SET candidate_payload = candidate_payload || jsonb_build_object('answerMode', 'single'),
    editor_payload = CASE WHEN editor_payload ? 'correctOptionId'
      THEN (editor_payload - 'correctOptionId') || jsonb_build_object(
        'answerMode', 'single', 'correctOptionIds', jsonb_build_array(editor_payload->'correctOptionId'))
      ELSE editor_payload END,
    private_payload = CASE WHEN private_payload ? 'correctOptionId'
      THEN (private_payload - 'correctOptionId') || jsonb_build_object(
        'answerMode', 'single', 'correctOptionIds', jsonb_build_array(private_payload->'correctOptionId'))
      ELSE private_payload END
WHERE candidate_payload->>'type' = 'mcq';
ALTER TABLE question_revisions ENABLE TRIGGER question_revisions_immutable;

CREATE OR REPLACE FUNCTION validate_revision_structure() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kind question_type;
  option_count integer;
  correct_count integer;
  answer_mode text;
BEGIN
  SELECT type INTO kind FROM questions WHERE id = NEW.question_id;
  SELECT count(*), count(*) FILTER (WHERE is_correct)
    INTO option_count, correct_count FROM question_options WHERE revision_id = NEW.id;
  answer_mode := NEW.private_payload->>'answerMode';
  IF kind = 'MCQ' AND (
    option_count <> 4 OR answer_mode IS NULL OR answer_mode NOT IN ('single', 'multiple') OR
    (answer_mode = 'single' AND correct_count <> 1) OR
    (answer_mode = 'multiple' AND correct_count < 2)
  ) THEN
    RAISE EXCEPTION 'MCQ revisions require four options and a valid single or multiple answer key';
  ELSIF kind <> 'MCQ' AND option_count <> 0 THEN
    RAISE EXCEPTION 'Only MCQ revisions may have options';
  END IF;
  IF EXISTS (
    SELECT 1 FROM question_options o
    WHERE o.revision_id = NEW.id AND length(trim(o.text_markdown)) = 0
      AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.option_id = o.id)
  ) THEN
    RAISE EXCEPTION 'Each MCQ option requires text, an image, or both';
  END IF;
  RETURN NEW;
END;
$$;

INSERT INTO public.schema_migrations (version)
VALUES ('009_mcq_answer_modes')
ON CONFLICT (version) DO NOTHING;

COMMIT;
