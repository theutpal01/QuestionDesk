BEGIN;

ALTER TABLE rounds
  ADD COLUMN min_duration_seconds integer NOT NULL DEFAULT 1,
  ADD COLUMN max_duration_seconds integer NOT NULL DEFAULT 86400,
  ADD CONSTRAINT round_duration_limits_valid CHECK (
    min_duration_seconds BETWEEN 1 AND 86400
    AND max_duration_seconds BETWEEN min_duration_seconds AND 86400
  );

CREATE FUNCTION validate_question_revision_duration() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  minimum integer;
  maximum integer;
BEGIN
  SELECT r.min_duration_seconds, r.max_duration_seconds INTO minimum, maximum
    FROM questions q JOIN rounds r ON r.id = q.round_id
    WHERE q.id = NEW.question_id;
  IF NOT FOUND OR NEW.duration_seconds < minimum OR NEW.duration_seconds > maximum THEN
    RAISE EXCEPTION 'Question duration is outside the configured round limits';
  END IF;
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER question_revision_duration_limits
  AFTER INSERT ON question_revisions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION validate_question_revision_duration();

INSERT INTO schema_migrations (version) VALUES ('008_round_duration_limits')
ON CONFLICT (version) DO NOTHING;

COMMIT;
