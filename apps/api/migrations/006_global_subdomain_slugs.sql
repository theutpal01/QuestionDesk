BEGIN;

CREATE UNIQUE INDEX subdomains_slug_uidx ON subdomains (slug);

INSERT INTO public.schema_migrations (version) VALUES ('006_global_subdomain_slugs');

COMMIT;
