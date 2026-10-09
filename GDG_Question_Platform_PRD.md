# GDG Recruitment Question Management Platform

**Document:** Product Requirements & Technical Specification (PRD)  
**Version:** 1.1 — Recommended decisions accepted on 9 October 2026  
**Status:** Approved implementation baseline, with configurable business rules and deployment integrations remaining  
**Primary goal:** A secure, production-ready internal web platform for GDG recruitment question authoring, review, and publication to a central question bank and Google Sheets.

> **Decision legend:** **CONFIRMED** is explicitly selected by the project owner. **ACCEPTED DEFAULT** is a recommendation accepted by the owner’s “sounds good to me” response and may be changed later. **PROPOSED** remains an engineering suggestion. **CONFIGURABLE/OPEN** is not fixed and must be configured by an administrator or resolved before the relevant integration is activated.

---

## 1. Decisions already confirmed

| Topic | Decision | Status |
|---|---|---|
| Roles | Members, domain leads, administrators | **CONFIRMED** |
| Sign-in | Google OAuth | **CONFIRMED** |
| Round 0 | General technical MCQs; any approved member can contribute | **ACCEPTED DEFAULT** |
| Round 1 | Supports MCQ, coding, and written-response questions | **CONFIRMED** |
| Review | Domain lead approval followed by administrator approval | **CONFIRMED** |
| Frontend | React | **CONFIRMED** |
| Backend | Express | **CONFIRMED** |
| Database | PostgreSQL | **CONFIRMED** |
| Post-approval | Publish to master question bank **and** automatically sync to Google Sheets | **CONFIRMED** |
| Contribution requirements | Admin-configurable minimum counts and deadlines | **CONFIRMED** |
| Candidate-view simulator | In the question submission form for **all roles**, not an admin-only feature | **CONFIRMED** |
| Account eligibility | Verified Google OAuth; all `@vitstudent.ac.in` accounts may join as Members, with individual allowlist entries for additional accounts | **OWNER CLARIFICATION (9 October 2026)** |
| Round 1 eligibility | Technical subdomains only | **ACCEPTED DEFAULT** |
| Coding question scope | Authoring with examples and candidate preview; no execution in the initial release | **ACCEPTED DEFAULT** |
| Google Sheets layout | Separate Round 0 and Round 1 tabs within a configured spreadsheet | **ACCEPTED DEFAULT** |
| Domain-lead assignments | Multiple leads per technical subdomain for Round 1; a Round 0 general-review pool for non-subdomain questions; any eligible nonauthor lead in the matching scope may complete lead review | **ACCEPTED DEFAULT + REQUIRED ROUTING CLARIFICATION** |
| Contribution counting | Configurable policy (`SUBMITTED`, `LEAD_APPROVED`, `FULLY_APPROVED`) and deadline handling, chosen by admins | **CONFIGURABLE** |

### Proposed stack choices within the confirmed architecture

- React + TypeScript + Vite, React Router, TanStack Query, React Hook Form + Zod, Tailwind CSS + shadcn/ui, CodeMirror (or Monaco) for Markdown/code input, Markdown-it/remark with sanitized rendering.
- Express + TypeScript, PostgreSQL + Prisma ORM, Zod validation, Pino request/audit logging, Google OpenID Connect (OAuth 2.0) on the server.
- Background job worker using PostgreSQL-backed queue (e.g. pg-boss) for reliable Sheets synchronization and retries.
- Object storage for images (S3-compatible provider recommended); signed upload flow or backend-managed upload with MIME/type, size, and content checks.
- Vitest + Supertest for backend/integration tests and Playwright for browser end-to-end tests.
- Monorepo using pnpm workspaces with shared types and validators.

No AWS service has been marked mandatory yet; storage, hosting, CDN, and queue provider must remain configurable until deployment decisions are made.

---

## 2. Product scope

### In scope (initial production release)

