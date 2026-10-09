BEGIN;

CREATE TABLE auth_rate_limits (
  key_hash bytea PRIMARY KEY CHECK (octet_length(key_hash) = 32),
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_rate_limits_expiry_idx ON auth_rate_limits (expires_at);

INSERT INTO public.schema_migrations (version) VALUES ('005_rate_limits');

COMMIT;
