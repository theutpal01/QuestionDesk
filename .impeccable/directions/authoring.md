# GDG recruitment workspace direction

> Superseded visually by the 2026-12-25 workflow redesign. See `DESIGN.md` and `docs/superpowers/specs/2026-12-25-workflow-redesign-design.md`. The product constraints below still apply.

**Mode:** Operate · **Build path:** code-first · **World:** connected contribution studio · **Composition:** Dual-proof workbench (owner-selected)

## Product and cultural scene

Members, domain leads, and administrators work together to author, review, and publish recruitment questions. The product's distinctive mechanism is the live, candidate-safe rendering paired with the source editor. The scene is a focused campus developer group contributing to one shared question bank. A question revision moves through a real, permissioned review journey before publication.

## Grounded direction set

The direction roll assigned candidate five. The seven grounded systems were ordered by resonance:

1. **GDG event sticker sheets:** four-color marks make belonging legible and give the community energy; keep the treatment small so utility remains primary.
2. **A campus whiteboard:** connected ideas and visible progress suit collaborative drafting; avoid chalkboard styling and clutter.
3. **A developer-conference field guide:** editorial hierarchy and short wayfinding labels make a multi-stage workflow easy to scan.
4. **An open-source contributor graph:** relationships and status transitions can show who contributed and where a revision sits.
5. **A code-review change set:** separate source from rendered evidence, label private review details, and make revision state explicit. This is the selected direction.
6. **A Codelab worksheet:** a clear sequence and code-friendly typography help contributors complete a structured authoring task.
7. **A campus hardware lab notebook:** warm paper, precise notes, and small diagrams offer a tactile counterpoint to code.

The roll service returned no external challengers or quality-bar cards. The local implementation follows the assigned grounded direction, constrained by the user's explicit preferences for a focused editorial workspace, larger type, a GDG/Google Developers feel, dual-proof composition, and a full light/dark theme. No external challenger verdict is claimed.

## Selected visual system

The code-review change set is the working visual metaphor: authoring is the editable source, the candidate pane is rendered evidence, and private details are a reviewer-only annotation area. The world extends into question lists, review queues, and administration as a clear change trail: who contributed, what state a revision is in, and which action is next. The four Google colors form small marks and progression details; they never become a page-wide gradient or a substitute for status text.

The first authoring viewport keeps the editor and candidate view side by side. On mobile, Edit and Candidate view switches preserve all draft state. Dashboard, bank, review, and admin routes share the same editorial typography, spacious canvas, status language, and connected four-color brand mark without repeating the same card grid.

## Tokens and visual rules

See `DESIGN.md` and `.impeccable/design.json` for exact values. The light theme uses warm off-white canvas, white work surfaces, graphite typography, and blue interaction states. Dark mode is separately calibrated with graphite layers, readable gray typography, and softened Google accents. Roboto/system sans is used for product familiarity; body text is 16px and supporting controls are at least 14px. Code uses a system monospace stack. Borders and shadows distinguish related work areas only; avoid nested cards.

## Motion and interaction

Page content enters with a small opacity and vertical translation. Hover states lift only interactive rows and primary metric surfaces by a few pixels. Status and contribution progress respond to real state. The sign-in node graph is the only background motion. Motion respects reduced-motion preferences; none of it delays form submission or navigation. Keyboard focus is always visible.

## Constraints and product truth

The existing API calls, role scopes, candidate-safe question type, immutable revisions, review and publication stages, and data-dependent empty/loading/error states remain authoritative. No fake metrics or static workflow demos are introduced. Candidate previews do not include answer keys, explanations, reviewer notes, reference solutions, or hidden tests; code is displayed, never executed. Public question images keep using the existing ImgBB flow. AWS is not used.