1. Google sign-in and access policies.
2. Member, domain-lead, and administrator dashboards.
3. Round- and subdomain-aware question authoring with Markdown and image attachments.
4. **Candidate-view simulator embedded in the authoring form for every authenticated role.**
5. Draft, submit, request changes, reject, domain lead approve, administrator approve.
6. Central master question bank containing only fully approved/current question revisions.
7. Advanced search, filters, sorting, pagination, batch selection, controlled editing, export.
8. Automatic idempotent Google Sheets synchronization after final approval.
9. Configurable contribution policies, deadlines, progress indicators, audit trail.
10. API, schema migrations, seed data, deployment instructions, core automated tests.

### Out of scope unless added later

- Candidate login and taking a real recruitment examination.
- Running or grading candidate programming code in sandboxes.
- Public question submission without authentication.
- AI-written questions or auto-generated answer keys.
- Automatic publishing into an independent test-delivery system.
- Multi-club / multi-tenant SaaS support.

**Important:** The candidate-view simulator displays how a question *would appear* to a candidate. It is not a test engine; it must not submit candidate answers or perform scoring.

---

## 3. Roles and access control

| Permission | Member | Assigned domain lead | Admin |
|---|:---:|:---:|:---:|
| Google sign-in | Yes | Yes | Yes |
| Create, save draft, submit own question | Yes | Yes | Yes |
| View own submissions and review history | Yes | Yes | Yes |
| Use candidate-view preview in question form | Yes | Yes | Yes |
| See review queue for assigned domain(s) | No | Yes | Yes |
| Review at domain-lead stage | No | Assigned domains only | Override / delegated |
| Final approval | No | No | Yes |
| View all submissions and analytics | No | Assigned domains only | Yes |
| View approved question bank | Own approved questions only (proposed) | Assigned scopes (proposed) | Yes |
| Set minimums/deadlines | No | No | Yes |
| Manage domain-lead assignments | No | No | Yes |
| Configure Google Sheets integration | No | No | Yes |
| Audit logs | Own question history only | Assigned-domain review events | All |

**Proposed defaults:**
- User identity is based on immutable Google `sub`, not mutable email address; store verified email and display name.
- A person may hold multiple role assignments. Review permissions are scoped to **Round 0 general-review pool** or **Round 1 technical subdomain(s)**. Round 0 lacks a technical subdomain on the question and must not accidentally bypass lead review.
- Prevent authors from approving their own question at either review stage. For conflicts, route to another lead/admin reviewer; any override requires a reason and an audit event.
- Server performs authorization on every action. Client-side hiding alone is not authorization.
- Member is allowed to view their own question and feedback; not other contributors' confidential question banks unless explicitly enabled.

---

## 4. Taxonomy, rounds and policies

### Initial domain catalog (admin-editable)

**Technical**: Python, Frontend, Backend, AI/ML, Game Development, Cybersecurity, App Development.  
**Design**: Graphics/UI/UX, Video Editing.  
**Management**: Digital Marketing, Content, Sponsorships, Operations.

### Accepted round rules

- **Round 0:** General technical MCQs from any allowlisted club member, including members assigned to design/management domains. Exactly four answer choices and one correct answer. Round 0 classification is general technical rather than the contributor’s organizational subdomain.
- **Round 1:** MCQs, coding, and written-response questions limited to the seven technical subdomains at launch. Design/management Round 1 categories are not in MVP scope.
- An administrator may revise round-specific eligible subdomains/types and schedules through the application. Enforce this on the backend; never hardcode rules only in React.
- **Reviewer routing:** R0 general questions go to the administrator-assigned `R0_GENERAL` lead-review pool regardless of contributor domain; R1 questions go to leads assigned to the selected technical subdomain. If no eligible nonauthor lead exists, keep `PENDING_LEAD` and surface an admin alert to assign another lead; never skip straight to admin approval.

### Contribution rules

