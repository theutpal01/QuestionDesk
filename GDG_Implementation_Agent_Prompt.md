# Implementation Agent Prompt — GDG Recruitment Question Management Platform

You are a senior full-stack engineer and product-minded architect. Build a production-ready, secure, responsive **GDG Recruitment Question Management Platform** based on the accompanying `GDG_Question_Platform_PRD.md`.

## Hard constraints (explicit product-owner decisions)

1. User roles are **Member**, **Domain Lead**, and **Administrator**.
2. Authentication is **Google OAuth / OpenID Connect**.
3. Tech stack is **React frontend + Express backend + PostgreSQL database**. TypeScript across the stack is recommended.
4. Round 0: **general technical four-option MCQ**, supporting single-answer and multi-answer modes configured per round, open to all allowlisted members. Round 1: **MCQ, coding, written response** limited to technical subdomains at launch; administrators configure which MCQ answer modes are allowed.
5. Approval requires **assigned domain lead approval first, then final administrator approval**. Only final approval publishes.
6. After final admin approval, store the exact approved revision in the **master question bank** and automatically **sync it to Google Sheets**.
7. Admins configure minimum contribution targets and deadlines. Members see progress and review status.
8. A real-time **candidate-view simulator MUST be part of the question submission/edit form for all three roles**, on desktop and mobile. It is not an admin-only page or a review-only dialog. Candidate view must never reveal correct answers, explanations, secret solutions or reviewer notes.
9. Google OAuth sign-in is **preapproved-allowlist only**. Multiple leads may be assigned to each Round 1 technical subdomain; Round 0 general MCQs instead use a configurable `R0_GENERAL` lead-review pool. Any eligible nonauthor lead may approve to admin.
10. Coding is **preview-only** in MVP; never execute submitted code. After final admin approval, synchronize to separate **Round 0** and **Round 1** tabs of the configured Google spreadsheet.
11. Contribution count rule is a **required admin setting**, not a fixed assumption; support submitted, lead-approved and fully-approved metrics.

## Preferred architecture (unless owner directs otherwise)

- `apps/web`: Vite + React + TypeScript, React Router, TanStack Query, Tailwind + shadcn/ui, React Hook Form, Zod, sanitized Markdown renderer, code highlighting, responsive candidate preview.
- `apps/api`: Node.js + Express + TypeScript, Prisma + PostgreSQL, Google OIDC server-side auth, HttpOnly cookie sessions, scoped role authorization, REST API, structured logging, upload validation.
- `apps/worker`: PostgreSQL-backed background jobs/outbox handling and idempotent Sheets sync with retries.
- `packages/shared`: Zod schemas, TypeScript types, status enums and shared question-renderer contract.
- Storage: secure object storage interface with production S3-compatible adapter; concrete provider configurable until confirmed.
- Tests: Vitest, Supertest and Playwright; use Docker Compose for local PostgreSQL. Supply `.env.example` and README.

## Required implementation order

### Step 1: Specification and design

- Read the entire PRD; present a checklist of **CONFIRMED**, **PROPOSED DEFAULT**, and **OPEN** decisions.
- Do **not** re-open accepted defaults (allowlist, R0/R1 scope, lead coverage, coding preview, or round-separated Sheets). For quota policy provide an admin selector for counting rule; no silent quota assumption. Defer deployment provider and Sheets credential activation until actual environment credentials are provided.
- Provide architecture diagram, data model/ERD, URL/API contract, route and page map, interaction wireframes and milestones.
- Keep the scope to question authoring/review; do not invent a public candidate test-taking product.

### Step 2: Foundation and authentication

- Configure workspace, code quality, migrations and local run scripts.
- Implement real Google OAuth/OIDC authorization code flow and secure server sessions, with CSRF protection, stable Google subject identity and verified-email checks.
- Implement a preapproved verified-email allowlist, secure initial-admin provisioning, admin-provisioned role assignments and scoped lead permissions (multiple leads per R1 subdomain plus R0 general review pool). Block self-approval and out-of-scope approval; flag submissions with no eligible lead rather than skipping lead review.

