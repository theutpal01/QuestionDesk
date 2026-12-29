# Inline Images in Questions — Design

**Date:** 2026-12-28
**Status:** Proposed (awaiting approval)

## Intent & why

Authors can currently attach exactly **one** image to a question, and it always
renders at a fixed spot (right after the prompt). They cannot put a figure next
to the text that refers to it, place it between paragraphs, or use more than one.
This change lets an author drop an image **anywhere in the prompt text**, as many
as they need, so a diagram appears exactly where the question talks about it.

We do this by giving the existing Markdown subset an image syntax
(`![alt](url)`) and adding an "Insert image" control to the prompt editor that
uploads to ImgBB (the existing pipeline) and writes the reference at the cursor.

## Goals

- `![alt text](https://i.ibb.co/…)` in any Markdown field renders as an image.
- An "Insert image" button in the prompt editor uploads a file and inserts the
  reference at the caret, prompting for alt text.
- Any number of inline images per prompt.
- Images render responsively (never overflow their column; scale down on narrow
  screens) with the alt text as `alt`, `loading="lazy"`, and
  `referrerPolicy="no-referrer"` — matching the existing hero image.
- Existing questions and the existing single "hero image" field keep working
  unchanged.
- **Failproof:** an image reference can never fail *silently*. A reference that
  won't render shows a loud placeholder (not literal text), the question cannot
  be published while it holds one, and the common "wrong" actions (paste, drag,
  paste-a-URL) are turned into correct ones by auto-ingesting to ImgBB.

## Non-goals

- No block/column layout editor, no drag-to-reorder (that was the larger option
  we set aside).
- No change to MCQ options' existing single-image field.
- No new image host. Inline images must be ImgBB URLs, same as uploads today.
- The dead `imagePlacement` ('before'/'after') schema field is **not** revived
  here; it stays unused. (Noted for cleanup, out of scope.)

## Anti-goals (would make this a failure)

- Rendering an `<img>` for an arbitrary external URL — that would let a question
  body pull a candidate's browser to any host (tracking / SSRF-by-proxy). Inline
  images are restricted to `https://i.ibb.co/…`; anything else stays literal text.
- Breaking the current Markdown security posture (raw HTML inert, unsafe links
  unlinked).

## Constraints (from the codebase)

- Uploaded images are already constrained to `https://i.ibb.co` HTTPS
  (`uploadedImageSchema` in `packages/shared/src/index.ts`). Inline images reuse
  that same host rule at **render** time.
- The Markdown parser (`packages/shared/src/markdown.ts`) is a hand-written
  subset with a single inline tokenizer regex; it currently has no image token.
- Markdown is stored verbatim in `prompt`/option `text` and already flows through
  CSV/XLSX export untouched, so inline references travel with exports for free.
- Upload goes through `uploadImage(file, slot, onUploaded)` →
  `POST /api/v1/attachments/image`, returning `{ data: { url, mediaType, byteSize } }`.
- Prompt is a controlled `Textarea` (`prompt` / `setPrompt`, id `question-prompt`).

## Approaches considered

1. **Position the one existing image** (before/after/left/right). Small, but not
   "dynamic" — still one image, fixed slots. Rejected: doesn't meet the goal.
2. **Inline images via Markdown** (chosen). True anywhere-placement, any count,
   reuses Markdown + ImgBB. Medium size.
3. **Block layout editor** (arrange text/image/code blocks, columns, reorder).
   Richest but a new data model + editor. Rejected: large, more than asked.

Chosen: **#2**.

## Design

### 1. Parser — add an inline image token
In `parseInline` (`packages/shared/src/markdown.ts`), add an `image` alternative
to the tokenizer **before** the link alternative (image syntax `![…](…)` starts
with `!`, so it must be tried first). New inline node:

```ts
| { type: 'image'; href: string; alt: string }
```

The parser stays pure: it **always** emits the `image` node preserving the raw
`href` and `alt` — it does *not* drop invalid URLs to literal text. The host rule
lives in one exported helper, `safeImageHref(url)` (returns the URL when it parses
as `https://i.ibb.co/…`, else `null`), which both the renderer (Layer 1) and the
schema check (Layer 2) call, so the rule is defined once.

An image that is the sole content of a paragraph still lives as an inline node;
CSS gives `.markdown-content img` `display:block` behavior via normal flow
(block figure when alone, inline-ish otherwise). No new block type needed.

### 2. Renderer — render the image node
In `renderInline` (`apps/web/src/components/MarkdownContent.tsx`), add a case for
`image`. When `safeImageHref(node.href)` passes, emit:

```tsx
<img src={node.href} alt={node.alt} loading="lazy" referrerPolicy="no-referrer" />
```

When it fails, emit the Layer-1 broken placeholder instead of the `<img>` (never
the literal text). CSS
(`.markdown-content img { max-width: 100%; height: auto; border-radius: … }`)
so images never overflow and scale on small screens. This covers the preview and
the real candidate view, since both use `MarkdownContent`.

