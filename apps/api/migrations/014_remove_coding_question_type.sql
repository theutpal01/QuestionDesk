BEGIN;

UPDATE rounds
SET allowed_types = CASE
  WHEN cardinality(array_remove(allowed_types, 'CODING'::question_type)) = 0
    THEN ARRAY['MCQ'::question_type]
  ELSE array_remove(allowed_types, 'CODING'::question_type)
END
WHERE 'CODING'::question_type = ANY(allowed_types);

INSERT INTO public.schema_migrations (version)
VALUES ('014_remove_coding_question_type')
ON CONFLICT (version) DO NOTHING;

COMMIT;