Admins can set policies by round and optionally by domain/subdomain/cohort:
- minimum question contribution count;
- optional recommended count;
- submission opening and closing timestamps with a configured timezone (default proposed `Asia/Kolkata`);
- whether late submissions are disabled or warned;
- **counting_rule**: `SUBMITTED` (valid submitted non-retracted questions), `LEAD_APPROVED` (current revision has lead approval), or `FULLY_APPROVED` (current revision has final approval). Select this when creating the policy; do **not** silently assume a count rule.
- separate behavior for late submissions and revisions after the deadline, configured per policy; until configured, default to closing new submissions after the deadline while allowing admins to grant recorded exceptions.

Dashboard should show **both submitted and finally approved counts**, regardless of which count is used for the quota, so progress is transparent.

---

## 5. Authoring requirements

### Common fields

- `id`, `author`, `round`, `domain`, `subdomain` (when applicable), question `type`.
- Title or short internal reference (optional) and question body as Markdown.
- Optional question images and mixed text/images (via controlled attachments and Markdown references).
- Difficulty: Easy / Medium / Hard.
- Estimated duration in **seconds** (positive integer; administrator-configurable min/max).
- Tags, explanation/solution, source/reference attribution if supplied.
- Draft/published revision information and timestamps.
- Status and feedback (feedback shown only to authorized roles).

### MCQ

- **Exactly four options in Round 0**; four in Round 1 initially, though options-per-question can be made configurable per round later.
- Each option can have text, image, or both; must contain at least one of text/image.
- Exactly one correct option in the initial release (single-choice MCQs). Multi-select is explicitly not part of MVP until enabled through an approved requirements change.
- Explanation to justify the answer.
- Option order preserved for preview, export and Sheets.

### Coding question (Round 1)

- Markdown problem statement, supported language tags/constraints, input/output description, examples and explanations.
- Input/output examples and optional sample test cases stored as structured data; automated execution and hidden evaluation tests are out of scope for MVP.
- Candidate preview shows code samples and prompt; **does not execute code** in initial scope.
- Reference solution may be stored for reviewers and must not be displayed in candidate-view mode.

### Written-response question (Round 1)

- Markdown prompt, optional image and context, expected response guidance, scoring notes/rubric for reviewers.
- Candidate preview shows an appropriate text-answer placeholder but does not store or submit actual candidate answers.

### Editor/attachments

- Real-time field validation, autosave (recommended, with visible timestamp), preview before final submission, unsaved-change warning.
- Accepted image types and size limits configurable, default proposed `image/png`, `image/jpeg`, `image/webp`, maximum 5 MiB each, no SVG until separately vetted.
- Store file metadata and controlled object keys; no base64 blobs in PostgreSQL.
- Display progress, failed upload retry, attachment removal; remove orphan objects asynchronously.
- Sanitize Markdown/HTML; highlight fenced code blocks; no arbitrary HTML or JS execution in preview.
- Accessibility: keyboard navigation, labels, error announcements and adequate contrast.

---

## 6. Candidate-view simulator — mandatory placement and behavior

**This component is shared by ALL roles and MUST appear directly on the question submission/edit form.** It is not restricted to an administrator-only dashboard.

### Desktop design

- Two-pane layout: question editor on the left; candidate simulator on the right (or switchable expanded view).
- Reacts live to in-form edits, uploaded images, MCQ choices, Markdown, code fences and duration.
- Shows a candidate-facing timer/duration label in seconds or a human-readable equivalent; no actual exam countdown is necessary for an authoring preview.

### Mobile design

- Prominent **Edit / Candidate preview** tabs or a bottom preview sheet; accessible without saving or leaving the form.

### Candidate-facing content rules

- Show body, images, choices, sample I/O and response interface appropriate to type.
- **Never show correct-answer flags, reference solutions, explanation, private reviewer notes or hidden tests** in candidate mode.
- Provide an optional separate **Reviewer details** preview mode for authorized users only; visually distinguish it from the candidate mode.
- Preview should render consistently with a future recruitment frontend using the same shared renderer.
- Submission review confirmation page should reuse the same renderer; preview availability must not be limited to this page.

---

## 7. Review and publication workflow

### States

Question review lifecycle (proposed normalized internal states):

