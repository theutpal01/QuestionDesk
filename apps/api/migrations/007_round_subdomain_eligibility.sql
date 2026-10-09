BEGIN;

CREATE TABLE round_subdomains (
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  subdomain_id uuid NOT NULL REFERENCES subdomains(id) ON DELETE CASCADE,
  PRIMARY KEY (round_id, subdomain_id)
);
CREATE INDEX round_subdomains_by_subdomain ON round_subdomains (subdomain_id, round_id);

INSERT INTO round_subdomains (round_id, subdomain_id)
SELECT r.id, sd.id
FROM rounds r
JOIN subdomains sd ON sd.enabled
JOIN domains d ON d.id = sd.domain_id AND d.enabled AND d.category = 'TECHNICAL'
WHERE r.code = 'R1'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION validate_question_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  round_code question_round;
  allowed question_type[];
  domain_category text;
  subdomain_domain uuid;
BEGIN
  SELECT code, allowed_types INTO round_code, allowed
    FROM rounds WHERE id = NEW.round_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Question round is missing or disabled'; END IF;
  SELECT category INTO domain_category FROM domains WHERE id = NEW.domain_id AND enabled;
  IF NOT FOUND OR domain_category <> 'TECHNICAL' THEN
    RAISE EXCEPTION 'Recruitment questions must be in the enabled Technical domain';
  END IF;
  IF NOT NEW.type = ANY(allowed) THEN RAISE EXCEPTION 'Question type is not enabled for this round'; END IF;
  IF round_code = 'R0' THEN
    IF NEW.type <> 'MCQ' OR NEW.subdomain_id IS NOT NULL THEN
      RAISE EXCEPTION 'Round 0 questions must be general technical MCQs';
    END IF;
  ELSE
    IF NEW.subdomain_id IS NULL THEN RAISE EXCEPTION 'Round 1 requires a technical subdomain'; END IF;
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

INSERT INTO schema_migrations (version) VALUES ('007_round_subdomain_eligibility')
ON CONFLICT (version) DO NOTHING;

COMMIT;
