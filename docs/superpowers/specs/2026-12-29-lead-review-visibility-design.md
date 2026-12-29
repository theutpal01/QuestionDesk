# Lead-review visibility by role + scope — Design

**Status:** draft for approval
**Date:** 2026-12-29
**Author:** Utpal (with Claude)

## Intent and why

Domain leads, community leads, and admins currently cannot reliably see the
questions they are supposed to review. In production, 94 questions sit in
`PENDING_LEAD`; all 94 are visible only to the one lead (`utpal.2024`) who held a
matching `DOMAIN_LEAD` role *at submit time*. Two other domain leads
(`humaidh`, `shashankbhat`) were granted their roles **after** those questions
were submitted and see nothing, and a non-lead account (`gdg`) holds 49 orphaned
assignment rows that render for no one.

Root cause: a lead's queue requires a pre-existing `review_assignments` row for
that specific lead against the question's current revision, written **only** by
`routeToLeadReview` at submit time. Granting a lead role later writes a
`role_assignments` row but never backfills `review_assignments`, so role grants
are **not retroactive**. The fix is to make review visibility and eligibility
follow a reviewer's **current role and scope**, not a snapshot row — so adding a
lead takes effect immediately, org-wide reviewers are supported without
per-question rows, and this class of bug cannot recur.

The user's goal (confirmed): reviewers should see questions by scope —
**(A)** any matching `DOMAIN_LEAD` (R0 → domain, R1 → subdomain), retroactively,
and **(B)** `ADMIN` / `COMMUNITY_LEAD` org-wide — for both new questions and the
existing 94.

## Goals

- A `PENDING_LEAD` question is visible to, and reviewable by, any user who
  **currently**:
  - is a `DOMAIN_LEAD` whose scope matches the question — `R0_GENERAL` with
    `domain_id = q.domain_id`, or `R1_SUBDOMAIN` with
    `subdomain_id = q.subdomain_id`; **or**
  - is an `ADMIN` or `COMMUNITY_LEAD` (organization-wide, every `PENDING_LEAD`
    question).
- Visibility is **retroactive**: granting/removing a role changes what a user
  sees immediately, with no backfill and no per-question action. The existing 94
  become visible to all correctly-scoped leads and all admins/community leads the
  moment this ships.
- The review queue read (`GET /reviews` region of `questions.ts`) and the lead
  dashboard count (`dashboard.ts`) agree exactly.
- An `ADMIN`/`COMMUNITY_LEAD` filing a lead-stage decision counts as *the* lead
  review and advances the question to `PENDING_ADMIN` (my call; see Decisions).

## Non-goals

- No change to the second (admin) review stage, its `isAdmin()` gate, or the
  `PENDING_ADMIN` → `APPROVED` transition.
- No change to the R0/R1 scope model, the role set, or the enabled/allowlist
  (`GOOGLE_ALLOWED_DOMAINS` / `membership_allowlist`) gate — that stays enforced
  at authentication.
- No UI redesign beyond retiring the now-meaningless routing-issues *assign*
  control (see Decisions).
- No data migration. (Cleaning the inert `gdg` rows is optional hygiene, out of
  scope — see Decisions.)

## Anti-goals (these would be failures even if it "works")

- A validly-scoped lead cannot see a question they should review.
- Any self-review slips through (author, or the editor of the current revision,
  reviewing their own work; or one person giving both the lead and the admin
  decision).
- "Row explosion": writing an assignment row per org-wide reviewer per question.
- Requiring a manual per-question assignment step for normal operation.
- First-reviewer-wins semantics break (a question lingering in queues after a
  decision, or two leads both able to decide).

## Constraints

- Stack unchanged: Express 5 + `pg`, Postgres; React 19 web. Tests are
  `node:test` against built `dist` plus the web workflow test.
- `review_actions` remains the authoritative record of who made a stage decision
  and already drives the status transitions and the admin second-reviewer guard
  (`questions.ts:1620`, `questions.ts:419-420`). This design leans on it instead
  of `review_assignments`.
- Preserve the existing self-review exclusions: `q.author_id <> me` and
  "current revision editor must not review" (`questions.ts:1567`), and the admin
  second-reviewer guard (an admin who gave the lead decision cannot give the
  admin decision).
