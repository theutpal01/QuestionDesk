BEGIN;

CREATE TABLE public.schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TYPE user_role AS ENUM ('MEMBER', 'DOMAIN_LEAD', 'ADMIN');
CREATE TYPE review_scope AS ENUM ('NONE', 'R0_GENERAL', 'R1_SUBDOMAIN');
CREATE TYPE question_round AS ENUM ('R0', 'R1');
CREATE TYPE question_type AS ENUM ('MCQ', 'CODING', 'WRITTEN');
CREATE TYPE question_status AS ENUM (
  'DRAFT', 'PENDING_LEAD', 'CHANGES_REQUESTED_LEAD', 'REJECTED_LEAD',
  'PENDING_ADMIN', 'CHANGES_REQUESTED_ADMIN', 'REJECTED_ADMIN', 'APPROVED'
);
CREATE TYPE difficulty_level AS ENUM ('EASY', 'MEDIUM', 'HARD');
CREATE TYPE contribution_counting_rule AS ENUM ('SUBMITTED', 'LEAD_APPROVED', 'FULLY_APPROVED');
CREATE TYPE review_stage AS ENUM ('LEAD', 'ADMIN');
CREATE TYPE review_decision AS ENUM ('APPROVE', 'REQUEST_CHANGES', 'REJECT');
CREATE TYPE attachment_location AS ENUM ('QUESTION', 'OPTION');
CREATE TYPE sheet_job_status AS ENUM ('PENDING', 'SYNCING', 'SYNCED', 'FAILED');

CREATE TABLE domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('TECHNICAL', 'DESIGN', 'MANAGEMENT')),
  sort_order integer NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE subdomains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id uuid NOT NULL REFERENCES domains(id),
  slug text NOT NULL,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, slug),
  UNIQUE (id, domain_id)
);

CREATE TABLE rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code question_round NOT NULL UNIQUE,
  label text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  allowed_types question_type[] NOT NULL,
  open_at timestamptz,
  close_at timestamptz,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  CHECK (cardinality(allowed_types) > 0),
  CHECK (open_at IS NULL OR close_at IS NULL OR close_at > open_at)
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  google_sub text UNIQUE,
  email text NOT NULL,
  email_normalized text GENERATED ALWAYS AS (lower(email)) STORED,
  email_verified boolean NOT NULL DEFAULT false,
  display_name text NOT NULL,
  avatar_url text,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (email_normalized)
);

CREATE TABLE oauth_transactions (
  state_hash bytea PRIMARY KEY,
  nonce text NOT NULL,
  pkce_verifier text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_transactions_expiry_idx ON oauth_transactions (expires_at);

CREATE TABLE auth_sessions (
  token_hash bytea PRIMARY KEY,
  csrf_token_hash bytea NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE membership_allowlist (
  email text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  approved_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email = lower(email))
);

CREATE TABLE role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  role user_role NOT NULL,
  scope review_scope NOT NULL DEFAULT 'NONE',
  subdomain_id uuid REFERENCES subdomains(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (role = 'DOMAIN_LEAD' AND scope = 'R0_GENERAL' AND subdomain_id IS NULL) OR
    (role = 'DOMAIN_LEAD' AND scope = 'R1_SUBDOMAIN' AND subdomain_id IS NOT NULL) OR
    (role IN ('MEMBER', 'ADMIN') AND scope = 'NONE' AND subdomain_id IS NULL)
  )
);
CREATE UNIQUE INDEX role_assignments_unique_scope ON role_assignments
  (user_id, role, scope, coalesce(subdomain_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX role_assignments_scope_idx ON role_assignments (scope, subdomain_id) WHERE role = 'DOMAIN_LEAD';

CREATE TABLE contribution_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES rounds(id),
  scope_type text NOT NULL CHECK (scope_type IN ('ROUND', 'DOMAIN', 'SUBDOMAIN', 'COHORT')),
  domain_id uuid REFERENCES domains(id),
  subdomain_id uuid REFERENCES subdomains(id),
  cohort_key text,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  min_count integer NOT NULL CHECK (min_count >= 0),
  recommended_count integer CHECK (recommended_count IS NULL OR recommended_count >= min_count),
  counting_rule contribution_counting_rule NOT NULL,
  opens_at timestamptz,
  deadline timestamptz,
  late_submission_rule text NOT NULL CHECK (late_submission_rule IN ('CLOSE', 'WARN', 'ADMIN_EXCEPTION')),
  revision_after_deadline_rule text NOT NULL CHECK (revision_after_deadline_rule IN ('ALLOW', 'ADMIN_EXCEPTION')),
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'ROUND' AND domain_id IS NULL AND subdomain_id IS NULL AND cohort_key IS NULL) OR
         (scope_type = 'DOMAIN' AND domain_id IS NOT NULL AND subdomain_id IS NULL AND cohort_key IS NULL) OR
         (scope_type = 'SUBDOMAIN' AND subdomain_id IS NOT NULL AND cohort_key IS NULL) OR
         (scope_type = 'COHORT' AND cohort_key IS NOT NULL)),
  CHECK (opens_at IS NULL OR deadline IS NULL OR deadline > opens_at)
);
CREATE UNIQUE INDEX contribution_policy_unique_scope ON contribution_policies
  (round_id, scope_type,
   coalesce(domain_id, '00000000-0000-0000-0000-000000000000'::uuid),
   coalesce(subdomain_id, '00000000-0000-0000-0000-000000000000'::uuid),
   coalesce(cohort_key, ''));

