# Operations and security runbook

This runbook documents the current platform setup and the decisions required before production. It does not choose a hosting provider, database provider, retention period, recovery target, or secret manager for the owner. **AWS services, accounts, credentials, SDKs, and tooling are prohibited for this project.**

## Production readiness

Do not open the platform to members until each item is complete:

- [ ] Select non-AWS hosting, database hosting, secret storage, and production domain.
- [ ] Define backup interval and retention, encryption/key ownership, recovery point objective, recovery time objective, restore-drill cadence, and the person responsible for recovery.
- [ ] Restrict PostgreSQL network access to the API and trusted operator environment.
- [ ] Configure Google OAuth client ID/secret, exact HTTPS redirect URI, and browser origin. Keep OAuth secrets server-side.
- [ ] Configure verified-email access policy. The current owner decision allows all `@vitstudent.ac.in` accounts as Members; configure this through `GOOGLE_ALLOWED_DOMAINS`. Domain users receive Member access only; elevated roles require explicit role assignments.
- [ ] Configure `IMGBB_API_KEY` server-side. ImgBB image URLs are public to anyone who has the link; upload candidate-facing images only. Never upload answers, reviewer notes, source material, hidden tests, or reference solutions.
- [ ] If Sheets sync will be used, provide the service-account JSON, spreadsheet, separate Round 0 and Round 1 tabs, tab permissions, and explicit answer-key/explanation/image-URL export choices. Run the admin connection test before enabling sync.
- [ ] Set the exact first-admin email in protected configuration and run the one-time admin bootstrap after migrations. The local ignored `.env` currently sets `utpal.2024@vitstudent.ac.in`; remove the bootstrap variable from the running environment afterward.
- [ ] Assign at least one active eligible nonauthor lead to `R0_GENERAL` and every R1 subdomain that will accept submissions. Configure contribution policies explicitly, including minimum/target, counting rule, timezone, opening/deadline, and late/revision behavior.
- [ ] Configure HTTPS, same-origin `/api` routing, SPA deep-link fallback, production secure cookies, request limits, and security headers.
- [ ] Run hosted CI, the database workflow, a browser walkthrough, and the acceptance matrix before inviting members.

## First deployment

1. Build the reviewed commit with `npm ci`, `npm test`, `npm run typecheck`, and `npm run build`.
2. Inject production settings through the selected non-AWS secret manager or protected deployment environment. Never commit `.env`, paste secret values into chat/tickets, or log them.
3. From a trusted operator environment, run `npm run db:migrate` with production `DATABASE_URL`. Confirm `/api/v1/ready` returns HTTP 200 and `schema: ready`.
4. Set `INITIAL_ADMIN_EMAIL` only for `npm run db:bootstrap-admin`. The script refuses if any administrator already exists.
5. Sign in through Google as that account; verify the allowlist and MEMBER/ADMIN roles. Remove the bootstrap variable.
6. Configure allowlist, scoped leads, and explicit contribution policies in the admin console. Resolve routing issues by granting a domain-lead role for the scope in People & roles (effective immediately); admins and community leads can also perform the lead review. Never bypass lead review.
7. If Sheets is enabled, configure its service identity, spreadsheet, two tabs, and export selections. Test the connection, then verify an approved question creates one sync job and an idempotent row.
8. Upload a non-sensitive PNG/JPEG/WebP under 5 MiB and confirm its public URL renders in candidate preview with alt text. Confirm no private evaluation content is shown.

Production needs a same-origin reverse proxy or equivalent routing so the web app's `/api` requests reach Express, and client-side routes return the SPA entry point. Terminate HTTPS at the selected non-AWS hosting layer and set `WEB_ORIGIN` and `GOOGLE_REDIRECT_URI` to the exact public origins. This repository does not include provider-specific deployment manifests.

## Database backup and restore

No backup provider or retention period has been selected. Before production, record backup interval, retention, encryption/key owner, restore target, RPO, RTO, restore-test cadence, and operational owner. Keep backups encrypted, access-controlled, separate from the app host, and outside this repository; use only an approved non-AWS destination.

Example logical backup with PostgreSQL tools (replace placeholders; do not put passwords in shell history):

```sh
pg_dump --format=custom --no-owner --file="$BACKUP_FILE" "$DATABASE_URL"
```

Encrypt the dump using the organization’s selected key process before transfer. Record its timestamp, checksum, schema migration version, and operator in the protected operations log.

Restore into a fresh, isolated database first:

```sh
createdb "$RESTORE_DATABASE"
pg_restore --no-owner --dbname="$RESTORE_DATABASE" "$BACKUP_FILE"
```

Verify row counts and referential integrity, run the API against the restored database in isolation, check `/api/v1/ready`, and review questions, immutable revisions, review actions, audit events, and pending Sheets jobs. A restore is complete only after the agreed recovery objectives are met and the drill is recorded. Do not point production traffic at a restored database until an authorized operator approves it.

## Routine operations

- Monitor `/api/v1/health` for process status and `/api/v1/ready` for database/schema readiness. A readiness failure does not authorize skipping migrations or reviews.
- Review admin routing issues (questions with no eligible domain lead). Grant a domain-lead role for the scope in People & roles (effective immediately); admins and community leads can also perform the lead review. A missing domain lead must never bypass lead review.
- Review contribution policies before each recruitment round; do not rely on implicit values for minimums, counting rule, dates, timezone, or late submissions.
- Monitor Sheets jobs. Check credentials, tabs, and permissions before retrying. Approval remains authoritative if Sheets is unavailable; retries must not create duplicate rows.
- Treat ImgBB URLs as public. If an image must be removed, use the provider’s controls; the portal does not retain an ImgBB deletion credential/link.
- Archive unneeded questions through the admin bank action with an auditable reason. This soft-deletes them from portal lists/exports without removing revisions or audit history. Previous Google Sheets rows are retained; remove those separately if the organization requires their removal.
- Shut down gracefully so Express can stop the Sheets worker and close PostgreSQL connections. Apply migrations as a controlled release step before serving new code.

## Credential rotation and incidents

- Rotate Google OAuth, ImgBB, and Sheets credentials through their providers and the selected secret store. Verify the connection, then revoke the old value.
- For a suspected account/session compromise, disable the allowlist entry or user, revoke sessions, remove inappropriate roles, and preserve audit history.
- For an exposed ImgBB URL, assume the image was public. Remove it through ImgBB, replace it if needed, and follow the organization’s incident process if confidential content was exposed.
- For unauthorized publication/access, stop submissions if needed, preserve database/audit evidence, disable affected accounts/integrations, and follow the organization’s incident policy. This platform does not define legal notification timelines.
- Do not delete audit records or rewrite approved content to conceal an incident. Correct content through a new immutable revision and normal review.

## Owner decisions still required

- Non-AWS hosting, production domain/TLS, database provider, secret manager, and SPA/API routing.
- Backup interval, retention, encryption/key owner, RPO, RTO, restore drills, and operational owner.
- Sheets enablement, spreadsheet/tabs, and answer-key, explanation, and image-link export policy.
- Production first admin, lead coverage, recruitment cohorts, and contribution policy values. The local first admin and `@vitstudent.ac.in` Member-domain policy are configured; ensure the production policy is intentional before launch.
- Retention/deletion policy for question content, audit history, sessions, and public candidate images.