- First-eligible-reviewer-wins stays: the first lead-stage decision flips the
  status off `PENDING_LEAD`, which (with role-based visibility) removes the
  question from every other reviewer's queue automatically.

## Approaches considered

**Approach 1 — Visibility driven by current role + scope (CHOSEN).**
Rewrite the `PENDING_LEAD` branch of the queue read, the dashboard count, and the
lead-review eligibility gate to test the reviewer's *current* role + scope
directly, with no dependency on a `review_assignments` row. Stop creating
per-lead LEAD assignment rows at submit; `routeToLeadReview` only sets
`PENDING_LEAD` and computes a "no eligible domain lead" flag for the admin
warning. The `review_action` a reviewer files stays the decision record and keeps
driving the status transition.
- *Wins:* retroactive by construction; the 94 fix themselves with no migration;
  org-wide roles need zero rows; the orphaned-row and "stranded" classes stop
  mattering; the bug can't recur.
- *Costs:* a focused refactor of the lead-review gate and the routing-issues
  tool's meaning.

**Approach 2 — Keep assignment rows; add fan-out + backfill.** Backfill
`review_assignments` on every role grant/change, extend `routeToLeadReview` to
also write rows for admins/community leads, and one-time-backfill the 94.
- *Rejected:* row explosion for org-wide roles; fan-out must fire on two triggers
  and stay in sync forever; keeps the exact two-table coupling that caused this
  bug.

**Approach 3 — Hybrid** (role-based for admin/community, backfilled rows for
domain leads).
- *Rejected:* two parallel mechanisms, more complexity than Approach 1 for no
  gain.

## The design (Approach 1)

### 1. Shared eligibility predicate

Introduce one SQL predicate, used identically in all three places, that is true
when the current user may review question `q`:

```
   q.status = 'PENDING_LEAD'
   AND q.author_id <> :me
   AND :me is not the creator of q.current_revision_id
   AND EXISTS (
     SELECT 1 FROM role_assignments ra
     WHERE ra.user_id = :me
       AND (
         ra.role IN ('ADMIN','COMMUNITY_LEAD')                       -- org-wide (B)
         OR (ra.role = 'DOMAIN_LEAD' AND (
              (ra.scope = 'R0_GENERAL'  AND ra.domain_id    = q.domain_id)
           OR (ra.scope = 'R1_SUBDOMAIN' AND ra.subdomain_id = q.subdomain_id)
         ))                                                          -- scoped (A)
       )
   )
```

