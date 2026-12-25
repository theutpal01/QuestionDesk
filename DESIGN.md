---
name: QuestionDesk
description: A quiet workspace built around one object, the question sheet a candidate will see.
colors:
  canvas: '#f6f7f9'
  surface: '#ffffff'
  sunken: '#eef0f3'
  desk: '#e4ecfa'
  ink: '#1f2328'
  muted: '#59616b'
  line: '#dde1e6'
  line-strong: '#8a929c'
  primary: '#1a73e8'
  primary-strong: '#1558b0'
  dark-canvas: '#15181d'
  dark-surface: '#1d2127'
  dark-sunken: '#272c34'
  dark-desk: '#1b2638'
  dark-ink: '#eceff3'
  dark-muted: '#a9b1bc'
  dark-primary: '#8ab4f8'
typography:
  title:
    {
      fontFamily: 'Roboto, Arial, sans-serif',
      fontSize: '28px',
      fontWeight: 700,
    }
  section:
    {
      fontFamily: 'Roboto, Arial, sans-serif',
      fontSize: '18px',
      fontWeight: 600,
    }
  body:
    {
      fontFamily: 'Roboto, Arial, sans-serif',
      fontSize: '16px',
      lineHeight: 1.5,
    }
  label:
    {
      fontFamily: 'Roboto, Arial, sans-serif',
      fontSize: '14px',
      fontWeight: 500,
    }
  code:
    {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: '14px',
    }
rounded:
  control: '8px'
  sheet: '14px'
  desk: '18px'
---

# QuestionDesk design system

All tokens and rules live in `apps/web/src/styles.css`. It is one layer: change a rule where it is defined instead of overriding it later in the file.

## The question sheet

The candidate's question is the only raised object, and the only place the four-colour stripe appears. It lies on a pale blue "desk" in Write, Review, the question bank and sign-in. Everything around it is flat: canvas, thin rules and white controls.

The sheet never shows answer keys, explanations, rubrics or reference solutions, and code is displayed but never run. In Review the choices are lettered so they match the answer key.

## Screens

- **Write:** Placement, Question, Answers and Reviewer notes on the left, the live sheet on the right. Images and code open on request.
- **Review:** queue, sheet and answer key side by side. The next question opens after a decision.
- **Workspace:** counts of what needs the person, then the questions themselves, targets and recent questions.
- **Question bank:** a list to pick from beside the question. Each row's "⋯" menu offers only what the server allows that person to do.
- **Action bar:** Write and Review keep their main actions in a bar at the bottom of the window.

- **Admin console:** sections sit in a side menu, and the open one is in the address (`/admin?tab=rounds`). Each section is one file in `pages/admin`, and loads and saves its own data with `useSectionData` and `run` from `admin-tools.tsx`. A change to several records is confirmed once, and any that fail are listed by name.

- **Sidebar:** "Write a question" is the one bordered action, above the places to go. A count appears only when something is waiting: questions to review, or questions sent back. Pages that already load those numbers share them through `lib/work-counts.ts`. Collapsed, it shows icons with labels on hover or focus; laptops up to 1180px wide start that way until the person chooses. Ctrl+B or ⌘B toggles it.

- **Quick jump:** Ctrl+K or ⌘K, or Search in the sidebar, finds a page by name. Admins can also find console sections, people and domains. Console sections are listed once, in `lib/admin-sections.ts`. It does nothing while a dialog is open.

Moving between pages does not reload the app: use ordinary `<a href>` links, and `navigate()` from `lib/navigation.ts` in code.

Edits the API has not accepted yet are kept in the browser (`lib/unsent-draft.ts`) for 30 days and cleared on sign-out. Say "Kept on this device" for these, never "Saved".

## Screen sizes

Check every change at 320, 390, 768, 1024, 1280 and 1920px wide.