CREATE TABLE questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users(id),
  round_id uuid NOT NULL REFERENCES rounds(id),
  type question_type NOT NULL,
  domain_id uuid NOT NULL REFERENCES domains(id),
  subdomain_id uuid REFERENCES subdomains(id),
  current_revision_id uuid,
  published_revision_id uuid,
  status question_status NOT NULL DEFAULT 'DRAFT',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION validate_question_scope() RETURNS trigger LANGUAGE plpgsql AS $$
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
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER questions_scope_valid BEFORE INSERT OR UPDATE OF round_id, type, domain_id, subdomain_id
  ON questions FOR EACH ROW EXECUTE FUNCTION validate_question_scope();

CREATE FUNCTION prevent_question_identity_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.author_id IS DISTINCT FROM OLD.author_id OR NEW.round_id IS DISTINCT FROM OLD.round_id OR
     NEW.type IS DISTINCT FROM OLD.type OR NEW.domain_id IS DISTINCT FROM OLD.domain_id OR
     NEW.subdomain_id IS DISTINCT FROM OLD.subdomain_id THEN
    RAISE EXCEPTION 'Question author, round, type and scope are immutable; create a new question instead';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER questions_identity_immutable BEFORE UPDATE ON questions
  FOR EACH ROW EXECUTE FUNCTION prevent_question_identity_change();

CREATE TABLE question_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES questions(id),
  revision_number integer NOT NULL CHECK (revision_number > 0),
  title text NOT NULL,
  prompt_markdown text NOT NULL,
  difficulty difficulty_level NOT NULL,
  duration_seconds integer NOT NULL CHECK (duration_seconds > 0),
  tags text[] NOT NULL DEFAULT '{}',
  candidate_payload jsonb NOT NULL DEFAULT '{}',
  private_payload jsonb NOT NULL DEFAULT '{}',
  edit_source text NOT NULL CHECK (edit_source IN ('AUTHOR', 'ADMIN_CORRECTION', 'MIGRATION')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, revision_number),
  UNIQUE (id, question_id)
);

ALTER TABLE questions ADD CONSTRAINT questions_current_revision_fk
  FOREIGN KEY (current_revision_id, id) REFERENCES question_revisions(id, question_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE questions ADD CONSTRAINT questions_published_revision_fk
  FOREIGN KEY (published_revision_id, id) REFERENCES question_revisions(id, question_id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE question_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revision_id uuid NOT NULL REFERENCES question_revisions(id),
  ordinal smallint NOT NULL CHECK (ordinal BETWEEN 1 AND 4),
  text_markdown text NOT NULL DEFAULT '',
  is_correct boolean NOT NULL DEFAULT false,
  UNIQUE (revision_id, ordinal),
  UNIQUE (id, revision_id)
);

CREATE TABLE attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revision_id uuid NOT NULL REFERENCES question_revisions(id),
  location attachment_location NOT NULL,
  option_id uuid,
  public_url text NOT NULL CHECK (public_url ~ '^https://i[.]ibb[.]co/'),
  media_type text NOT NULL CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp')),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  alt_text text NOT NULL CHECK (length(trim(alt_text)) BETWEEN 1 AND 250),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((location = 'QUESTION' AND option_id IS NULL) OR (location = 'OPTION' AND option_id IS NOT NULL)),
  FOREIGN KEY (option_id, revision_id) REFERENCES question_options(id, revision_id)
);
CREATE UNIQUE INDEX one_question_image_per_revision ON attachments (revision_id) WHERE location = 'QUESTION';
CREATE UNIQUE INDEX one_option_image_per_revision ON attachments (revision_id, option_id) WHERE location = 'OPTION';

