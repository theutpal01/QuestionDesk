# Lead-review Visibility by Role + Scope Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make lead-review visibility and eligibility follow a reviewer's *current* role + scope (matching domain leads; all admins/community leads), so role grants are retroactive and the existing backlog becomes visible to the right people with no data migration.

**Architecture:** One shared SQL eligibility predicate replaces the per-question `review_assignments`-row dependency in all four lead-stage sites (queue read, dashboard count, lead-review gate, open/history read). `routeToLeadReview` stops writing lead rows and only sets status + a "no eligible domain lead" flag; `review_actions` stays the decision record. The routing-issues tool is redefined to "no domain lead for this scope" and its per-question assign action is retired. A web UI safeguard labels lead vs admin stage and confirms a lead-stage approval.

**Tech Stack:** TypeScript (strict), Express 5 + `pg` (api), React 19 + Vite (web). Tests: `node:test` — DB-free suites via `npm test`; real-DB integration via `npm run test:database` against `database-workflow.test.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-29-lead-review-visibility-design.md`

## Global Constraints

- Eligibility for a `PENDING_LEAD` question = the reviewer **currently** is a `DOMAIN_LEAD` whose scope matches the question's round — `R0` → `R0_GENERAL` + `ra.domain_id = q.domain_id`; `R1` → `R1_SUBDOMAIN` + `ra.subdomain_id = q.subdomain_id` (gated on `rd.code`) — **OR** is an `ADMIN` / `COMMUNITY_LEAD` (organization-wide).
- Always also exclude the author (`q.author_id <> me`) and the current revision's editor (`r.created_by <> me`); these stay where they already are in each site.
- No `review_assignments` row is required to see, open, or review a lead-stage question. No new lead rows are written. `review_actions` remains the decision record and drives status transitions.
- Preserve: first-eligible-reviewer-wins (first lead decision flips status off `PENDING_LEAD`), the admin second-reviewer guard (`SECOND_REVIEWER_REQUIRED`), and all existing status transitions.
- No change to the admin (`PENDING_ADMIN`) stage gate, the role set, the R0/R1 scope model, or the enabled/allowlist auth gate.
- No data migration; the enabled/allowlist check is NOT re-added to these queries (it stays at auth).
- The one shared predicate is defined once (`apps/api/src/review-visibility.ts`) and used verbatim at every site (DRY).
- DB-backed behavioral tests go in `apps/api/test/database-workflow.test.mjs` and run via `RUN_DATABASE_TESTS=1 DATABASE_URL=…_test npm run test:database`. Commit messages: plain, no co-author/attribution lines.

## Review Focus

- **Round confusion:** an `R0_GENERAL` domain lead must NOT see or approve an `R1` question in the same domain (round gating). → Task 1 test + Task 2 gate test.
- **Retroactivity:** a lead granted *after* submission (no assignment row) must see, open, and review the question. → Tasks 1 & 2 tests.
- **Self-review through new breadth:** the author and the current-revision editor must stay excluded even when their role matches. → Task 1 + Task 2 tests.
- **Two-stage integrity:** an admin/community lead who files the lead decision must be blocked from the admin decision. → Task 2 test.
- **Uncovered / inert coverage:** a `PENDING_LEAD` question with no eligible domain lead must surface in routing-issues; an inert old row for a non-lead must grant nothing. → Task 1 no-row test + Task 3 test.

---

### Task 1: Shared eligibility predicate + queue read + dashboard count

**Files:**
- Create: `apps/api/src/review-visibility.ts`
- Create: `apps/api/test/review-visibility.test.mjs` (DB-free regression guard)
- Modify: `apps/api/src/questions.ts` (queue read, ~905-920), `apps/api/src/dashboard.ts` (~49-55), `package.json` (add the new test to the `test` script)
- Test: `apps/api/test/database-workflow.test.mjs` (DB), `apps/api/test/review-visibility.test.mjs`

**Interfaces:**
- Produces: `leadRoleScopeMatch(userParam: string, opts?: { q?: string; rd?: string }): string` — returns an `EXISTS ( … role_assignments … )` SQL fragment that is true when the user named by `userParam` (e.g. `'$1'`) currently holds a role granting lead-review access to the question aliased `opts.q` (default `'q'`) with rounds aliased `opts.rd` (default `'rd'`). The fragment contains ONLY the role/scope test — callers keep their own author/editor/status conditions.

