# Graph Report - Question-Portal  (2026-10-10)

## Corpus Check
- 69 files · ~165,981 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 4 file(s) not represented in the graph (top: .example 1, (none) 1, .css 1)

## Summary
- 524 nodes · 833 edges · 31 communities (21 shown, 10 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 11 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Web Client UI
- API Authentication and Questions
- Content Rendering and Export
- Admin Management
- API Dependencies
- Authentication and Sessions
- Web Dependencies
- Question API and Reviews
- Google Sheets Sync
- Workspace Scripts and Dependencies
- Admin API
- Database Migrations
- Vercel Deployment
- Image Upload and API Server
- Shared Package
- API TypeScript Build
- Database and Dashboard API
- Product and Architecture Documents
- Shared TypeScript Settings
- Web TypeScript Settings
- Shared Package Build
- Infrastructure Constraints
- Authoring Studio Design
- Web HTML Entry
- Brand Icon
- Session Record
- Local PostgreSQL
- Implementation Prompt
- Product Requirements
- CI Workflow
- Project README

## God Nodes (most connected - your core abstractions)
1. `AdminPage()` - 27 edges
2. `AuthoringPage()` - 25 edges
3. `PortalLayout()` - 15 edges
4. `QuestionBankPage()` - 14 edges
5. `requireAuth()` - 12 edges
6. `react` - 12 edges
7. `PortalLoading()` - 11 edges
8. `useToastMessage()` - 11 edges
9. `query()` - 9 edges
10. `usePortalSession()` - 9 edges

## Surprising Connections (you probably didn't know these)
- `Dual-Proof Workbench` --semantically_similar_to--> `Connected Contribution Studio`  [INFERRED] [semantically similar]
  .impeccable/directions/authoring.md → DESIGN.md
- `MarkdownContent()` --calls--> `parseMarkdown()`  [EXTRACTED]
  apps/web/src/components/MarkdownContent.tsx → packages/shared/src/markdown.ts
- `testSheets()` --calls--> `notifySuccess()`  [EXTRACTED]
  apps/web/src/pages/AdminPage.tsx → apps/web/src/components/ToastNotifications.tsx
- `Implementation Plan and Scope` --references--> `Authoring Direction`  [EXTRACTED]
  docs/IMPLEMENTATION_PLAN.md → .impeccable/directions/authoring.md
- `Authoring Direction` --references--> `GDG Recruitment Workspace Design System`  [EXTRACTED]
  .impeccable/directions/authoring.md → DESIGN.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Review, publication, and Sheets sync flow** — architecture_architecture_baseline, architecture_question_revision_immutability, architecture_sheets_outbox [INFERRED 0.85]

## Communities (31 total, 10 thin omitted)

### Community 0 - "Web Client UI"
Cohesion: 0.06
Nodes (58): GdgMark(), GdgMarkProps, PortalLayout(), signOut(), PortalLoading(), PortalSession, SidebarCollapseControl(), usePortalSession() (+50 more)

### Community 1 - "API Authentication and Questions"
Cohesion: 0.05
Nodes (12): child, config, exportedJwk, jwk, { privateKey, publicKey }, transaction, json(), seedUser() (+4 more)

### Community 2 - "Content Rendering and Export"
Cohesion: 0.07
Nodes (37): CodeHighlight(), keywords, tokenPattern(), MarkdownContent(), renderBlock(), renderInline(), approvedBankCsv(), ApprovedBankExportRow (+29 more)

### Community 3 - "Admin Management"
Cohesion: 0.07
Nodes (21): AdminPage(), savePolicy(), testSheets(), AdminRequestError, AllowEntry, AllowlistData, ApiError, AuditEntry (+13 more)

### Community 4 - "API Dependencies"
Cohesion: 0.06
Nodes (31): dependencies, cors, express, @gdg/shared, helmet, pg, zod, devDependencies (+23 more)

### Community 5 - "Authentication and Sessions"
Cohesion: 0.10
Nodes (25): allowedEmailDomains(), authError(), AuthFailure, clearCookie(), constantStringEqual(), cookieAttributes(), cookiePrefix(), csrfCookieName() (+17 more)

### Community 6 - "Web Dependencies"
Cohesion: 0.07
Nodes (28): dependencies, @gdg/shared, lucide-react, react, react-dom, sonner, vite, @vitejs/plugin-react (+20 more)

### Community 7 - "Question API and Reviews"
Cohesion: 0.11
Nodes (22): ApiFailure, bankFiltersSchema, canBrowseApprovedBank(), canLeadAdministerQuestion(), enforcePolicy(), getReadableQuestion(), handleReview(), insertAttachment() (+14 more)

### Community 8 - "Google Sheets Sync"
Cohesion: 0.18
Nodes (23): accessToken(), ensureHeaders(), fetchApprovedQuestionIdentifiers(), getIntegration(), headers, Integration, isObject(), JsonObject (+15 more)

### Community 9 - "Workspace Scripts and Dependencies"
Cohesion: 0.10
Nodes (20): dependencies, react-icons, devDependencies, concurrently, typescript, name, private, scripts (+12 more)

### Community 10 - "Admin API"
Cohesion: 0.14
Nodes (12): AdminFailure, audit(), policySchema, roleAssignmentsSchema, roundSettingsSchema, savePolicy(), sendAdminFailure(), sendError() (+4 more)

### Community 11 - "Database Migrations"
Cohesion: 0.13
Nodes (11): email, localEnvPath, pool, applied, args, env, files, localEnvPath (+3 more)

### Community 12 - "Vercel Deployment"
Cohesion: 0.12
Nodes (15): buildCommand, entrypoint, framework, installCommand, root, rewrites, $schema, services (+7 more)

### Community 13 - "Image Upload and API Server"
Cohesion: 0.18
Nodes (11): router, router, getImgBBUrl(), hasImageSignature(), ImgBBRejectedError, uploadImageToImgBB(), router, app (+3 more)

### Community 14 - "Shared Package"
Cohesion: 0.13
Nodes (14): dependencies, fflate, zod, zod, main, name, private, scripts (+6 more)

### Community 15 - "API TypeScript Build"
Cohesion: 0.17
Nodes (11): compilerOptions, esModuleInterop, lib, module, moduleResolution, outDir, rootDir, types (+3 more)

### Community 16 - "Database and Dashboard API"
Cohesion: 0.22
Nodes (7): router, databasePool, inTransaction(), isDatabaseConfigured(), localEnvPath, query(), express

### Community 17 - "Product and Architecture Documents"
Cohesion: 0.20
Nodes (7): Implementation Baseline and System Architecture, Google Sheets Outbox Sync, GDG Recruitment Workspace Design System, Implementation Plan and Scope, Google Sheets Sync, Authoring Direction, Product Truth

### Community 18 - "Shared TypeScript Settings"
Cohesion: 0.20
Nodes (9): compilerOptions, exactOptionalPropertyTypes, forceConsistentCasingInFileNames, module, moduleResolution, noUncheckedIndexedAccess, skipLibCheck, strict (+1 more)

### Community 19 - "Web TypeScript Settings"
Cohesion: 0.22
Nodes (8): compilerOptions, jsx, lib, noEmit, types, extends, include, ../../tsconfig.base.json

### Community 20 - "Shared Package Build"
Cohesion: 0.22
Nodes (8): compilerOptions, declaration, lib, outDir, rootDir, extends, include, ../../tsconfig.base.json

## Knowledge Gaps
- **30 isolated node(s):** `@gdg/shared`, `zod`, `@types/cors`, `@types/express`, `@types/pg` (+25 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 295 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `CandidateQuestion` connect `Web Client UI` to `Content Rendering and Export`, `Question API and Reviews`?**
  _High betweenness centrality (0.085) - this node is a cross-community bridge._
- **Are the 5 inferred relationships involving `requireAuth()` (e.g. with `admin.ts` and `auth.ts`) actually correct?**
  _`requireAuth()` has 5 INFERRED edges - model-reasoned connections that need verification._
- **What connects `@gdg/shared`, `zod`, `@types/cors` to the rest of the system?**
  _30 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Web Client UI` be split into smaller, more focused modules?**
  _Cohesion score 0.059720869847452125 - nodes in this community are weakly interconnected._
- **Why does `express` connect `Database and Dashboard API` to `API Dependencies`, `Authentication and Sessions`, `Question API and Reviews`, `Admin API`, `Image Upload and API Server`?**
  _High betweenness centrality (0.069) - this node is a cross-community bridge._
- **Should `API Authentication and Questions` be split into smaller, more focused modules?**
  _Cohesion score 0.05217391304347826 - nodes in this community are weakly interconnected._
- **Why does `fflate` connect `Shared Package` to `API Authentication and Questions`, `Content Rendering and Export`?**
  _High betweenness centrality (0.066) - this node is a cross-community bridge._