# GDG Recruitment Question Platform — Implementation Baseline

## Decision log

### Confirmed / accepted baseline

- Three roles: Member, Domain Lead, Administrator. Google OAuth/OIDC requires a verified email. Owner clarification: all `@vitstudent.ac.in` accounts may join as Members; the administrator-managed exact-email allowlist remains available for additional accounts.
- Round 0 accepts general technical, four-option, single-answer MCQs from all allowlisted members. Round 1 accepts MCQ, coding, and written-response questions in technical subdomains only.
- Every submission passes an eligible nonauthor lead review, then a final administrator review. Only final approval publishes the exact reviewed revision.
- Final approval atomically publishes to the master bank and queues an idempotent Google Sheets sync to separate Round 0 and Round 1 tabs.
- React frontend, Express API, PostgreSQL persistence. TypeScript across the stack is the implementation choice.
- Candidate simulator is embedded in every authoring form for all roles, live on desktop and mobile; it excludes answer keys, solutions, explanations, reviewer notes, and hidden tests.
- Coding content is preview-only; submitted code is never executed.
- Contribution policies require an explicit `SUBMITTED`, `LEAD_APPROVED`, or `FULLY_APPROVED` counting rule. Dashboards expose all three counts.
- Multiple leads may cover each Round 1 technical subdomain. Round 0 uses its own `R0_GENERAL` pool. Missing eligible leads leave questions pending and raise an admin-visible routing issue.
- Members see their own records by default; leads see assigned scopes; admins see all records.

### Implemented choices

- npm workspace monorepo: `apps/web` (Vite/React/TypeScript), `apps/api` (Express/TypeScript), and `packages/shared` (Zod schemas and candidate-safe DTOs). PostgreSQL access uses `pg` and SQL migrations, not Prisma.
- Google OIDC authorization-code flow with state, nonce, PKCE, JWKS signature/claim checks, verified-email allowlist plus configured email-domain policy, opaque hashed server sessions, HttpOnly session cookies, and CSRF checks. The initial `@vitstudent.ac.in` domain and bootstrap administrator are configured in the ignored local `.env`; OAuth endpoints and image uploads use PostgreSQL-backed rate limits with hashed actor keys.
- PostgreSQL-backed outbox and Sheets retry worker. Sync keys include question and revision; export configuration separately selects answer keys, explanations, and image URLs.
- Round settings control question types, eligible subdomains, schedule, time zone, and duration bounds; API checks and a deferred database trigger enforce allowed durations.
- ImgBB is restricted to public candidate-facing PNG/JPEG/WebP uploads up to 5 MiB. The API key remains server-side; private review assets must not use this provider.
- Zod validation; question text and code are rendered as escaped text. There is no HTML execution, Markdown HTML rendering, or code execution.
- Web routes are handled by path selection in the React entry point. Authoring, reviews, approved bank, and admin screens share the candidate renderer where appropriate.

### Open decisions (do not silently default)

- Initial quota target, deadline, and required counting rule for each policy. The admin form intentionally starts these settings blank.
- ImgBB API key is present in the ignored local `.env`; live upload remains unverified because PostgreSQL is unavailable. ImgBB URLs are public and can expose candidate-facing question content before approval.
- Sheets spreadsheet ID, service account identity/credential source, whether answer keys/explanations are exported, and attachment-link policy. Real sync stays inactive until authorized credentials and destination are supplied.
- Hosting, domain, database hosting, and operational secret manager.
- Retention duration and question-bank visibility beyond the confirmed own/assigned/admin defaults.
- Production administrator email and one-time bootstrap; the local first administrator is configured, but has not been bootstrapped because PostgreSQL is unavailable.
- Hosting, operational backups, retention, and deployment configuration.

**Infrastructure constraint:** do not use AWS services, accounts, credentials, SDKs, or tooling. Any future storage or hosting implementation must use a non-AWS provider selected by the owner.

## System architecture

```mermaid
flowchart LR
  Browser[React web app] -->|HTTPS + session cookie| API[Express API]
  API --> DB[(PostgreSQL)]
  API -->|OIDC authorization code| Google[Google Identity]
  API -->|candidate images only| Store[ImgBB public image host]
  API -->|approval + outbox in one transaction| DB
  Worker[Background worker] --> DB
  Worker -->|server credential, idempotent upsert| Sheets[Google Sheets: Round 0 / Round 1]
```

The API owns authentication, authorization, validation, workflow transitions, audit events, and publication. The worker owns retryable external sync. Approval is durable even when Sheets is unavailable. No browser bundle contains OAuth secrets, service-account credentials, or privileged authorization logic.

## Data model / ERD

