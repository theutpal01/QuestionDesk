BEGIN;

CREATE TABLE IF NOT EXISTS recruitment_catalog_cache (
  object_type text NOT NULL CHECK (object_type IN ('DOMAIN', 'SUBDOMAIN')),
  target_id text NOT NULL,
  slug text NOT NULL,
  name text NOT NULL,
  parent_target_id text,
  enabled boolean NOT NULL DEFAULT true,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (object_type, target_id)
);

CREATE TABLE IF NOT EXISTS recruitment_catalog_mappings (
  object_type text NOT NULL CHECK (object_type IN ('DOMAIN', 'SUBDOMAIN')),
  questiondesk_id uuid NOT NULL,
  recruitment_id text NOT NULL,
  target_label text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (object_type, questiondesk_id),
  FOREIGN KEY (object_type, recruitment_id)
    REFERENCES recruitment_catalog_cache(object_type, target_id)
);

CREATE TABLE IF NOT EXISTS recruitment_sync_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_batch_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  environment text NOT NULL,
  status text NOT NULL CHECK (status IN ('QUEUED', 'SENDING', 'STAGED', 'PARTIAL', 'REJECTED', 'FAILED')),
  request_payload jsonb NOT NULL,
  request_digest char(64) NOT NULL,
  item_count integer NOT NULL CHECK (item_count BETWEEN 1 AND 100),
  response_payload jsonb,
  last_error_code text,
  last_error_detail text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recruitment_sync_jobs_due_idx
  ON recruitment_sync_jobs (next_attempt_at, created_at)
  WHERE status IN ('QUEUED', 'SENDING', 'FAILED');

CREATE TABLE IF NOT EXISTS recruitment_sync_items (
  job_id uuid NOT NULL REFERENCES recruitment_sync_jobs(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES questions(id),
  revision_id uuid NOT NULL REFERENCES question_revisions(id),
  item_index integer NOT NULL CHECK (item_index >= 0),
  status text NOT NULL CHECK (status IN ('QUEUED', 'STAGED', 'ALREADY_STAGED', 'REJECTED', 'WITHDRAWN')),
  target_item_id text,
  error_code text,
  error_detail text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, question_id, revision_id),
  UNIQUE (job_id, item_index)
);

CREATE TABLE IF NOT EXISTS recruitment_withdrawal_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_operation_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  source_question_id uuid NOT NULL REFERENCES questions(id),
  scope text NOT NULL CHECK (scope IN ('QUESTION', 'REVISION')),
  source_revision_id uuid REFERENCES question_revisions(id),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  request_digest char(64) NOT NULL,
  status text NOT NULL CHECK (status IN ('QUEUED', 'SENDING', 'SENT', 'FAILED')),
  response_payload jsonb,
  last_error_code text,
  last_error_detail text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'QUESTION' AND source_revision_id IS NULL) OR
         (scope = 'REVISION' AND source_revision_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS recruitment_withdrawals_due_idx
  ON recruitment_withdrawal_jobs (next_attempt_at, created_at)
  WHERE status IN ('QUEUED', 'SENDING', 'FAILED');

INSERT INTO public.schema_migrations (version)
VALUES ('016_recruitment_import')
ON CONFLICT (version) DO NOTHING;

COMMIT;