- **Below 1180px:** the review queue opens from a button, and admin sections become tabs.
- **Below 920px (tablets and phones):** the sidebar becomes a slide-out menu, columns stack, Write switches between Edit and Candidate view, admin sections become a dropdown, and table rows stack. Give every `<td>` a `data-label` matching its column heading. Controls are at least 44px tall and field text is 16px, so phones do not zoom in.
- **Below 720px:** tighter margins and full-width action buttons.
- **Under 480px tall:** the bars stop being fixed.

## Download size

`zod` loads only with Write. Shared code (`PortalLayout`, `lib/unsent-list.ts`) must not import it, directly or through `@gdg/shared` values. Use `icon-96.png` in the interface, not the full-size `icon.png`.

## Shared components

Use these from `apps/web/src/components` instead of writing the markup again.

They are built on [shadcn/ui](https://ui.shadcn.com) and Tailwind. The base parts live in `components/ui`; use the shared component below where one exists, and the base part otherwise. To add a part, run `npx shadcn@latest add <name>` in `apps/web`, then remove its `shadow-*` and `dark:` classes: colours come from the tokens, which already handle dark mode.

`theme.css` maps the shadcn names (`bg-card`, `text-muted-foreground`) to the tokens in `styles.css`. Change a colour in the tokens, never in a component. Page layout stays in `styles.css` inside `@layer components`, so a Tailwind class on an element always wins.

- **`Button`:** `variant` is `primary`, `secondary` or `danger`. Pass `busy` to every button an action blocks: the pressed one shows a spinner at the same size, the rest are disabled. Do not swap its label for "Saving…".
- **`confirmAction()`:** asks before anything hard to undo. The title is the question, the button names the action, and `danger` starts on the safe choice. Never use `window.confirm`.
- **`FormField` and `CheckField`:** a label with its control. Use `Switch` only for a setting that is on or off, and `CheckField` for a choice within a form.
- **`FormSheet`:** adding or editing one record in the admin console. It opens beside the list and asks before discarding changes.
- **`SectionHeader` and `AttentionCard`:** an admin section's title with its main action, and a count that may need someone to act. At zero the card says so and is not a link.
- **`DataTable`:** a list with sorting, pages, an optional search box and a "⋯" menu for row actions (`RowMenu`). Use it instead of `Table` when people look for a row or act on one. `bulk` adds checkboxes: only rows that still match the search and filters are changed.
- **`Choice`:** picks one of a list. It is a menu on larger screens, gains a search box from 12 options, and is the device's own picker on phones. Use it instead of `NativeSelect`. In Write, call `markDraftEdited()` in its `onChange`: menus do not send the change event the editor listens for.
- **`IconButton` and `Hint`:** an icon-only button that shows its name on hover, and a short explanation for any other control. Use them instead of `title`.
- **`PickItem`, `LinkList` and `LinkItem`:** a row to choose from a list, and a framed list of links.
- **`DateTimeField`:** a calendar with a time beside it (none with `dateOnly`), or the device's own picker on phones. Convert with `lib/zoned-time.ts` and name the time zone in the label.
- **`Table`:** give each cell a `data-label`. Below 921px each row becomes a labelled block.
- **`ListSkeleton`:** for a first load. Never show an empty table or "Nothing here" before data arrives.
- **`EmptyState`:** says why it is empty and offers the next step.
- **`FieldError`:** sits under its field, and only appears after someone tries to save or submit.

## Colour and status

Blue means an action or the current selection. Statuses are always words from `lib/status.ts` in a `StatusChip`; colour only supports them: blue for waiting, amber for changes requested, green for approved, red for rejected. Light and dark have separate token values.

## Type

Roboto throughout, sentence case, nothing under 13px. Hierarchy comes from size, weight and space.

## Words

Use the words people use: "Waiting for lead", not `PENDING_LEAD`. A button says what it does. An error says what to do next. Empty screens offer an action.

## Don't

- Use the four brand colours outside the GDG mark, the sheet stripe and the saved-state dot.
- Add glass, gradients, all-caps labels or shadows to other surfaces.
- Show invented metrics or statuses.
- Put toasts at the bottom, where they cover the action bar.