```mermaid
erDiagram
  USER ||--o{ ROLE_ASSIGNMENT : has
  USER ||--o{ QUESTION : authors
  USER ||--o{ REVIEW_ACTION : performs
  USER ||--o{ AUDIT_EVENT : creates
  USER ||--o{ ROLE_ASSIGNMENT : has
  USER ||--o{ AUTH_SESSION : owns
  USER ||--o{ REVIEW_ASSIGNMENT : reviews
  USER ||--o{ ALLOWLIST_ENTRY : is_allowlisted
  DOMAIN ||--o{ SUBDOMAIN : contains
  QUESTION ||--|{ QUESTION_REVISION : versions
  QUESTION_REVISION ||--o{ QUESTION_OPTION : offers
  QUESTION_REVISION ||--o{ ATTACHMENT : references
  QUESTION ||--o{ REVIEW_ACTION : receives
  QUESTION ||--o{ REVIEW_ASSIGNMENT : routes
  CONTRIBUTION_POLICY }o--|| ROUND : governs
  QUESTION }o--|| ROUND : belongs_to
  QUESTION }o--o| SUBDOMAIN : scoped_to
  SHEET_INTEGRATION ||--o{ SHEET_SYNC_JOB : tracks
  QUESTION ||--o{ SHEET_SYNC_JOB : syncs
  OUTBOX_EVENT ||--o| SHEET_SYNC_JOB : materializes

  USER { uuid id PK; string google_sub UK; string email; boolean email_verified; string display_name; boolean enabled; string cohort_key }
  ROLE_ASSIGNMENT { uuid id PK; uuid user_id FK; string role; string scope; uuid subdomain_id FK }
  ALLOWLIST_ENTRY { string email PK; boolean enabled; uuid approved_by FK; datetime created_at }
  AUTH_SESSION { bytea token_hash PK; bytea csrf_token_hash; uuid user_id FK; datetime expires_at; datetime revoked_at }
  DOMAIN { uuid id PK; string name; string slug UK; boolean enabled }
  SUBDOMAIN { uuid id PK; uuid domain_id FK; string name; string slug UK; boolean enabled }
  ROUND { uuid id PK; string code UK; string label; json allowed_types; boolean enabled }
  ROUND_SUBDOMAIN { uuid round_id FK; uuid subdomain_id FK; PK(round_id, subdomain_id) }
  CONTRIBUTION_POLICY { uuid id PK; uuid round_id FK; string scope_type; uuid domain_id FK; uuid subdomain_id FK; string cohort_key; integer min_count; integer recommended_count; string counting_rule; string timezone; datetime opens_at; datetime deadline; string late_submission_rule; string revision_after_deadline_rule }
  QUESTION { uuid id PK; uuid author_id FK; uuid round_id FK; uuid domain_id FK; uuid subdomain_id FK; string type; string status; integer version; uuid current_revision_id FK; uuid published_revision_id FK }
  QUESTION_REVISION { uuid id PK; uuid question_id FK; integer revision_number; string title; string prompt_markdown; string difficulty; integer duration_seconds; json candidate_payload; json private_payload; json editor_payload; datetime created_at }
  QUESTION_OPTION { uuid id PK; uuid revision_id FK; integer ordinal; string body_markdown; boolean is_correct }
  ATTACHMENT { uuid id PK; uuid revision_id FK; uuid option_id FK; string public_url; string media_type; integer byte_size; string alt_text; string location }
  REVIEW_ASSIGNMENT { uuid id PK; uuid question_id FK; uuid revision_id FK; uuid reviewer_id FK; string stage; string scope; datetime completed_at }
  REVIEW_ACTION { uuid id PK; uuid question_id FK; uuid revision_id FK; uuid actor_id FK; string stage; string decision; string feedback; datetime created_at }
  SHEET_INTEGRATION { uuid id PK; string spreadsheet_id; string round0_tab; string round1_tab; boolean enabled; boolean export_answer_keys; boolean export_explanations; boolean export_attachment_urls }
  OUTBOX_EVENT { uuid id PK; string deduplication_key UK; string event_type; json payload; integer attempts; datetime processed_at }
  SHEET_SYNC_JOB { uuid id PK; uuid integration_id FK; uuid question_id FK; uuid revision_id FK; string status; string remote_row_key; string last_error; datetime next_attempt_at }
  AUDIT_EVENT { uuid id PK; uuid actor_id FK; string action; string entity_type; uuid entity_id; json summary; datetime created_at }
```

Question revisions are immutable. A material edit creates a new revision and resets the review lifecycle to lead review. The current published revision remains visible until a replacement is fully approved. Review transitions are conditional on both expected revision and current state to prevent stale or concurrent approvals.

## API contract (v1)

Base path: `/api/v1`; successful responses use `{ data, meta? }`, errors use `{ error: { code, message, fields? } }`.