```text
DRAFT
  -> PENDING_LEAD
  -> CHANGES_REQUESTED_LEAD -> DRAFT (new revision) -> PENDING_LEAD
  -> REJECTED_LEAD
  -> PENDING_ADMIN (after lead approves)
  -> CHANGES_REQUESTED_ADMIN -> DRAFT (new revision) -> PENDING_LEAD
  -> REJECTED_ADMIN
  -> APPROVED (after final admin approval)
```

**Rule:** Editing material question content after a review decision creates a new revision. Previously granted approvals apply only to their exact revision; re-review is required. Keep the previous approved revision published until replacement receives both approvals, if replacing a published question (proposed).

For dashboards, aggregate detailed statuses into member-friendly filters: Draft, Pending, Changes requested, Rejected, Approved.

### Allowed review actions

- Any enabled domain lead in the question's **Round 0 general-review pool or Round 1 technical subdomain**: **Approve to admin**, **Request changes**, **Reject**; require clear feedback for changes/rejection. Multiple assigned leads may see it but only the first successful valid review changes state; use database version checks.
- Admin: **Final approve**, **Request changes**, **Reject**, and privileged moderation; log actor, timestamps, reason and before/after state.
- Use optimistic concurrency (revision/version check) or transactional locking to prevent double approval and outdated decisions.
- Authors receive visible, in-app status and feedback; email/push notifications are optional phase-two work.

### Master question bank

- Include **only current fully approved revisions**; keep all earlier revisions as immutable audit history.
- Search/filter by round, category, subdomain, type, difficulty, author, review status, tags, time range, duration, with server pagination.
- Support export selection by filters and explicit selected IDs; CSV and XLSX recommended. Preserve Markdown literally and export image links/attachment metadata.
- Deletion defaults to soft-delete/archive with audited reason; do not silently erase historic reviews.

---

## 8. Google Sheets synchronization

### Critical authentication distinction

**Google OAuth sign-in does not automatically grant server access to arbitrary Google Sheets.** Admin must separately configure the destination and authorize the service. Proposed approach: service account credential stored securely on the backend, and the destination Sheet shared with that service account; alternatively use an admin-owned Google OAuth Sheets connection if desired.

### Required behavior

- On **final admin approval**, publish to master database in the same transaction as recording an outbox/queue event.
- Worker asynchronously syncs to the configured Sheet; approval remains valid even if Sheets is temporarily unavailable.
- Use a stable `question_id` (and revision number) as the upsert key. Retry must **not create duplicate rows**.
- Sync state tracked separately: `PENDING`, `SYNCING`, `SYNCED`, `FAILED` with attempt count, last error, last successful timestamp.
- Re-sync approved revised questions as an update/replacement rather than an append of duplicates unless version history is intentionally configured.
- Admin UI: connect/configure sheet ID, choose tab strategy, test permissions, inspect sync status, retry failed items, re-sync all.
- Avoid syncing private admin comments, internal notes, security metadata, and hidden tests unless explicitly configured.
- Provide a stable Sheet schema containing question ID/revision, round, domain, subdomain, type, difficulty, duration_seconds, Markdown body, choice text/attachment links, author, approval timestamp. Include correct answer and explanation columns **only if authorized by admin integration settings**. Coding/written fields should have dedicated columns or a documented JSON column.

**Accepted layout:** Separate `Round 0` and `Round 1` tabs in one configured Google spreadsheet. Sheet access is admin-controlled. **Configurable/open before activation:** Decide whether answer keys and explanations are included, how external systems obtain attachment links, and which service identity owns the integration. For security, do not give the Sheet or its answer keys public access by default.

---

## 9. Navigation and screens

### Shared

- Google Sign-in / Access denied
- App layout with header, identity and role switcher if multiple assignments
- My submissions / question details / status activity
- New/Edit question form **with persistent candidate-view simulator**
- Profile and logout

### Domain lead

- Assigned review inbox, question review details, comparison of revisions, feedback dialog, assigned-domain contribution summary

### Admin

