# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React, Express, and PostgreSQL (confirmed); implementation uses TypeScript across an npm workspace.

## Users

GDG recruitment contributors and reviewers: Members author questions, Domain Leads review questions in assigned pools or technical subdomains, and Administrators manage access and policies and make final approval decisions.

## Product Purpose

A secure internal system for authoring, reviewing, and publishing recruitment questions to a master bank and Google Sheets. Success means eligible members can contribute, scoped reviewers can approve a specific revision, and only final-approved current revisions reach publication and the configured Sheets destination.

## Positioning

The product combines a live candidate-view simulator in every authoring form with a two-stage, revision-specific review and publication process. It previews question presentation but is not a candidate test-taking or scoring system.

## Operating Context

Members, leads, and administrators use the same web platform. Google sign-in requires a verified email; the owner has explicitly allowed all `@vitstudent.ac.in` accounts to join as Members, with individual allowlist entries available for additional accounts. The initial local Administrator is `utpal.2024@vitstudent.ac.in`. Round 0 questions are general technical MCQs reviewed by the R0_GENERAL lead pool. Round 1 questions are limited to configured technical subdomains and route to matching leads. Final approval publishes the question and queues synchronization to separate Round 0 and Round 1 spreadsheet tabs.

## Capabilities and Constraints

- Member, Domain Lead, Administrator roles with server-enforced scope and no self-approval.
- Round 0: four-option, single-answer technical MCQs. Round 1: MCQ, coding, and written-response questions.
- Immutable question revisions; material edits require a complete new review.
- Candidate preview must omit correct answers, explanations, reviewer notes, reference solutions, and hidden tests; coding preview never executes submitted code.
- Admin-configurable contribution minimums, deadlines, and an explicit counting rule: SUBMITTED, LEAD_APPROVED, or FULLY_APPROVED.
- Sheets sync is asynchronous and retryable; authentication and Sheets service credentials are separate. Production sync requires real authorized credentials and a configured destination.
- Candidate login/exams, code execution, public submissions, AI question generation, and multi-club SaaS are out of scope.
- Hosting, domain, database and object-storage provider, initial quota values, deadline policies, spreadsheet destination/credential, export of answer keys/explanations, and attachment-link policy remain open.

## Evidence on Hand

The project has an approved implementation prompt and PRD in `GDG_Implementation_Agent_Prompt.md` and `GDG_Question_Platform_PRD.md`. No production user data, organization branding assets, or deployment credentials are supplied; demonstrations must be labeled synthetic.

## Product Principles

- Preview the candidate's experience while authoring, without leaking reviewer-only material.
- Enforce access, routing, and lifecycle rules on the server.
- Treat approvals as specific to an immutable revision.
- Publish only after the final administrator decision; external sync failure must not undo approval.
- Make configurable policies and unresolved deployment choices explicit.

## Accessibility & Inclusion

The platform must support keyboard navigation, labeled controls, announced validation errors, responsive mobile use, and adequate text contrast.