- [ ] **Step 1: DB-free regression test for the fragment**

```js
// review-visibility.test.mjs
import { leadRoleScopeMatch } from '../dist/review-visibility.js';
const sql = leadRoleScopeMatch('$1');
// round gating present for BOTH rounds, org-wide roles present, user param used
assert.match(sql, /rd\.code\s*=\s*'R0'[\s\S]*R0_GENERAL[\s\S]*ra\.domain_id\s*=\s*q\.domain_id/);
assert.match(sql, /rd\.code\s*=\s*'R1'[\s\S]*R1_SUBDOMAIN[\s\S]*ra\.subdomain_id\s*=\s*q\.subdomain_id/);
assert.match(sql, /ra\.role IN \('ADMIN','COMMUNITY_LEAD'\)/);
assert.match(sql, /ra\.user_id\s*=\s*\$1/);
// custom aliases honored
assert.match(leadRoleScopeMatch('$3', { q: ' q2', rd: 'rr' }), /rr\.code\s*=\s*'R0'/);
```

- [ ] **Step 2: Run it, confirm FAIL** (`node apps/api/test/review-visibility.test.mjs` → module not found / assertions fail).

- [ ] **Step 3: Implement `leadRoleScopeMatch` in `apps/api/src/review-visibility.ts`** returning (with the aliases substituted):

```sql
EXISTS (SELECT 1 FROM role_assignments ra WHERE ra.user_id = <userParam> AND (
  ra.role IN ('ADMIN','COMMUNITY_LEAD') OR (ra.role = 'DOMAIN_LEAD' AND (
    (<rd>.code = 'R0' AND ra.scope = 'R0_GENERAL'  AND ra.domain_id    = <q>.domain_id) OR
    (<rd>.code = 'R1' AND ra.scope = 'R1_SUBDOMAIN' AND ra.subdomain_id = <q>.subdomain_id)))))
```

- [ ] **Step 4: Replace the queue read's `PENDING_LEAD` sub-clause** in `questions.ts` (~909-920): drop the `review_assignments x JOIN role_assignments …` EXISTS and substitute `leadRoleScopeMatch('$1')`. Change nothing else — keep the existing top-level `q.author_id <> $1` and the `PENDING_ADMIN` branch exactly as they are. Do NOT add a new editor exclusion to the lead branch: today's read excludes only the author and the current-revision-editor self-review check lives in the gate (Task 2); preserve that split.

- [ ] **Step 5: Replace the dashboard count's identical sub-clause** in `dashboard.ts` (~49-55) with `leadRoleScopeMatch('$1')`. Confirm the `isLead || isAdmin` gate counts `COMMUNITY_LEAD` (it does via `dashboard.ts:16-18`).

- [ ] **Step 6: Add `node apps/api/test/review-visibility.test.mjs`** to the root `package.json` `test` script; run it, confirm PASS.

- [ ] **Step 7: DB integration tests** in `database-workflow.test.mjs` (new `test(...)` block; reuse `seedUser`, add inline `role_assignments` inserts for `ADMIN`/`COMMUNITY_LEAD` as the file already does for ADMIN). Seed each question in `PENDING_LEAD` with **no** `review_assignments` row and assert via `GET /questions/reviews` and the dashboard count:
  - R0 question in domain D → seen by a `DOMAIN_LEAD R0_GENERAL/D`; NOT seen by a `DOMAIN_LEAD R0_GENERAL/other`.
  - R1 question in D/subdomain S → seen by `DOMAIN_LEAD R1_SUBDOMAIN/S`; NOT seen by `DOMAIN_LEAD R0_GENERAL/D` (round gating) nor `R1_SUBDOMAIN/otherS`.
  - Both questions → seen by an `ADMIN` and by a `COMMUNITY_LEAD`.
  - A question authored by lead X → NOT in X's own queue; a question whose current revision was edited by lead X → NOT in X's queue.
  - Dashboard count equals the `/reviews` row count for a lead, a community lead, and an admin (working set under 200).

- [ ] **Step 8: Run** `RUN_DATABASE_TESTS=1 DATABASE_URL=<…_test> npm run test:database` → PASS. (If no local `_test` Postgres is available, report it as an execution blocker — do not skip silently.)

