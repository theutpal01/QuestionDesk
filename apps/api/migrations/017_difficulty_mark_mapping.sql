BEGIN;

ALTER TABLE rounds
  ADD COLUMN IF NOT EXISTS difficulty_marks jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'rounds_difficulty_marks_valid'
      AND conrelid = 'rounds'::regclass
  ) THEN
    ALTER TABLE rounds
      ADD CONSTRAINT rounds_difficulty_marks_valid CHECK (
        difficulty_marks IS NULL OR (
          jsonb_typeof(difficulty_marks) = 'object'
          AND difficulty_marks ?& ARRAY['EASY', 'MEDIUM', 'HARD']
          AND difficulty_marks - 'EASY' - 'MEDIUM' - 'HARD' = '{}'::jsonb
          AND (difficulty_marks->>'EASY') ~ '^[1-9][0-9]{0,4}$'
          AND (difficulty_marks->>'MEDIUM') ~ '^[1-9][0-9]{0,4}$'
          AND (difficulty_marks->>'HARD') ~ '^[1-9][0-9]{0,4}$'
          AND (difficulty_marks->>'EASY')::integer <= 10000
          AND (difficulty_marks->>'MEDIUM')::integer <= 10000
          AND (difficulty_marks->>'HARD')::integer <= 10000
        )
      );
  END IF;
END;
$$;

INSERT INTO public.schema_migrations (version)
VALUES ('017_difficulty_mark_mapping')
ON CONFLICT (version) DO NOTHING;

COMMIT;
