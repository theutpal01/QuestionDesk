# Inline Images in Questions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors place any number of images inline in a question's prompt, failproof — a bad image reference never fails silently, can't be published, and paste/drag/URL all auto-ingest to ImgBB.

**Architecture:** Add an `image` token to the shared Markdown subset (parser stays pure — always emits the node with the raw URL). A single `safeImageHref` helper enforces the ImgBB host rule in two places: the renderer (shows a loud placeholder for bad URLs) and a schema `superRefine` (blocks publishing). Authoring gains an Insert button plus paste/drag/paste-URL handlers; pasted external URLs go through a new SSRF-hardened server endpoint that re-hosts to ImgBB.

**Tech Stack:** TypeScript (strict), zod (shared), React 19 + Vite (web), Express 5 + pg (api). Tests: `node:test` against built `dist`, web helpers via Vite lib build.

**Spec:** `docs/superpowers/specs/2026-12-28-inline-images-design.md`

## Global Constraints

- Allowed image host rule: a URL that parses as `https://i.ibb.co/…` (https scheme, host exactly `i.ibb.co`). Everything else is "unsupported".
- Allowed media types: `image/png`, `image/jpeg`, `image/webp`. Size cap: 5 MB (`5 * 1024 * 1024`).
- Rendered `<img>` always carries `loading="lazy"` and `referrerPolicy="no-referrer"`.
- New API endpoints require `requireAuth`, CSRF, and `rateLimit` (mirror the existing `/api/v1/attachments/image`).
- The server URL-ingest must reject non-https URLs and hosts resolving to private/loopback/link-local/unique-local/metadata ranges (`127.0.0.0/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `::1`, `fc00::/7`, `169.254.169.254`), re-checked across redirects.
- The parser must stay pure: it never drops an invalid image URL to literal text.
- Existing single "hero image" field and all existing questions keep working unchanged.
- Commit messages: plain, no co-author/attribution lines (repo convention).

## Review Focus

- A non-ImgBB image URL typed/pasted straight into the prompt → placeholder on render **and** blocked at save. → Tasks 2, 3.
- SSRF: a URL whose host resolves to `169.254.169.254`, loopback, or a private range → rejected. → Task 6.
- A redirect from an allowed host to a private IP → rejected (re-check after redirect / disable redirects). → Task 6.
- A remote URL that returns a non-image content-type or a body over 5 MB → rejected. → Task 6.
- Markdown edge cases: `!` not followed by a link stays literal; an image as a whole paragraph and mid-sentence both parse; a `![…](…)` with a title suffix. → Task 1.

---

### Task 1: Markdown image token, `safeImageHref`, `collectImageUrls`

**Files:**
- Modify: `packages/shared/src/markdown.ts`
- Test: `packages/shared/test/contracts.test.mjs`

**Interfaces:**
- Consumes: existing `parseInline`, `MarkdownInline` union, `safeMarkdownHref`.
- Produces:
  - `MarkdownInline` gains `| { type: 'image'; href: string; alt: string }`.
  - `export function safeImageHref(url: string): string | null` — returns `url` when it parses and is `https:` with host `i.ibb.co`, else `null`.
  - `export function collectImageUrls(markdown: string): { alt: string; href: string }[]` — every image reference in the source, in order.

- [ ] **Step 1: Write failing tests** in `contracts.test.mjs`:
  - `test('inline images parse to image nodes with raw href preserved')`: `parseMarkdown('see ![a diagram](https://i.ibb.co/x.png) here')` → the paragraph's children include `{ type: 'image', href: 'https://i.ibb.co/x.png', alt: 'a diagram' }`; a non-ibb URL (`https://evil.test/x.png`) still yields an `image` node with that raw href (NOT literal text); `![alt](url "t")` strips the title; a bare `!` (`cost is 5! really`) yields no image node.
  - `test('safeImageHref enforces the ImgBB host rule')`: accepts `https://i.ibb.co/a/b.png`; returns `null` for `http://i.ibb.co/x`, `https://ibb.co/x`, `https://i.ibb.co.evil.test/x`, `javascript:alert(1)`, `not a url`.
  - `test('collectImageUrls extracts every image reference in order')`: a prompt with two images → two entries with matching `alt`/`href`.
- [ ] **Step 2: Run** `node packages/shared/test/contracts.test.mjs` → FAIL (`safeImageHref`/`collectImageUrls` not exported; no image node).
- [ ] **Step 3: Implement.** In `parseInline`, add an image alternative to the tokenizer **before** the link alternative (image starts with `!`); capture alt + href (+ optional title to discard); emit `{ type: 'image', href, alt }` with the raw href (no validation here). Add `safeImageHref` (like `safeMarkdownHref` but require host `=== 'i.ibb.co'` and `https:`). Add `collectImageUrls` (run the same image regex over the source).
- [ ] **Step 4: Run** the test → PASS.
- [ ] **Step 5: Build & keep old tests green:** `npm run build --workspace @gdg/shared && node packages/shared/test/contracts.test.mjs`. Expected: all pass, including the existing "raw HTML inert / unsafe links unlinked" and emphasis-flanking tests.
- [ ] **Step 6: Commit** (`packages/shared/src/markdown.ts`, `packages/shared/test/contracts.test.mjs`): "add inline image parsing and ImgBB host helpers".

---

### Task 2: Save-time validation blocks unsupported image URLs

**Files:**
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/test/contracts.test.mjs`

**Interfaces:**
- Consumes: `collectImageUrls`, `safeImageHref` (Task 1); existing `questionContentSchema`.
- Produces: no new export; `questionContentSchema` now rejects drafts whose `prompt` or any option `text` contains an image URL that fails `safeImageHref`.

- [ ] **Step 1: Write failing tests:**
  - `test('a non-ImgBB inline image URL is rejected on save')`: a valid MCQ draft but `prompt` contains `![x](https://evil.test/x.png)` → `questionContentSchema.safeParse` fails with an issue whose `path` includes `prompt` and message naming the image.
  - `test('ImgBB inline image URLs pass validation')`: same draft with `![x](https://i.ibb.co/x.png)` → parses OK.
  - `test('a non-ImgBB image in an option text is rejected')`: issue path points at that option.
- [ ] **Step 2: Run** → FAIL (draft currently parses).
- [ ] **Step 3: Implement** a `superRefine` on `questionContentSchema` (applies to all three variants via the shared base, or add to the union result): for `prompt` and each `options[i].text`, call `collectImageUrls` and add an issue per URL where `safeImageHref` returns `null`, message `Image "<alt>" must be inserted with the image button.`, path `['prompt']` or `['options', i, 'text']`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Build & full shared test:** `npm run build --workspace @gdg/shared && node packages/shared/test/contracts.test.mjs` → all pass.
- [ ] **Step 6: Commit**: "reject unsupported inline image URLs at save time".

---

### Task 3: Render inline images with a loud placeholder for bad URLs

**Files:**
- Modify: `apps/web/src/components/MarkdownContent.tsx`
- Modify: `apps/web/src/styles.css`

**Interfaces:**
- Consumes: `safeImageHref` (Task 1), the `image` inline node (Task 1).
- Produces: `renderInline` handles `node.type === 'image'`.

- [ ] **Step 1: Implement render branch.** In `renderInline`, add a `case 'image'`: when `safeImageHref(node.href)` is non-null, return `<img key={index} src={node.href} alt={node.alt} loading="lazy" referrerPolicy="no-referrer" className="md-image" />`; otherwise return `<span key={index} className="md-image-broken" role="img" aria-label="Image can't be shown">⚠ Image can't be shown — use Insert image</span>`.
- [ ] **Step 2: Add CSS** in `styles.css`: `.markdown-content .md-image { max-width: 100%; height: auto; border-radius: … }` (match `.candidate-image`), and `.md-image-broken { … }` a visibly bordered warning chip.
- [ ] **Step 3: Typecheck & build web:** `npm run typecheck --workspace @gdg/web && npm run build --workspace @gdg/web` → pass (confirms the `image` node type from shared is visible and exhaustive `switch` compiles).
- [ ] **Step 4: Verify by eye:** `npm run dev`, author a prompt with an `i.ibb.co` image (renders) and a non-ibb one (placeholder) in the preview. (No unit test — this is pure JSX; the host rule it depends on is tested in Task 1.)
- [ ] **Step 5: Commit**: "render inline images and a placeholder for unsupported URLs".

---

### Task 4: `insertAtCursor` text helper

**Files:**
- Create: `apps/web/src/lib/insert-image.ts`
- Test: `apps/web/test/workflow.test.mjs` (add cases; it drives `../src/lib/<name>.ts` lib builds)

**Interfaces:**
- Produces:
  - `export function imageMarkdown(alt: string, url: string): string` → `` `![${alt}](${url})` `` with `alt` sanitized (strip `]`, newlines).
  - `export function insertAtCursor(value: string, selectionStart: number, selectionEnd: number, insert: string): { value: string; caret: number }` → replaces the `[start,end)` range with `insert`; `caret` is `selectionStart + insert.length`.

- [ ] **Step 1: Write failing test** (follow `workflow.test.mjs` `load('insert-image')` pattern):
  - `insertAtCursor('ab', 1, 1, 'X')` → `{ value: 'aXb', caret: 2 }`.
  - `insertAtCursor('abc', 0, 2, 'Z')` → `{ value: 'Zc', caret: 1 }` (replaces selection).
  - `imageMarkdown('a ] b\nc', 'https://i.ibb.co/x.png')` → `'![a  b c](https://i.ibb.co/x.png)'` (sanitized alt).
- [ ] **Step 2: Run** `node apps/web/test/workflow.test.mjs` → FAIL (module missing).
- [ ] **Step 3: Implement** the two pure functions in `insert-image.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit**: "add insertAtCursor and imageMarkdown helpers".

---

### Task 5: Authoring — Insert button, paste-image, drag-drop

**Files:**
- Modify: `apps/web/src/pages/AuthoringPage.tsx`

**Interfaces:**
- Consumes: `insertAtCursor`, `imageMarkdown` (Task 4); existing `uploadImage(file, slot, onUploaded)`; existing `prompt`/`setPrompt`.
- Produces: UI only.

- [ ] **Step 1: Add a prompt textarea ref** and an `insertImageReference(image: UploadedImage, alt: string)` local that reads the textarea's `selectionStart/End`, calls `insertAtCursor` with `imageMarkdown(alt, image.url)`, `setPrompt(result.value)`, and restores focus + caret to `result.caret`.
- [ ] **Step 2: Add an "Insert image" control** next to the prompt editor: opens the file picker, uploads via `uploadImage(file, 'prompt-inline', …)`, prompts for alt text (inline field/dialog, required ≤250 chars), then `insertImageReference`.
- [ ] **Step 3: Add paste & drop handlers** on the prompt `Textarea`: on `paste`/`drop` with image file(s) in `clipboardData`/`dataTransfer`, `preventDefault`, upload each via `uploadImage`, and `insertImageReference` (alt defaults to the file name, editable after).
- [ ] **Step 4: Typecheck & build web** → pass.
- [ ] **Step 5: Verify by eye** (`npm run dev`): button inserts at caret; pasting a screenshot and dragging a file both upload and insert an `i.ibb.co` reference that renders in the preview.
- [ ] **Step 6: Commit**: "insert inline images from the button, paste, and drag-drop".

---

### Task 6: SSRF-hardened remote-image fetch module

**Files:**
- Create: `apps/api/src/image-fetch.ts`
- Test: `apps/api/test/image-upload.test.mjs` (add cases)

**Interfaces:**
- Consumes: `hasImageSignature` (existing `image-upload.ts`).
- Produces:
  - `export class RemoteImageError extends Error { code: 'BAD_URL' | 'BLOCKED_HOST' | 'TOO_LARGE' | 'NOT_IMAGE' }`
  - `export function isBlockedAddress(ip: string): boolean` — true for loopback/private/link-local/unique-local/metadata ranges listed in Global Constraints.
  - `export async function fetchRemoteImage(url: string, deps?: { fetchImpl?: typeof fetch; lookup?: (host: string) => Promise<string[]> }): Promise<{ bytes: Buffer; mediaType: 'image/png' | 'image/jpeg' | 'image/webp' }>` — validates https, resolves host and rejects blocked addresses, fetches with redirects disabled, enforces the 5 MB cap and an allowed `Content-Type`, and verifies `hasImageSignature`. Throws `RemoteImageError` otherwise.

- [ ] **Step 1: Write failing tests** (inject `fetchImpl` + `lookup`):
  - `isBlockedAddress('169.254.169.254')`, `('127.0.0.1')`, `('10.0.0.5')`, `('192.168.1.1')`, `('::1')` → all `true`; a public IP → `false`.
  - `fetchRemoteImage('http://i.ibb.co/x.png')` → rejects `BAD_URL` (non-https).
  - `fetchRemoteImage('https://metadata.test/x', { lookup: async () => ['169.254.169.254'] })` → rejects `BLOCKED_HOST`.
  - a `lookup` → public IP, `fetchImpl` returns `Content-Type: text/html` → rejects `NOT_IMAGE`; returns a >5 MB body → rejects `TOO_LARGE`; returns a valid PNG (correct type + magic bytes) → resolves `{ bytes, mediaType: 'image/png' }`.
- [ ] **Step 2: Run** `npm run build --workspace @gdg/api && node apps/api/test/image-upload.test.mjs` → FAIL.
- [ ] **Step 3: Implement** `image-fetch.ts`. Default `lookup` uses `node:dns/promises` `lookup(host, { all: true })`; default `fetchImpl` is global `fetch` with `redirect: 'error'`. Enforce the cap by reading the stream with a running byte count (don't trust `Content-Length` alone).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit**: "add SSRF-hardened remote image fetch".

---

### Task 7: `image-from-url` endpoint + authoring paste-URL handler

**Files:**
- Modify: `apps/api/src/server.ts`
- Modify: `apps/web/src/pages/AuthoringPage.tsx`
- Test: `apps/api/test/image-upload.test.mjs` (endpoint-shape assertion is optional; core logic is Task 6)

**Interfaces:**
- Consumes: `fetchRemoteImage` (Task 6), `uploadImageToImgBB` (existing), `insertImageReference` (Task 5), `rateLimit`/`requireAuth` (existing).
- Produces: `POST /api/v1/attachments/image-from-url` accepting `{ url: string }`, returning `201 { data: { url, mediaType, byteSize } }` (same shape as `/attachments/image`); maps `RemoteImageError.code` → 400 `BAD_URL`, 400 `BLOCKED_HOST`, 413 `TOO_LARGE`, 415 `NOT_IMAGE`; ImgBB failures → 502 like the existing route.

- [ ] **Step 1: Add the endpoint** in `server.ts` after the existing image route: `requireAuth`, same two `rateLimit` buckets (new keys `image-from-url-ip`/`-user`), the `imgbbApiKey` 503 guard, parse a small JSON body `{ url }`, `await fetchRemoteImage(url)`, then `uploadImageToImgBB(bytes, mediaType, imgbbApiKey)`, respond `201`. Also allow the path in the null-char/JSON guards near line 296 (`isImageUpload` sibling) as needed.
- [ ] **Step 2: Add the client handler** in `AuthoringPage.tsx`: in the prompt `paste` handler, when `clipboardData` has no image file but a single `text/plain` that is an `http(s)://…` URL, `preventDefault`, POST it to `/api/v1/attachments/image-from-url` (with `X-CSRF-Token`), and on `201` call `insertImageReference(data, '<alt from prompt>')`; on error show the existing `notifyError`.
- [ ] **Step 3: Typecheck & build** api + web → pass.
- [ ] **Step 4: Smoke the endpoint:** with the API running, `curl -X POST …/attachments/image-from-url` (authed) with a blocked URL → 400 `BLOCKED_HOST`; with a public image URL → 201 and an `i.ibb.co` URL. (Manual; SSRF logic is unit-tested in Task 6.)
- [ ] **Step 5: Commit**: "ingest pasted image URLs through a re-hosting endpoint".

---

### Task 8: End-to-end verification & docs

**Files:**
- Modify: `README.md` (one line, if authoring docs mention images)

- [ ] **Step 1: Full build + tests:** `npm run build && npm test && npm run typecheck` → all pass.
- [ ] **Step 2: Manual click-through** (`npm run dev`): author a prompt mixing text and two inline images via button + paste; confirm preview and the candidate view render them; paste a non-ibb URL raw into the text and confirm the placeholder + that save is blocked with the field error.
- [ ] **Step 3:** If README documents authoring, add one line: images can be inserted inline via the button, paste, or drag-drop. Commit.
