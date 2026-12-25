# QuestionDesk workflow redesign

## Why
More good questions written and reviewed with less effort. Not a rebrand.

## Approaches considered
- Polish pass: quick, but keeps the long scrolling and the overriding style layers.
- **Workflow redesign (chosen):** reorganise screens around each person's next action, on one clean stylesheet.
- New visual identity: bolder, but drops the Google look that `DESIGN.md` asks for.

## Design
- **Look:** the candidate question sheet is the one distinctive object; the four-colour stripe appears only there. Flat neutral surfaces, blue for actions, Roboto, matching light and dark themes. No glass, washes or all-caps labels.
- **Shell:** one sidebar shared by every page. The desktop top bar goes away; phones keep a compact one.
- **Review:** queue, question sheet and answer key side by side, with an always-visible decision bar. The next question opens after a decision. Unsent feedback is kept per question. `J`/`K` move through the queue; decisions have no shortcut. Later revisions say which parts changed.
- **Write:** Placement, Question, Answers, Reviewer notes. A labelled "Correct" control. Images and code open on request. A fixed action bar lists what is still missing, and each item jumps to its field. Phones open on the form. "Write another like this" keeps the placement. Requested changes show at the top.
- **Workspace:** what needs you first, then progress with plain deadlines, then recent questions.
- **Bank, admin, membership, sign-in:** shared components, readable statuses, shorter copy.

## Constraints
- No API, permission or approval-rule changes. No new dependencies.
- The candidate preview never contains answer keys, explanations, rubrics or solutions.
- Drafts still save only once the required fields are valid (an API rule); the interface says so.
- Keyboard access, visible focus, reduced motion, and no sideways page scroll at 390px.

## Plan
1. `lib/` helpers for status, queue order, revision changes, placement links and policy dates, test-first in `apps/web/test/workflow.test.mjs`, added to `npm test`.
2. Extract `CandidatePreview`, `StatusChip` and `SignIn`; authoring moves onto `PortalLayout`.
3. Review, then Write, then Workspace, Bank, Membership and Admin.
4. Replace `styles.css`; check every class used in the source has a rule and none are orphaned.
5. Typecheck, build, `npm test`, browser checks of the flows, screenshots in both themes and at 390px. Update `DESIGN.md`.

## Review focus
- The queue refreshes or the person changes selection while a decision is saving.
- The decided question stays in the queue (lead approval by someone who is also an admin).
- Placement links naming a disabled round or an unknown domain.
- Changing only the correct answer must trigger autosave.
- Submit with missing fields while the error list is off-screen.
