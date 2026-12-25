# Control panel and shared UI on shadcn: design

Approved in conversation on 2026-12-25.

## Intent

Make the control panel (`/admin`) quicker to scan and act in, and make every
page feel like one product, using shadcn/ui parts.

## Goals

- **Quick jump (Ctrl+K / ⌘K):** pages, control panel sections, people, domains.
- **Overview:** attention cards that open the right place, the approval
  pipeline, a chart by domain, each round's status and dates, recent activity.
- **Tables:** one search and filter bar, sortable columns, page controls and a
  "⋯" menu for row actions, used by every section.
- **People:** a side panel per person; filters combine and show a count.
- **Bulk access changes:** select several accounts or people, confirm once,
  and report which ones failed.
- **History:** grouped by day, filtered by person or action, details on click.
  Latest 200 events, as today.
- **Dates:** calendar picker that keeps each round's own time zone.
- **Rounds:** collapsible cards with status and dates visible when closed.
- **Integrations:** a status card each, with setup, jobs and mappings in tabs.
- **Dropdowns:** shadcn select, searchable for long lists; native on phones.
- **Other pages:** replace remaining hand-made controls; matching menus,
  tooltips, loading and empty states.
- Split `AdminPage.tsx` into one file per section.

## Non-goals and limits

- No API, permission or data-saving changes.
- No trend charts: the panel's data has no daily totals. No invented numbers.
- Colours, dark mode, the flat look and the Write and Review layouts stay.
- Existing uncommitted work on the branch is built on, never discarded.
- The rules in `DESIGN.md` apply (tokens, sizes, words, `zod` only in Write).

## Approaches

1. **Restyle in place:** least risk, but leaves the 4,100-line file and the
   uneven tables. Rejected.
2. **Rebuild on shared parts, section by section (chosen):** each stage works
   and can be looked at before the next.
3. **Rewrite everything at once:** hard to review on top of uncommitted work.
   Rejected.

## Stages

1. Shared parts and Overview.
2. The other control panel sections.
3. The remaining pages.

The user looks at each stage before the next one starts.

## Checks

Type-check, build, existing web tests, and a look in light and dark at 320,
390, 768, 1024, 1280 and 1920px.