- Overview dashboard, master bank, all submissions, lead- and admin-stage queues, users/invitations, assignments, taxonomy manager, round/policy manager, Google Sheets integration/settings, exports, audit log

### Admin overview widgets

- Submitted, lead-approved, pending admin, approved, rejected, changes requested, failed Sheets sync
- Unique contributors, member quota progress, overdue/remaining requirements, per-domain and per-round counts
- Recent changes and export/sync shortcuts

---

## 10. Suggested database schema

Use PostgreSQL UUID primary keys, timestamps, foreign keys, indexes and explicit unique constraints. Suggested entities:

| Entity | Important fields / purpose |
|---|---|
| `users` | `id`, Google `sub` (unique), verified email, display name, avatar, enabled, created_at |
| `role_assignments` | user, role (`MEMBER`, `DOMAIN_LEAD`, `ADMIN`), review scope `R0_GENERAL` or `R1_SUBDOMAIN` + subdomain ID, multiple lead assignments, created_by |
| `membership_allowlist` | approved verified email, provisioned role(s), invitation state, approved_by, enabled |
| `domains` | name, slug, order, enabled |
| `subdomains` | parent domain, name, slug, enabled |
| `rounds` | code, label, enabled types/categories, open_at, close_at, timezone |
| `contribution_policies` | round, scope, min_count, counting_rule, late_submission_rule, deadline |
| `questions` | id, author, round, type, domain, subdomain, current revision, published revision, lifecycle state, soft-deleted flag |
| `question_revisions` | immutable version number; Markdown, difficulty, duration seconds, question-specific structured payload, edit source and timestamps |
| `question_options` | revision ID, ordinal, text Markdown, attachment link, correct flag for MCQ |
| `attachments` | owner, bucket/key, media type, size, checksum, alt text, upload status |
| `review_actions` | question/revision, stage, actor, action, feedback, created_at |
| `review_assignments` | optional explicit reviewer assignments/claiming to prevent duplicate effort |
| `sheet_integrations` | destination spreadsheet ID, Round 0/Round 1 tab IDs, enabled, credential reference, mapping version |
| `sheet_sync_jobs` | question/revision/destination, status, retries, remote row key, error details |
| `outbox_events` | immutable event payload, deduplication key, status and attempts |
| `audit_events` | actor, action, entity, correlation ID, before/after summaries, time |

Indexes: `(status, round_id, subdomain_id, created_at)`, `(author_id, created_at)`, `google_sub UNIQUE`, `(question_id, revision_number) UNIQUE`, and `(integration_id, question_id) UNIQUE` for sheet row mapping.

Never store Google client secrets or Sheet service-account private keys in public client bundles or unencrypted database columns.

---

## 11. API design (v1)

Base: `/api/v1`. All state-changing endpoints must validate input, authentication, authorization and CSRF protections where applicable.

| Method / route | Purpose |
|---|---|
| `GET /auth/google` | Initiate Google OAuth / OIDC |
| `GET /auth/google/callback` | Validate callback and establish secure session |
| `GET /auth/me` | Current identity, memberships and capabilities |
| `POST /auth/logout` | Terminate session |
| `GET /catalog` | Domains, subdomains, rounds and allowed types |
| `GET /policies/me` | Applicable minimums, deadlines and progress |
| `GET /questions` | Filtered paginated question list (scoped by role) |
| `POST /questions` | Create draft |
| `GET /questions/:id` | Get authorized question and revision |
| `PATCH /questions/:id` | Edit draft or create new revision when permitted |
| `POST /questions/:id/submit` | Validate and submit current revision |
| `GET /questions/:id/history` | Revision and decision history |
| `POST /questions/:id/lead-review` | Lead approve / request changes / reject |
| `POST /questions/:id/admin-review` | Admin final approve / request changes / reject |
| `POST /attachments/upload-request` | Validated upload request / signed URL |
| `POST /attachments/complete` | Confirm upload and save metadata |
| `GET /dashboard/me` | Member/lead summary |
| `GET /admin/dashboard` | Aggregated organization summary |
| `GET /admin/users` | Members and assignments |
| `GET/POST/PATCH /admin/allowlist` | Manage eligible Google identities before first login |
| `PUT /admin/users/:id/roles` | Update scoped role assignments |
| `GET/PUT /admin/policies` | Retrieve/change contribution policies |
| `GET/PUT /admin/catalog` | Manage domains/rounds/allowed types |
| `GET /admin/questions/export` | Authenticated filtered CSV/XLSX export |
| `GET/PUT /admin/integrations/sheets` | Configure Sheets destination |
| `POST /admin/integrations/sheets/test` | Test spreadsheet permissions |
| `GET /admin/integrations/sheets/jobs` | Sync status and errors |
| `POST /admin/integrations/sheets/retry` | Requeue failures |
| `GET /admin/audit` | Filtered audit trail |

