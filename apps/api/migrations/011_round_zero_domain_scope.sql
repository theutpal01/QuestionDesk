BEGIN;

ALTER TABLE role_assignments
  ADD COLUMN IF NOT EXISTS domain_id uuid REFERENCES domains(id);

UPDATE role_assignments ra
SET domain_id = d.id
FROM domains d
WHERE ra.role = 'DOMAIN_LEAD'
  AND ra.scope = 'R0_GENERAL'
  AND d.slug = 'technical'
  AND ra.domain_id IS NULL;

UPDATE role_assignments ra
SET domain_id = sd.domain_id
FROM subdomains sd
WHERE ra.role = 'DOMAIN_LEAD'
  AND ra.scope = 'R1_SUBDOMAIN'
  AND ra.subdomain_id = sd.id
  AND ra.domain_id IS NULL;

ALTER TABLE role_assignments DROP CONSTRAINT IF EXISTS role_assignments_check;
ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_check CHECK (
  (role = 'DOMAIN_LEAD' AND scope = 'R0_GENERAL' AND domain_id IS NOT NULL AND subdomain_id IS NULL) OR
  (role = 'DOMAIN_LEAD' AND scope = 'R1_SUBDOMAIN' AND domain_id IS NOT NULL AND subdomain_id IS NOT NULL) OR
  (role IN ('MEMBER', 'ADMIN', 'COMMUNITY_LEAD') AND scope = 'NONE' AND domain_id IS NULL AND subdomain_id IS NULL)
);

DROP INDEX IF EXISTS role_assignments_unique_scope;
CREATE UNIQUE INDEX role_assignments_unique_scope ON role_assignments
  (user_id, role, scope, coalesce(domain_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(subdomain_id, '00000000-0000-0000-0000-000000000000'::uuid));
DROP INDEX IF EXISTS role_assignments_scope_idx;
CREATE INDEX role_assignments_scope_idx ON role_assignments (scope, domain_id, subdomain_id) WHERE role = 'DOMAIN_LEAD';

CREATE OR REPLACE FUNCTION validate_question_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  round_code question_round;
  allowed question_type[];
  subdomain_domain uuid;
BEGIN
  SELECT code, allowed_types INTO round_code, allowed FROM rounds WHERE id = NEW.round_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Question round is missing or disabled'; END IF;
  IF NOT EXISTS (SELECT 1 FROM domains WHERE id = NEW.domain_id AND enabled) THEN
    RAISE EXCEPTION 'Question domain is missing or disabled';
  END IF;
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

INSERT INTO public.schema_migrations (version) VALUES ('011_round_zero_domain_scope')
ON CONFLICT (version) DO NOTHING;

COMMIT;