- [ ] **Step 9: Commit** (`git add apps/api/src/review-visibility.ts apps/api/test/review-visibility.test.mjs apps/api/src/questions.ts apps/api/src/dashboard.ts package.json && git commit -m "visibility: lead review follows current role and scope"`).

### Task 2: Lead-review gate + open/history read access

**Files:**
- Modify: `apps/api/src/questions.ts` (`handleReview` LEAD gate ~1585-1600; `getReadableQuestion` ~2193-2262)
- Test: `apps/api/test/database-workflow.test.mjs`

**Interfaces:**
- Consumes: `leadRoleScopeMatch` from Task 1.

- [ ] **Step 1: DB tests (write first)** in `database-workflow.test.mjs`:
  - An eligible `DOMAIN_LEAD` with **no** pre-existing assignment row can `GET /questions/:id`, `GET /questions/:id/history`, and `POST /questions/:id/lead-review` `{decision:'APPROVE'}` → question status becomes `PENDING_ADMIN`.
  - An `ADMIN` and a `COMMUNITY_LEAD` can each file the lead review (APPROVE advances to `PENDING_ADMIN`).
  - A non-matching domain lead gets `403 REVIEW_SCOPE_FORBIDDEN` on lead-review and `404 QUESTION_NOT_FOUND` on `GET /:id`.
  - After an admin files the lead review, that same admin calling `admin-review` gets `403 SECOND_REVIEWER_REQUIRED`.
  - After the question advances past `PENDING_LEAD`, a previously-eligible domain lead can no longer `GET /:id` (404) — read access tracks status.

- [ ] **Step 2: Run the new block, confirm FAIL** (gate still requires an assignment row; `getReadableQuestion` 404s for the row-less lead).

- [ ] **Step 3: Rewrite the LEAD branch gate** in `handleReview` (~1585-1600): replace the `review_assignments x JOIN role_assignments …` lookup and its `REVIEW_SCOPE_FORBIDDEN` throw with a check on `leadRoleScopeMatch` for the acting user against this question. Keep the preceding author check, the current-editor self-review check (`questions.ts:1567`), and the `status === 'PENDING_LEAD'` check unchanged. The `UPDATE review_assignments SET completed_at …` line may stay (harmless no-op for LEAD) or be scoped to ADMIN — implementer's call.

- [ ] **Step 4: Update `getReadableQuestion`** (~2193-2262): for the `PENDING_LEAD` non-admin case, replace the uncompleted-`review_assignments`-row requirement with `leadRoleScopeMatch`; ensure `ADMIN`/`COMMUNITY_LEAD` take the existing admin read path (confirm the admin check here includes `COMMUNITY_LEAD`, matching `dashboard.ts`). Read access remains limited to `PENDING_LEAD` status for domain leads.

- [ ] **Step 5: Run** `npm run test:database` → PASS.

- [ ] **Step 6: Commit** (`git commit -m "visibility: gate lead review and question open by role and scope"`).

### Task 3: routeToLeadReview, routing-issues redefinition, retire assign

**Files:**
- Modify: `apps/api/src/questions.ts` (`routeToLeadReview` ~2130; routing-issues list ~1495; assign endpoint ~1459), `apps/api/src/admin.ts` (`questionsWithoutLead` count ~178), `apps/api/src/review-visibility.ts` (add helper)
- Test: `apps/api/test/database-workflow.test.mjs`

**Interfaces:**
- Produces: `eligibleDomainLeadExists(opts?: { q?: string; rd?: string }): string` — an `EXISTS` fragment true when at least one **enabled** `DOMAIN_LEAD` matches the question's round + scope (domain leads only — the admin/community fallback is deliberately excluded so coverage gaps still surface). No parameter other than the aliases; it closes over `role_assignments`/`users`.

- [ ] **Step 1: DB tests (write first)** in `database-workflow.test.mjs`:
  - Submit a question in a domain/subdomain with **no** matching domain lead → status `PENDING_LEAD`, and it appears in `GET /admin/routing-issues` and in the admin `questionsWithoutLead` count.
  - Submit with a matching domain lead present → NOT in routing-issues (even though no `review_assignments` row is written).
  - Granting a matching domain lead afterward removes it from routing-issues on the next read.
  - `POST /admin/routing-issues/:id/assign` returns `410` (retired).
  - Assert no `review_assignments` LEAD row is created by submission (`SELECT count(*) … stage='LEAD'` stays 0 for the new question).