Contract recommendation: standardized `{ data, meta, error }` envelope; RFC 7807-like structured errors; cursor or offset pagination with deterministic ordering; support `If-Match`/revision number on destructive/review actions.

---

## 12. Security, privacy and operational controls

- Google OIDC **authorization code** flow with state, nonce and PKCE as supported; validate issuer, audience, expiry and `email_verified`.
- Restrict registration to an **admin-provisioned allowlist** of verified Google email addresses. On callback, verify Google subject and verified email; bind subject to existing invited identity at first login, reject non-allowlisted logins, and handle authorized email changes explicitly. Admins must be provisioned securely at bootstrap.
- Server-side sessions in `HttpOnly`, `Secure`, `SameSite` cookies; rotate/expire sessions; explicit logout and revocation handling.
- CSRF defenses for cookie-authenticated writes; strict CORS; security headers and rate limiting.
- Enforce scoped RBAC on each database read/write; do not let users modify reviewer status or other author's data via request bodies.
- Parameterized SQL through ORM; input validation with Zod; sanitize Markdown and outgoing HTML.
- Restrict media types, size and counts; private buckets by default with signed authorized read URLs. Safe image transforms preferred.
- Backups, migration rollback plan, structured request IDs, request logging without secrets, retry-safe webhooks/jobs.
- Audit all approval, role changes, policy changes, integration changes and publication actions.
- Define retention rules and access to question banks before public launch.
- Accessibility target: WCAG 2.2 AA where feasible; responsive layouts and keyboard-first review workflow.

---

## 13. Acceptance criteria / test scenarios

**AC-01:** Only a verified, allowlisted member can sign in with Google, create a Round 0 MCQ, upload an image, preview as a candidate **on the same form**, save a draft, submit it and view its status.

**AC-02:** The candidate preview is available when creating a question as **member, domain lead or admin**, on desktop and mobile; it never shows the answer, solution or reviewer notes.

**AC-03:** A member cannot review another author's question, and a lead cannot review a question outside their assigned scope.

**AC-04:** A lead approval changes `PENDING_LEAD` to `PENDING_ADMIN` and does **not** yet publish it to the master bank or Sheet.

**AC-05:** Final admin approval publishes the exact approved revision to the master bank and queues a Sheets sync event atomically.

**AC-06:** If Google Sheets is unavailable, the master bank still contains the approved question, the error is visible to admins and a retry produces **exactly one** remote row per approved question.

**AC-07:** Requested changes display reviewer feedback; edits create new revision and require repeat approvals. Already-approved content cannot silently change beneath reviewers.

**AC-08:** Coding/written questions render with correct formatting and candidate-facing UI in Round 1 technical subdomains only; coding is **not executed**.

**AC-09:** Minimum counts, counting rules (`SUBMITTED`, `LEAD_APPROVED`, `FULLY_APPROVED`), and closing timestamps are editable by admins and immediately reflected in members' dashboards and submission permissions.

**AC-10:** Search, filter, bulk select and CSV/XLSX export operate only on records the actor is authorized to access; master-bank export contains only published approved revisions.