### Step 3: Authoring and shared preview

- Build shared Markdown, attachment and code-example renderer.
- Implement MCQ (four choices, each text and/or image, with single-answer or multi-answer keys), coding and written question editors with conditional validation. Round settings control the allowed MCQ answer modes. Keep all correct answers private from candidates while exposing them to authorized reviewers and configured exports.
- Enforce accepted round/type/category rules server-side from database settings: all allowlisted members can submit R0 MCQs; R1 MCQ/coding/written questions only for technical subdomains.
- Place **candidate preview next to editor (desktop)** and **Edit/Preview tabs (mobile)** in every role's form. Keep preview updated live while typing; mask all answer/reviewer-only information.
- Add draft autosave, explicit submit confirmation, attachment uploads with validation, optional question/option images, per-question duration in seconds, difficulty and explanation.

### Step 4: Review lifecycle, revisions and master bank

- Model `DRAFT -> PENDING_LEAD -> PENDING_ADMIN -> APPROVED`, with REJECTED and CHANGES_REQUESTED paths at each stage.
- Store immutable reviewed revisions; if content changes, invalidate approvals for the new revision and re-run both stages.
- Lead review only for assigned scopes (R0 general review pool or R1 technical subdomain); admin final review; feedback, audit events and conflict-resistant version checks.
- Build role-specific dashboards, admin-settable contribution policies (including required counting-rule selector for submitted / lead-approved / fully-approved), deadline enforcement, master bank, filters, pagination, and CSV/XLSX export.

### Step 5: Google Sheets sync

- Distinguish Google sign-in from Sheets API authorization. Prefer backend service-account Sheets API access, activated when configured by administrator. Keep credentials out of the client and use separate Round 0 and Round 1 tabs.
- Persist an outbox event atomically with final approval; worker processes idempotently, using `question_id` and revision to update a stable row.
- Retry transient failures; reflect `PENDING/SYNCED/FAILED` and admin retry tools. Do not treat Sheets failures as failed approval or create duplicates.
- Never expose service account credentials in browser code or log confidential credential material.

### Step 6: Verification and delivery

- Provide unit/integration/E2E coverage: permissions, quota/deadline checks, candidate-preview privacy, Markdown safety, image uploads, lead/admin reviews, revision reapproval, Sheets duplicate-prevention and retry failures.
- Run formatting/type checking/tests. Report **actual** results, not guesses.
- Include executable deployment scripts, migrations, seed fixtures, environment templates, secure production configuration and complete README.
- Walk through a working flow: member creates question with preview -> submit -> lead approves -> admin approves -> question appears in master -> Sheets sync succeeds; demonstrate failure retry path.

## Delivery quality bar

- No hardcoded admin authorization in UI alone.
- No fake data pathways, fake OAuth or simulated Sheets success presented as production functionality.
- No secrets in repository; no raw HTML injection in Markdown; no arbitrary coding-question execution without sandbox design.
- Accessible forms and layouts on mobile and desktop; errors/loading/empty states implemented.
- If external credentials are unavailable, provide a well-defined local adapter/mock in test environments **only**, mark real integration as pending and keep production implementation wired for actual credentials.
- Keep source organized, maintainable and documented, with small coherent commits/milestones.
- Remaining integration settings must be surfaced for admin configuration (particularly counting rule, Sheets permission and secret handling, optional answer-key export, hosting). Do not silently choose a business-critical behavior; do not re-ask already accepted defaults.

## Expected output

1. Accepted implementation baseline and an explicit remaining admin-configuration / deployment decision log.
2. Architecture + ERD + endpoints + screen wireframes.
3. Working React/Express/PostgreSQL monorepo.
4. Schema migrations and seed script.
5. Test suite and actual execution results.
6. Deployment and operator documentation.
7. Clear completion matrix for each acceptance criterion in the PRD.

**Start by outlining the architecture and decision log. Do not claim feature completeness until you have demonstrated the end-to-end process.**