- [ ] **Step 2: Run, confirm FAIL.**

- [ ] **Step 3: Implement `eligibleDomainLeadExists`** in `review-visibility.ts` (EXISTS over `role_assignments ra JOIN users u ON u.id=ra.user_id AND u.enabled`, `ra.role='DOMAIN_LEAD'`, round-gated scope match as in `leadRoleScopeMatch`'s DOMAIN_LEAD branch).

- [ ] **Step 4: Edit `routeToLeadReview`** (~2130): delete the `for (const lead of leads.rows) … INSERT INTO review_assignments …` loop and the preceding eligible-leads `SELECT`; keep `UPDATE questions SET status='PENDING_LEAD'`; compute `routingIssue` via a single query using `eligibleDomainLeadExists` for the question; keep the audit event fields (`eligibleLeadCount` may become a 0/1 presence flag or a count — keep `routingIssue` accurate).

- [ ] **Step 5: Redefine routing-issues list** (~1495) and **`questionsWithoutLead`** (`admin.ts` ~178): `WHERE q.status='PENDING_LEAD' AND NOT eligibleDomainLeadExists(...)`.

- [ ] **Step 6: Retire the assign endpoint** (~1459): replace the handler body with `sendError(response, 410, 'ROUTING_ASSIGN_RETIRED', 'Assigning individual questions is no longer needed — grant a domain-lead role for the scope instead.')`. (Deleting the route entirely is acceptable if the web control is removed in Task 4; a 410 tombstone is the safe default.)

- [ ] **Step 7: Run** `npm run test:database` → PASS.

- [ ] **Step 8: Commit** (`git commit -m "routing: define lead coverage by role and retire per-question assign"`).

### Task 4: Web — stage labelling, lead-approve confirmation, remove assign control

**Files:**
- Modify: `apps/web/src/pages/ReviewPage.tsx` (stage label + lead-approve confirmation), the admin page holding the routing-issues *assign* button (remove it)
- Test: web typecheck + build (no component unit harness in this repo)

**Interfaces:**
- Consumes: the API behavior from Tasks 1-3 (unchanged request/response shapes; the assign endpoint now returns 410).

- [ ] **Step 1: Stage label + confirmation.** In the review UI, show whether the open item is a **lead-stage** or **admin-stage** review (driven off status, as the Approve button already is). On a **lead-stage** approve, require a confirmation ("This is the LEAD review — a different administrator must give final approval.") before POSTing. Keep admin-stage approve as-is.

- [ ] **Step 2: Remove the routing-issues assign button/flow** from the admin page; keep the routing-issues list rendering (now read-only "no domain lead for this scope"). Remove any now-dead call to the assign endpoint.

- [ ] **Step 3: Verify** `npm run typecheck --workspace @gdg/web && npm run build --workspace @gdg/web` → pass. Note in the report that the confirmation + labelling are a UX guard over the server's existing `SECOND_REVIEWER_REQUIRED` enforcement, which still holds regardless.

- [ ] **Step 4: Commit** (`git commit -m "review ui: label review stage, confirm lead approval, drop assign control"`).

### Task 5: End-to-end verification & docs

**Files:**
- Modify: `README.md` / admin docs only if they describe routing-issues assignment (one line)

- [ ] **Step 1: Full DB-free suite:** `npm run build && npm test && npm run typecheck` → all pass.
- [ ] **Step 2: DB suite:** `RUN_DATABASE_TESTS=1 DATABASE_URL=<…_test> npm run test:database` → all pass. If no `_test` Postgres is available in the environment, report it as a blocker and hand the run to the user (do not mark the feature verified without it).
- [ ] **Step 3: Docs:** if any doc describes the routing-issues *assign* action or "assign to lead" making questions visible, update it to "grant a domain-lead role (takes effect immediately)"; otherwise note none needed. Commit if changed.
- [ ] **Step 4: Manual checklist for the real app** (write into the task report for the user to run against production data, read-first): confirm `humaidh` and `shashankbhat` now see the backlog in their scope; an admin and a community lead see all pending-lead items; the lead-approve confirmation appears; the routing-issues assign control is gone; a question with no matching domain lead shows under routing-issues. (No production write; visibility is automatic once deployed.)