**AC-11:** Test suite exercises OAuth/session middleware (mock Google OIDC in CI), permissions, state machine, form validation, revision locks, job idempotency and preview privacy.

**AC-12:** A clean developer environment can be started with documented env variables, database migration and seed commands; secrets never appear in commits.

**AC-13:** Any allowlisted contributor can submit Round 0; Round 1 only permits technical subdomains. R0 lead review routes to the configured general pool, R1 to assigned subdomain leads. Multiple eligible nonauthor leads may see the queue, but a concurrent second reviewer cannot overwrite an already submitted decision.

**AC-14:** After final approval, an idempotent sync writes to the corresponding Round 0 or Round 1 worksheet tab without duplicating the question row.

---

## 14. Proposed implementation phases

### Phase 0 — Clarification / product design

Use the accepted product defaults above, document ERD, wireframes and API contracts, and resolve only remaining configuration/operational items before production integration activation.

### Phase 1 — Foundation

Monorepo, React UI shell, Express service, PostgreSQL schema/migrations, Google login, member/lead/admin assignments, baseline authorization and infrastructure.

### Phase 2 — Question authoring

Catalog, contribution policies, Markdown & image editor, MCQ/coding/written validation, real-time **common-to-all-roles candidate simulator**, draft and submit flows.

### Phase 3 — Review and question bank

Two-stage state machine, feedback, revisions, scoped queues, admin approval, master bank, search/filter, exports, audit.

### Phase 4 — Sheets and hardening

Async reliable Sheets sync, credentials integration, retry console, dashboards, tests, secure uploads, observability, deploy/runbook.

**Definition of done:** no dummy approval state or fake Sheet sync; all critical workflows are wired end-to-end and evidenced by automated tests.

---

## 15. Remaining configuration and operational choices

The user accepted the recommended defaults on 9 October 2026. **Do not ask the same six broad questions again**; implement the accepted baseline unless explicitly changed. The following items should not block core frontend/backend development:

1. **Contribution count rule (admin configuration, not hardcoded):** Each policy must choose `SUBMITTED`, `LEAD_APPROVED`, or `FULLY_APPROVED`; dashboards always expose all three metrics. Deployment administrators choose the initial policy's counting rule and target.
2. **Deadline exceptions:** Admins can explicitly grant an audited exception; otherwise submissions close according to the configured window. Changes requested near/after cutoff follow that configured policy.
3. **Sheets secret and access policy:** Use an admin-managed service account and share the target spreadsheet with it as the preferred architecture; activate only with real credentials. Admin selects whether answer keys, explanations and attachment URLs are copied. Use separate Round 0 and Round 1 tabs regardless.
4. **Hosting and media:** Specific deployment vendor, bucket and domain name remain environment choices; keep an S3-compatible adapter and a production deployment guide. Do not claim AWS-specific services are mandatory.
5. **Question bank visibility:** Members see their own questions by default; leads see assigned scope; admins see all. Any broader access needs an explicit permission change.
6. **Notifications:** In-app updates initially; email notification is a future enhancement.
7. **Exports:** CSV/XLSX with question references and safe attachment links. Do not make confidential file URLs public by default.

### Accepted baseline summary

- Three roles (member, lead, admin); Google OAuth/OIDC with verified identity, the owner-approved `@vitstudent.ac.in` Member domain, and individual allowlist entries for additional accounts.
- Round 0: general technical single-answer four-choice MCQ, open to **all allowlisted members**.
- Round 1: MCQ, coding and written response, restricted to **technical subdomains**.
- Multiple leads can cover the same R1 subdomain; R0 uses a separate general-review pool; **any eligible nonauthor lead in the matching scope** can approve the lead stage, one successful decision per current stage/version.
- Lead approval followed by admin approval, publication to master bank, then async **Round 0 / Round 1** Google Sheet tab upsert.
- Shared live candidate simulator embedded in every role's question editing form, with no answer leakage.
- Coding preview/examples in MVP; no code execution.
- Quota target, counting rule and deadlines set by admins rather than fixed in code.
