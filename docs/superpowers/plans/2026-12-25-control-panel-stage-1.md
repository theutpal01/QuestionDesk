# Control panel stage 1: shared parts and Overview

**Goal:** quick jump, a shared data table with row menus, and a new Overview.

**Spec:** `docs/superpowers/specs/2026-12-25-control-panel-shadcn-design.md`

## Constraints

- No API changes. `DESIGN.md` rules apply; `zod` never reaches shared code.
- Keep existing uncommitted work. Do not commit unless asked.

## Tasks

1. **`lib/admin-overview.ts`** (tested in `test/workflow.test.mjs`):
   `roundState(round, now)`, `domainTotals(rows)`, `needsAttention`.
2. **`lib/table-view.ts`** (tested): `tableView({rows, query, text, sort, page,
pageSize})` filters, sorts without changing the input, and clamps the page.
3. **shadcn parts:** `command`, `dialog`, `dropdown-menu`, without overwriting
   customised files; remove `shadow-*` and `dark:` classes.
4. **`components/DataTable.tsx`:** search, sortable headings with `aria-sort`,
   pages, empty states, `RowMenu`.
5. **`components/QuickJump.tsx`:** Ctrl+K / ⌘K, loaded on demand. Admins also
   get sections, people and domains. `/admin?tab=people&person=<id>` opens a person.
6. **`pages/admin/OverviewSection.tsx`:** moved out of `AdminPage.tsx`.
7. **Look:** light and dark at 320 to 1920px; keyboard use; `DESIGN.md` updated.

## Review focus

- No questions, no rounds or no routing problems: say so, never a blank chart.
- Round setup fails to load: the rest of the Overview still shows.
- A round closed, switched off, not open yet, or without dates.
- Ctrl+K while a dialog is open does nothing.
- A `person` id that no longer exists opens nothing.
