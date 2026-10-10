BEGIN;

INSERT INTO domains (slug, name, category, sort_order) VALUES
  ('technical', 'Technical', 'TECHNICAL', 1),
  ('design', 'Design', 'DESIGN', 2),
  ('management', 'Management', 'MANAGEMENT', 3)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO subdomains (domain_id, slug, name, sort_order)
SELECT d.id, seed.slug, seed.name, seed.sort_order
FROM domains d
CROSS JOIN (VALUES
  ('python', 'Python', 1),
  ('frontend', 'Frontend', 2),
  ('backend', 'Backend', 3),
  ('ai-ml', 'AI/ML', 4),
  ('game-development', 'Game Development', 5),
  ('cybersecurity', 'Cybersecurity', 6),
  ('app-development', 'App Development', 7)
) AS seed(slug, name, sort_order)
WHERE d.slug = 'technical'
ON CONFLICT (domain_id, slug) DO NOTHING;

INSERT INTO subdomains (domain_id, slug, name, sort_order)
SELECT d.id, seed.slug, seed.name, seed.sort_order
FROM domains d
CROSS JOIN (VALUES
  ('graphics-ui-ux', 'Graphics / UI/UX', 1),
  ('video-editing', 'Video Editing / 3D', 2)
) AS seed(slug, name, sort_order)
WHERE d.slug = 'design'
ON CONFLICT (domain_id, slug) DO NOTHING;

INSERT INTO subdomains (domain_id, slug, name, sort_order)
SELECT d.id, seed.slug, seed.name, seed.sort_order
FROM domains d
CROSS JOIN (VALUES
  ('digital-marketing', 'Digital Marketing', 1),
  ('content', 'Content', 2),
  ('sponsorships', 'Sponsorships', 3),
  ('operations', 'Operations', 4)
) AS seed(slug, name, sort_order)
WHERE d.slug = 'management'
ON CONFLICT (domain_id, slug) DO NOTHING;

INSERT INTO rounds (code, label, allowed_types) VALUES
  ('R0', 'Round 0: General', ARRAY['MCQ']::question_type[]),
  ('R1', 'Round 1: By subdomain', ARRAY['MCQ', 'CODING', 'WRITTEN']::question_type[])
ON CONFLICT (code) DO NOTHING;

-- Contribution policies are intentionally not seeded. Each one must explicitly
-- select its counting rule, minimum, deadline and late-submission behavior.

INSERT INTO public.schema_migrations (version) VALUES ('002_seed_catalog');

COMMIT;