CREATE FUNCTION validate_revision_structure() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kind question_type;
  option_count integer;
  correct_count integer;
BEGIN
  SELECT type INTO kind FROM questions WHERE id = NEW.question_id;
  SELECT count(*), count(*) FILTER (WHERE is_correct)
    INTO option_count, correct_count FROM question_options WHERE revision_id = NEW.id;
  IF kind = 'MCQ' AND (option_count <> 4 OR correct_count <> 1) THEN
    RAISE EXCEPTION 'MCQ revisions require exactly four options and one correct answer';
  ELSIF kind <> 'MCQ' AND option_count <> 0 THEN
    RAISE EXCEPTION 'Only MCQ revisions may have options';
  END IF;
  IF EXISTS (
    SELECT 1 FROM question_options o
    WHERE o.revision_id = NEW.id AND length(trim(o.text_markdown)) = 0
      AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.option_id = o.id)
  ) THEN
    RAISE EXCEPTION 'Each MCQ option requires text, an image, or both';
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER question_revision_structure
  AFTER INSERT ON question_revisions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION validate_revision_structure();

CREATE TABLE review_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES questions(id),
  revision_id uuid NOT NULL REFERENCES question_revisions(id),
  stage review_stage NOT NULL,
  reviewer_id uuid REFERENCES users(id),
  scope review_scope NOT NULL,
  subdomain_id uuid REFERENCES subdomains(id),
  claimed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, revision_id, stage, reviewer_id)
);
CREATE INDEX review_assignments_inbox_idx ON review_assignments (reviewer_id, stage, created_at) WHERE completed_at IS NULL;

CREATE TABLE review_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES questions(id),
  revision_id uuid NOT NULL REFERENCES question_revisions(id),
  stage review_stage NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  decision review_decision NOT NULL,
  feedback text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((decision = 'APPROVE') OR length(trim(coalesce(feedback, ''))) > 0)
);
CREATE UNIQUE INDEX one_review_decision_per_stage_revision ON review_actions (question_id, revision_id, stage);

CREATE TABLE sheet_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  spreadsheet_id text NOT NULL,
  round0_tab text NOT NULL DEFAULT 'Round 0',
  round1_tab text NOT NULL DEFAULT 'Round 1',
  enabled boolean NOT NULL DEFAULT false,
  export_answer_keys boolean,
  export_explanations boolean,
  export_attachment_urls boolean,
  credential_reference text,
  mapping_version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (round0_tab <> round1_tab),
  CHECK (NOT enabled OR (export_answer_keys IS NOT NULL AND export_explanations IS NOT NULL AND export_attachment_urls IS NOT NULL))
);

CREATE TABLE outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  deduplication_key text NOT NULL UNIQUE,
  aggregate_id uuid NOT NULL,
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_pending_idx ON outbox_events (available_at, created_at) WHERE processed_at IS NULL;

CREATE TABLE sheet_sync_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id uuid NOT NULL REFERENCES sheet_integrations(id),
  question_id uuid NOT NULL REFERENCES questions(id),
  revision_id uuid NOT NULL REFERENCES question_revisions(id),
  status sheet_job_status NOT NULL DEFAULT 'PENDING',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  remote_row_key text,
  last_error text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (integration_id, question_id, revision_id)
);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  correlation_id text,
  summary jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_entity_idx ON audit_events (entity_type, entity_id, created_at DESC);

CREATE FUNCTION reject_immutable_row_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER question_revisions_immutable BEFORE UPDATE OR DELETE ON question_revisions
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_row_change();
CREATE TRIGGER question_options_immutable BEFORE UPDATE OR DELETE ON question_options
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_row_change();
CREATE TRIGGER attachments_immutable BEFORE UPDATE OR DELETE ON attachments
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_row_change();
CREATE TRIGGER review_actions_immutable BEFORE UPDATE OR DELETE ON review_actions
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_row_change();
CREATE TRIGGER audit_events_immutable BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_row_change();

INSERT INTO public.schema_migrations (version) VALUES ('001_core');

COMMIT;
