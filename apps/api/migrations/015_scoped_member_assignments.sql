BEGIN;

ALTER TABLE role_assignments DROP CONSTRAINT IF EXISTS role_assignments_check;
ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_check CHECK (
  (role = 'DOMAIN_LEAD' AND scope = 'R0_GENERAL' AND domain_id IS NOT NULL AND subdomain_id IS NULL) OR
  (role = 'DOMAIN_LEAD' AND scope = 'R1_SUBDOMAIN' AND domain_id IS NOT NULL AND subdomain_id IS NOT NULL) OR
  (role = 'MEMBER' AND scope = 'NONE' AND domain_id IS NULL AND subdomain_id IS NULL) OR
  (role = 'MEMBER' AND scope = 'R0_GENERAL' AND domain_id IS NOT NULL AND subdomain_id IS NULL) OR
  (role = 'MEMBER' AND scope = 'R1_SUBDOMAIN' AND domain_id IS NOT NULL AND subdomain_id IS NOT NULL) OR
  (role IN ('ADMIN', 'COMMUNITY_LEAD') AND scope = 'NONE' AND domain_id IS NULL AND subdomain_id IS NULL)
);

ALTER TABLE role_assignments
  ADD CONSTRAINT role_assignments_subdomain_domain_fk
  FOREIGN KEY (subdomain_id, domain_id) REFERENCES subdomains (id, domain_id);

INSERT INTO public.schema_migrations (version) VALUES ('015_scoped_member_assignments')
ON CONFLICT (version) DO NOTHING;

COMMIT;
