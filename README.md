# GDG Recruitment Question Platform

Implementation of the approved internal question-authoring and review platform brief. Product truth and constraints are in [PRODUCT.md](PRODUCT.md), with the architecture, proposed API and ERD in [ARCHITECTURE.md](ARCHITECTURE.md). Current scope and open production gates are tracked in [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md); deployment and incident procedures are in [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Current state

The codebase now includes Google OIDC/session APIs, PostgreSQL migrations, persistent authoring with debounced server autosave and immutable revisions, scoped lead/admin review with revision comparison, policy enforcement, a candidate-safe question bank with server-side filtering/pagination and bulk CSV export, reason-coded administrative archiving, admin configuration screens, public candidate-image uploads through ImgBB, and an outbox-based Google Sheets worker. The offline suite covers contracts, mocked OIDC, domain matching, ImgBB upload validation, candidate privacy, R0/R1 tab routing, and retry/idempotency after an ambiguous append. The app and API typecheck and build. This is not a deployed or fully exercised production service: the local `.env` has Google OAuth and ImgBB configuration, but its local PostgreSQL target is not running; Sheets service-account authorization and first-admin bootstrap are still unverified. Database-backed workflows and live authentication, uploads, and Sheets sync have not been run end to end.

The approved-bank API supports round, category, subdomain, type, difficulty, tag, author, approval-date, and duration filters with server pagination. Bulk CSV or XLSX export accepts explicit question IDs and rechecks that every row is a published, fully approved revision within the caller's role scope. The last published revision remains available while a replacement goes through review; final approval replaces it in place. Exports include candidate-facing text and image links, preserve Markdown, and omit answer keys and private review fields. XLSX values are stored as literal inline strings. OAuth and image uploads use database-backed request limits; apply migrations through `008_round_duration_limits.sql` before using the latest routes and taxonomy tools.

Image uploads use ImgBB when an authenticated allowlisted member session and `IMGBB_API_KEY` are configured. ImgBB creates public URLs, so upload only candidate-facing images and never include answer keys or reviewer material. The API exposes process liveness at `/api/v1/health` and a PostgreSQL readiness check at `/api/v1/ready`.

Every published revision needs two different reviewers: one person cannot give both the lead and the final approval, and nobody can review a revision they wrote or last edited, including administrator corrections. Plan for at least two administrators, because an administrator's own correction needs another administrator to approve it.

Administrators can archive any question with a required reason, and a domain lead can archive questions within their own assigned area. Archiving removes it from portal lists and exports while retaining immutable revisions and audit history; existing Google Sheets rows are retained as historical exports and are not deleted by the portal.

## Local development

Prerequisites: Node.js 20.19+, npm, Docker Compose, and PostgreSQL's `psql` client for migrations. Run Compose commands from the Question Portal project directory so they use this portal's Compose file.

```sh
npm install
docker compose up -d postgres
```

Copy `.env.example` to `.env` and fill in the Google OAuth client ID/secret and `INITIAL_ADMIN_EMAIL`. Register `http://localhost:3000/api/v1/auth/google/callback` as an authorized redirect URI in the Google OAuth client. `GOOGLE_ALLOWED_DOMAINS` is an optional comma-separated list of verified email domains that can sign in without individual allowlist entries. For local development, keep `DATABASE_URL` set to `postgresql://question_app:change-me@localhost:5433/gdg_questions`; the Compose service binds only to localhost and uses development-only credentials. Port 5433 avoids conflicts with other local PostgreSQL projects. These values are placeholders; do not commit real credentials. Apply migrations, then bootstrap the first administrator exactly once:

```sh
npm run db:migrate
npm run db:bootstrap-admin
```

Set `INITIAL_ADMIN_EMAIL` to the first administrator's Google account before bootstrapping. That script also allowlists the account; later allowlist, lead-role, admin-role, policy, and Sheets changes use the authenticated admin API. Add the service-account JSON in `GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON` and configure the spreadsheet and separate Round 0/Round 1 tabs through the admin API before enabling sync. The admin console can retry failed jobs or requeue all current approved revisions; the worker upserts by question ID to keep one row per question. The service account must have access to the destination spreadsheet. No production credentials should be committed.

Start the API and web servers:

```sh
npm run dev
```

Open `http://localhost:5173/questions/new`. API endpoints are under `/api/v1`; the readiness check returns 503 until PostgreSQL is configured and reachable.

Web routes: `/questions/new` and `/questions/:id` for authoring, `/bank` for authored and approved questions, `/reviews` for eligible leads and administrators, and `/admin` for administrators. The API is the authority for access; hidden links are not a security control.

```sh
npm run typecheck
npm run build
```

Create at least one enabled contribution policy for each round and scope that should accept work. Each policy requires an explicit minimum, selected counting rule, timezone, late-submission behavior, and post-deadline revision behavior; blank opening/deadline fields mean no scheduled opening/deadline. Assign one or more R0 general leads and R1 technical subdomain leads. Questions without an eligible domain lead (someone other than the author and current editor) remain pending and appear in the admin routing-issues view. Granting a domain-lead role for the scope takes effect immediately; admins and community leads can also perform the lead review, with final approval from a different administrator.

## Image handling

Question and MCQ-option images are uploaded from the authoring form and stored as public ImgBB URLs. The API key remains server-side. Only PNG, JPEG, and WebP files up to 5 MiB are accepted. Provide useful alt text. Because the provider's URLs are public, do not upload private answers, reviewer notes, hidden tests, or reference solutions. Private review assets require a separately configured private-storage provider.

Add images inline in a question prompt with **Insert image**, paste, or drag-and-drop; only `https://i.ibb.co` images are accepted, and a pasted `.png`, `.jpg`, `.jpeg` or `.webp` link from elsewhere is re-hosted there automatically.

## Verification and operational limits

`npm test` runs shared contract/export tests, mocked Google OIDC token-verification tests, image-upload validation, candidate privacy, and Sheets worker tests for R0/R1 tab routing and duplicate-free retry after an ambiguous append. `npm run test:database` requires `RUN_DATABASE_TESTS=1` and a test database whose name ends in `_test`; it covers authenticated authoring and dashboards, stale-version rejection, required contribution policy and all progress counts, round type/subdomain/schedule/duration rules (including the deferred database duration trigger), taxonomy editing, self-review and out-of-scope review/export denial, concurrent eligible-lead decisions, admin approval, final publication, candidate privacy, CSV export privacy, the Sheets outbox event, admin-only visibility and audited retry of failed Sheets jobs, visibility of the last published revision during replacement, and reason-coded archive authorization/audit behavior. GitHub Actions starts an ephemeral PostgreSQL 16 service, applies migrations, verifies that first-admin bootstrap refuses a second run, checks the API’s database-backed readiness endpoint, runs both test suites, typechecks, and builds on pushes and pull requests. The workflow is configured but still needs a successful hosted run. These checks do not verify live Google OAuth, ImgBB uploads, Google Sheets permissions, browser behavior, or deployment. No AWS services or tooling are used. See [the implementation matrix](docs/IMPLEMENTATION_PLAN.md) for exact gates and evidence.

## Explicit infrastructure constraint

Infrastructure must use non-AWS providers only. Do not use AWS services, accounts, credentials, SDKs, or tooling. Google OAuth and ImgBB configuration is present in the local ignored `.env`, but both flows still require the PostgreSQL service and migrations. Sheets sync additionally needs an authorized service-account credential and destination. Private media needs separate authenticated storage; ImgBB is only for public candidate-facing image URLs.
