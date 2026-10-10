BEGIN;

UPDATE rounds
SET label = CASE code
  WHEN 'R0' THEN 'Round 0: General'
  WHEN 'R1' THEN 'Round 1: By subdomain'
END
WHERE code IN ('R0', 'R1');

INSERT INTO round_subdomains (round_id, subdomain_id)
SELECT rounds.id, subdomains.id
FROM rounds
CROSS JOIN subdomains
JOIN domains ON domains.id = subdomains.domain_id
WHERE rounds.code = 'R1'
  AND rounds.enabled
  AND subdomains.enabled
  AND domains.enabled
ON CONFLICT DO NOTHING;

INSERT INTO public.schema_migrations (version)
VALUES ('012_all_domain_question_scopes')
ON CONFLICT (version) DO NOTHING;

COMMIT;
