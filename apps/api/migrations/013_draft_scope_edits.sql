BEGIN;

CREATE OR REPLACE FUNCTION prevent_question_identity_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.author_id IS DISTINCT FROM OLD.author_id THEN
    RAISE EXCEPTION 'Question author is immutable; create a new question instead';
  END IF;
  IF (NEW.round_id IS DISTINCT FROM OLD.round_id OR NEW.type IS DISTINCT FROM OLD.type OR
      NEW.domain_id IS DISTINCT FROM OLD.domain_id OR NEW.subdomain_id IS DISTINCT FROM OLD.subdomain_id)
     AND (OLD.status NOT IN ('DRAFT', 'CHANGES_REQUESTED_LEAD', 'CHANGES_REQUESTED_ADMIN') OR NEW.status <> 'DRAFT') THEN
    RAISE EXCEPTION 'Question scope can only change while a draft or changes-requested question is being edited';
  END IF;
  RETURN NEW;
END;
$$;

INSERT INTO public.schema_migrations (version)
VALUES ('013_draft_scope_edits')
ON CONFLICT (version) DO NOTHING;

COMMIT;
