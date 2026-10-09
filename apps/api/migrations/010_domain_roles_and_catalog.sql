BEGIN;

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'COMMUNITY_LEAD';
COMMIT;

BEGIN;

ALTER TABLE role_assignments DROP CONSTRAINT role_assignments_check;
ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_check CHECK (
  (role = 'DOMAIN_LEAD' AND scope = 'R0_GENERAL' AND subdomain_id IS NULL) OR
  (role = 'DOMAIN_LEAD' AND scope = 'R1_SUBDOMAIN' AND subdomain_id IS NOT NULL) OR
  (role IN ('MEMBER', 'ADMIN', 'COMMUNITY_LEAD') AND scope = 'NONE' AND subdomain_id IS NULL)
);

INSERT INTO round_subdomains (round_id, subdomain_id)
SELECT r.id, sd.id FROM rounds r CROSS JOIN subdomains sd
JOIN domains d ON d.id = sd.domain_id
WHERE r.code = 'R1' AND r.enabled AND sd.enabled AND d.enabled
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION validate_question_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  round_code question_round;
  allowed question_type[];
  domain_category text;
  subdomain_domain uuid;
BEGIN
  SELECT code, allowed_types INTO round_code, allowed FROM rounds WHERE id = NEW.round_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Question round is missing or disabled'; END IF;
  SELECT category INTO domain_category FROM domains WHERE id = NEW.domain_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Question domain is missing or disabled'; END IF;
  IF NOT NEW.type = ANY(allowed) THEN RAISE EXCEPTION 'Question type is not enabled for this round'; END IF;
  IF round_code = 'R0' THEN
    IF NEW.type <> 'MCQ' OR NEW.subdomain_id IS NOT NULL THEN
      RAISE EXCEPTION 'Round 0 questions must be general MCQs without a subdomain';
    END IF;
  ELSE
    IF NEW.subdomain_id IS NULL THEN RAISE EXCEPTION 'Round 1 requires a domain subdomain'; END IF;
    SELECT domain_id INTO subdomain_domain FROM subdomains WHERE id = NEW.subdomain_id AND enabled;
    IF NOT FOUND OR subdomain_domain <> NEW.domain_id THEN
      RAISE EXCEPTION 'Round 1 subdomain must belong to the selected enabled domain';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM round_subdomains WHERE round_id = NEW.round_id AND subdomain_id = NEW.subdomain_id) THEN
      RAISE EXCEPTION 'Round 1 subdomain is not enabled for this round';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

INSERT INTO public.schema_migrations (version) VALUES ('010_domain_roles_and_catalog');
COMMIT;