The enabled/allowlist gate is **not** re-checked here; it is enforced at
authentication, so any user reaching these endpoints already passed it (matching
today's behavior).

### 2. Queue read — `questions.ts` (~905-920)

Replace the `PENDING_LEAD … EXISTS(review_assignments x JOIN role_assignments …)`
sub-clause with the predicate above. The `PENDING_ADMIN` branch (admin queue) is
unchanged.

### 3. Dashboard count — `dashboard.ts` (~49-55)

Apply the identical rewrite so the count equals the queue size. Gate stays
`isLead || isAdmin` (community leads already fall under the admin-ish path per
`dashboard.ts:17`; verify community leads are counted — adjust the gate if
needed so `COMMUNITY_LEAD` gets a count).

### 4. Lead-review gate — `handleReview`, stage `LEAD` (`questions.ts:1585-1600`)

Replace the "has an uncompleted `review_assignments` row" check
(`REVIEW_SCOPE_FORBIDDEN`) with the same role+scope `EXISTS` test. Keep the
existing status check (`PENDING_LEAD`), the author check, and the current-editor
self-review check untouched. Effect: matching domain leads **and**
admins/community leads may file the lead decision; everyone else gets
`REVIEW_SCOPE_FORBIDDEN`.

The decision insert into `review_actions` and the status transition
(`APPROVE → PENDING_ADMIN`, `REQUEST_CHANGES → CHANGES_REQUESTED_LEAD`,
`REJECT → REJECTED_LEAD`) are unchanged. The
`UPDATE review_assignments SET completed_at …` line becomes a harmless no-op for
LEAD (no rows); it may be left as-is or scoped to ADMIN — planning detail.

### 5. `routeToLeadReview` — `questions.ts:2130`

Drop the per-lead `INSERT INTO review_assignments` loop. Keep
`UPDATE questions SET status='PENDING_LEAD'`. Recompute `routingIssue` as "no
**eligible domain lead** exists for this scope" using an `EXISTS` over
`role_assignments` (enabled user, matching role+scope) — this still surfaces a
genuine domain-coverage gap even though an admin/community lead could technically
cover it. Keep the audit event (`eligibleLeadCount`, `routingIssue`). Both
callers (submit `:2168` area, resubmit `:2250` area) keep working unchanged.

### 6. Routing-issues admin tool — `questions.ts:1495` (list), `:1459` (assign), `admin.ts:178` (count)

- **List & count (`questionsWithoutLead`)**: redefine from "no assignment row" to
  "`PENDING_LEAD` with no eligible **domain lead** for its scope" (same `EXISTS`
  as `routeToLeadReview`'s flag). Still a useful "which scopes lack a domain lead"
  diagnostic.
- **Assign endpoint `POST /admin/routing-issues/:id/assign`**: retire it — with
  role-based visibility there is no row to create; the fix for a coverage gap is
  to grant a matching `DOMAIN_LEAD` role (or rely on admins/community leads), which
  now takes effect immediately. Replace its body with a clear
  410/409 "no longer needed — grant a domain-lead role instead", or remove the
  route and its web control. (See Decisions — candidate "theirs".)

### 7. Web

- Keep the lead review queue and dashboard as-is (they consume the same API).
- Remove or disable the routing-issues *assign* button/flow if the endpoint is
  retired; keep the routing-issues list as a read-only diagnostic.

### 8. Tests (node:test)

Add/adjust workflow coverage:
- A matching domain lead sees a `PENDING_LEAD` question with **no** pre-existing
  assignment row; a non-matching domain lead does not.
- An `ADMIN` and a `COMMUNITY_LEAD` each see every `PENDING_LEAD` question.
- The author and the current-revision editor are excluded from their own queue.
- Lead-review gate: a matching domain lead and an admin/community lead may
  `APPROVE`; a non-matching user gets `REVIEW_SCOPE_FORBIDDEN`.
- An admin/community lead's lead-`APPROVE` moves the question to `PENDING_ADMIN`;
  that same admin is then blocked at the admin stage
  (`SECOND_REVIEWER_REQUIRED`).
- First reviewer to decide advances the question; it then disappears from other
  reviewers' queues (status no longer `PENDING_LEAD`).
- Dashboard count equals queue size for a lead, a community lead, and an admin.
- Routing-issues list/count = questions with no eligible domain lead for their
  scope.

## Decisions I made (please sanity-check)

1. **Admin/community lead lead-stage decision counts as the lead approval** and
   advances to `PENDING_ADMIN`. The existing admin second-reviewer guard prevents
   the same person also giving the admin decision. (Follows from your "A and B
   both".)
2. **Routing-issues `assign` endpoint/flow is retired** (manual per-question
   assignment no longer makes sense); the list stays as a read-only
   "no domain lead for this scope" diagnostic. — *This is the one I'd most like
   you to confirm; the alternative is keeping a repurposed assign action.*
3. **No data migration.** The 94 light up automatically. The inert rows
   (`utpal`'s 94, `gdg`'s 49) stop affecting anything; deleting `gdg`'s orphaned
   rows is optional hygiene you can run separately and is out of scope here.
4. **routing-issue flag = "no eligible domain lead"** (ignoring the admin/community
   fallback) so scope-coverage gaps still surface.

## What's left to the builder

- Exact SQL phrasing of the shared predicate and whether to express it as a
  reusable string constant vs inline in each of the three queries.
- Whether to delete the routing-issues assign route + web control outright or
  leave a tombstone response (per Decision 2's resolution).
- Whether to keep or drop the now-vestigial LEAD `completed_at` update.
- Confirming the `dashboard.ts` lead-count gate includes `COMMUNITY_LEAD`.