| Method | Route | Purpose / authorization |
|---|---|---|
| GET | `/health`, `/ready` | Process and database readiness |
| GET | `/auth/google/start` | Start Google OIDC |
| GET | `/auth/google/callback` | Validate identity, allowlist, establish session |
| GET | `/auth/me` | Current identity, roles, capabilities |
| POST | `/auth/logout` | CSRF-protected session termination |
| GET | `/questions/policies/me` | Applicable policy and contribution progress |
| GET/POST | `/questions` | Scoped listing / create draft |
| GET/PATCH | `/questions/:id` | Read scoped question / create immutable draft revision with required `expectedVersion` optimistic lock |
| GET | `/questions/bank` | Current approved candidate-safe bank, scoped before search/filter and pagination. Filters: search, round, category, subdomain, type, difficulty, tag, approval date, duration, page, and page size; author filter is admin-only |
| POST | `/questions/bank/export` | CSV or XLSX for 1–500 explicitly selected published, fully approved revisions; rejects out-of-scope, unpublished, or duplicate IDs |
| GET | `/questions/reviews` | Assigned lead queue or admin final-review queue |
| POST | `/questions/:id/submit` | Validate policy and enter lead queue |
| POST | `/questions/:id/late-submit-exception` | Admin exception with required reason; still enters lead review |
| POST | `/questions/admin/routing-issues/:id/assign` | Admin retries lead assignment after resolving a missing-lead issue; cannot bypass lead review |
| GET | `/questions/:id/history` | Authorized revisions and review activity |
| POST | `/questions/:id/lead-review` | Assigned eligible nonauthor lead decision |
| POST | `/questions/:id/admin-review` | Administrator final decision/publication |
| GET | `/questions/admin/routing-issues` | Admin-visible questions without an eligible lead |
| POST | `/attachments/image` | Validate PNG/JPEG/WebP and upload to ImgBB; return public URL only |
| GET | `/dashboard/me` | Current user's own question totals and recent submissions; assigned reviewer queue count for leads/admins |
| GET | `/admin/dashboard` | Organization counts and operational exceptions |
| GET/POST/PATCH | `/admin/allowlist` | Manage eligible identities |
| PUT | `/admin/users/:id/roles` | Manage scoped assignments |
| GET/POST/PATCH | `/admin/policies` | Read and configure targets, counting rules, deadlines |
| GET/PUT | `/admin/rounds` | Configure enabled question types, eligible technical subdomains, duration bounds, round windows, and time zone; Round 0 remains MCQ-only |
| GET/PUT | `/admin/integrations/sheets` | Configure destination and export policy |
| POST | `/admin/integrations/sheets/test` | Verify destination access |
| GET | `/admin/integrations/sheets/jobs` | Inspect sync jobs |
| POST | `/admin/integrations/sheets/resync` | Requeue all current approved revisions; skip jobs already syncing |
| POST | `/admin/integrations/sheets/jobs/:id/retry` | Retry a failed sync |
| GET | `/admin/audit` | Recent audit history |

State-changing requests use CSRF protection and Zod validation. Review actions include an expected revision/version. All list/export queries apply server-side scope before filtering and pagination.

## Screen and route map

| Route | Screen | Main task |
|---|---|---|
| `/questions/new` | Authoring workspace | Edit question beside live candidate simulator |
| `/questions/:id` | Authoring workspace | Load and revise an owned question |
| `/reviews` | Assigned review queue | Review candidate rendering and private evaluation details |
| `/bank` | Master question bank | Browse published questions within role scope |
| `/admin` | Admin console | Manage allowlist, assignments, policies, Sheets, routing and audit |

Authentication fallback is shown in the requested page when there is no session; Google OAuth returns the user to `/questions/new`.

## Authoring wireframe and interaction contract

Desktop: narrow persistent navigation; the question editor occupies the main left column and the candidate simulator remains visible on the right while editing. A compact question rail carries round, type, difficulty and duration. Reviewer-only answer key and notes are visually separated from candidate content. Candidate preview omits all private fields by construction, not by CSS hiding.

Mobile: the same form switches between explicit **Edit** and **Candidate preview** tabs without saving or navigating. The active tab is announced to assistive technology; draft and validation state remain intact. Preview updates as fields change. All role variants use this same authoring route and renderer.

## Delivery milestones

1. **Foundation:** workspace, shared contracts, Postgres schema, health/readiness, session and authorization boundaries, seed and local run documentation.
2. **Authoring:** catalog/policies, draft and immutable revisions, MCQ/coding/written validation, candidate image URLs and code blocks, all-role live candidate simulator.
3. **Review:** scoped lead queue, admin queue, concurrency-safe lifecycle, feedback, audit and revision history.
4. **Bank and operations:** searchable/paginated master bank, export, quotas/deadlines and role dashboards.
5. **External integration:** outbox worker, configured Google Sheets adapter, idempotent upsert/retry tools, production secret integration.
6. **Hardening and delivery:** security/privacy review, responsive/accessibility verification, automated coverage, deployment and operator guide, acceptance matrix.