### 3. Authoring — "Insert image" at the caret
Add an `insertAtCursor` helper and a ref to the prompt `Textarea`. A new "Insert
image" button (reusing the ImgBB `uploadImage` flow under a per-insert `slot`)
opens the file picker; on success it:
- prompts for alt text (small inline field / dialog, required, ≤250 chars to
  match `altText` limits),
- inserts `![<alt>](<url>)` at the current selection in `prompt`,
- calls `setPrompt` and restores focus/caret after the inserted text.

The existing hero-image field stays as-is. Inline insert is offered on the
**prompt** editor only; options keep their current single-image field.

### 4. Failproofing — three layers

**Layer 1 — nothing fails silently (render).** In `renderInline`, when
`safeImageHref` rejects an image URL, render a **visible placeholder** element
(`<span class="md-image-broken">⚠ Image can't be shown — use Insert image</span>`),
not the literal `![…]` text. The placeholder appears in both the author preview
and the candidate view, so a bad reference is obvious the moment it's typed.
(This differs from unsafe *links*, which stay literal — a missing image is more
damaging than a missing link, so it must shout.)

**Layer 2 — can't be published broken (save-time validation).** Add a
`collectImageUrls(markdown)` helper in shared that extracts every `![…](url)` URL,
and a `superRefine` on `questionContentSchema` (over `prompt` and each option
`text`) that rejects the draft if any extracted URL fails the ImgBB host rule,
with a message like `Image "<alt>" must be inserted with the image button.` and
the issue path pointing at `prompt`/the option. Because the whole review workflow
validates through `questionContentSchema`, a question with an unrenderable image
cannot be saved, submitted, or approved. This is the real backstop.

**Layer 3 — pasting/dragging "just works" (auto-ingest).** The prompt editor
gains clipboard-paste, drag-drop, and paste-a-URL handlers that all route through
ImgBB and insert the resulting `![alt](https://i.ibb.co/…)` at the caret:
- **Paste image data / drag-drop file:** same as the Insert button — upload the
  bytes via `uploadImage` → insert reference. (No new server work.)
- **Paste an external image URL:** POST the URL to a **new** endpoint
  `POST /api/v1/attachments/image-from-url`, which server-side fetches it once,
  validates, and re-hosts to ImgBB, returning an `UploadedImage`. The client then
  inserts the ImgBB reference. The raw external URL is never stored or rendered.

So every path an author might take ends on the trusted host; there is no action
that leaves a broken inline image behind.

### 5. Server — `image-from-url` ingest (SSRF-hardened)
New authenticated, CSRF-protected, rate-limited endpoint. Steps:
- Accept `{ url }`; require `https:`; reject anything else.
- Resolve the hostname and **reject private / loopback / link-local / unique-local
  ranges and cloud metadata IPs** (block `127.0.0.0/8`, `10/8`, `172.16/12`,
  `192.168/16`, `169.254/16`, `::1`, `fc00::/7`, `169.254.169.254`, etc.) to
  prevent SSRF. Re-check after any redirect (or disable redirects).
- Fetch with a timeout and a hard byte cap (reuse the 5 MB limit); require a
  `Content-Type` of `image/png|jpeg|webp` and sniff magic bytes.
- Re-upload the bytes to ImgBB through the same code path the direct upload uses,
  and return the `UploadedImage`. Never echo the original URL back as the image.

This keeps the "server fetches an arbitrary URL" risk contained: it runs once,
server-side, behind auth, with a strict allowlist of output and a denylist of
destinations — candidates' browsers still only ever load `i.ibb.co`.

### 6. Validation note
Prompt already allows Markdown up to 20,000 chars — inline references fit within
that. The render-time host check (Layer 1) and the schema check (Layer 2) are the
security boundaries; Layer 2 is what guarantees a published question is clean,
since the URL lives inside free text that a type alone can't constrain.

## Left to the builder

- Exact alt-text capture UX (inline field vs. small dialog) — builder's call,
  must keep alt required and within 250 chars.
- Precise image CSS (radius, max-height, spacing) to match the existing sheet.

## Tests

- Parser: `![alt](https://i.ibb.co/x.png)` → `image` node with alt + raw href;
  a non-ibb or non-https URL → still an `image` node (raw href preserved, *not*
  literal); image inside a sentence and as a whole paragraph; `!` not followed by
  a link stays literal. (`packages/shared/test/contracts.test.mjs`.)
- `safeImageHref`: accepts `https://i.ibb.co/…`; rejects http, other hosts,
  `javascript:`, and malformed URLs.
- Layer 2 — `collectImageUrls` extracts every image URL; `questionContentSchema`
  rejects a draft whose prompt or option text contains a non-ibb image URL, and
  accepts one where all image URLs are ImgBB. (Add to contracts test.)
- Keep the existing "raw HTML inert / unsafe links unlinked" test green.
- Server — `image-from-url` rejects non-https, private/loopback/metadata hosts,
  oversized bodies, and non-image content-types; accepts a valid remote image and
  returns an ImgBB `UploadedImage`. (Add to `apps/api/test/image-upload.test.mjs`.)
- Web: `insertAtCursor` inserts the reference at the selection and leaves the
  caret after it. (Add to `apps/web/test/workflow.test.mjs` as a pure helper.)
