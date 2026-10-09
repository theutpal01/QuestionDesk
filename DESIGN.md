---
name: GDG Recruitment Workspace
description: A focused editorial workspace for authoring, reviewing, and previewing recruitment questions.
colors:
  canvas: "#fffdf8"
  canvas-soft: "#f7f4ed"
  surface: "#ffffff"
  surface-raised: "#ffffff"
  surface-candidate: "#eef4ff"
  ink: "#202124"
  ink-soft: "#454950"
  muted: "#626773"
  line: "#dedbd3"
  line-strong: "#c9c5bb"
  primary: "#1a73e8"
  primary-hover: "#1558b0"
  google-blue: "#4285f4"
  google-red: "#ea4335"
  google-yellow: "#fbbc04"
  google-green: "#34a853"
  success: "#188038"
  warning: "#f9ab00"
  error: "#d93025"
  dark-canvas: "#17191c"
  dark-canvas-soft: "#202328"
  dark-surface: "#22262b"
  dark-surface-raised: "#292e34"
  dark-surface-candidate: "#202e43"
  dark-ink: "#f1f3f4"
  dark-ink-soft: "#d5d9de"
  dark-muted: "#aab1ba"
  dark-line: "#3a4048"
  dark-line-strong: "#555d67"
  dark-primary: "#8ab4f8"
  dark-primary-hover: "#aecbfa"
typography:
  body:
    fontFamily: "Manrope, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Manrope, sans-serif"
    fontSize: "14px"
    fontWeight: 650
    lineHeight: 1.4
  title:
    fontFamily: "Bricolage Grotesque, Manrope, sans-serif"
    fontSize: "clamp(28px, 3vw, 38px)"
    fontWeight: 650
    lineHeight: 1.15
  display:
    fontFamily: "Bricolage Grotesque, Manrope, sans-serif"
    fontSize: "clamp(40px, 6vw, 70px)"
    fontWeight: 650
    lineHeight: 1.04
  code:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "13px"
    lineHeight: 1.55
rounded:
  sm: "10px"
  md: "16px"
  lg: "24px"
spacing:
  1: "4px"
  2: "8px"
  3: "12px"
  4: "16px"
  6: "24px"
  8: "32px"
  12: "48px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    rounded: "11px"
    padding: "0 14px"
    height: "45px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "46px"
---

# Design System: GDG Recruitment Workspace

## Overview

**Creative North Star: "The Connected Contribution Studio"**

The workspace treats each question as a change set: contributors edit its source, reviewers inspect private guidance, and the candidate pane shows the rendered proof. Its Google Developers and GDG identity comes through the four-color node mark and familiar blue interactions, while an editorial hierarchy keeps the work readable and focused.

Warm paper and open spacing give the light theme a welcoming campus feel. The dark theme uses distinct graphite layers and softened blue interaction colors. Dashboard measures and workflow states stay tied to application data; visual treatment does not invent product state.

**Key Characteristics:**
- Editorial, content-first workspace with clear wayfinding.
- Paired authoring and candidate evidence on wide screens.
- Small four-color identity marks with blue as the primary action color.
- Theme-aware surfaces with a persistent light/dark preference.

## Colors

The palette pairs warm neutral canvases with readable graphite text and a clear blue action color; Google signature hues appear in compact identity and progress details.

### Primary
- **Developer Blue** (`{colors.primary}`): Main actions, links, active navigation, and focus states. In dark mode use the lighter blue tokens for contrast.
- **Google Blue** (`{colors.google-blue}`): One of the four small identity/progress colors; it is not the default action color.

### Secondary
- **Google Red** (`{colors.google-red}`), **Google Yellow** (`{colors.google-yellow}`), and **Google Green** (`{colors.google-green}`): Pair with blue in the GDG mark, progress stripe, and sign-in network. Status meaning is conveyed by labels as well as color.

### Neutral
- **Warm Canvas** (`{colors.canvas}`) and **Soft Paper** (`{colors.canvas-soft}`): Main background and grouped secondary regions.
- **White Surface** (`{colors.surface}`) and **Raised Surface** (`{colors.surface-raised}`): Work panels, candidate sheet, and controls.
- **Candidate Blue Surround** (`{colors.surface-candidate}`): Distinguishes the candidate preview area from the editor.
- **Graphite Ink** (`{colors.ink}`), **Soft Graphite** (`{colors.ink-soft}`), and **Muted Gray** (`{colors.muted}`): Primary text, supporting text, and metadata.
- **Warm Divider** (`{colors.line}`) and **Strong Divider** (`{colors.line-strong}`): Panel boundaries and control strokes.

Dark mode uses graphite canvas/surfaces, light text, a blue candidate surround, and softened action blue. The exact dark tokens are `dark-canvas`, `dark-canvas-soft`, `dark-surface`, `dark-surface-raised`, `dark-surface-candidate`, `dark-ink`, `dark-ink-soft`, `dark-muted`, `dark-line`, `dark-line-strong`, `dark-primary`, and `dark-primary-hover` in the frontmatter.

### Named Rules
**The Four-Color Accent Rule.** Keep the four signature colors to marks and compact progress details; use blue for primary actions and explicit text for status meaning.

## Typography

**Display Font:** Bricolage Grotesque (Manrope, sans-serif fallback)  
**Body Font:** Manrope (sans-serif fallback)  
**Label/Mono Font:** Labels use Manrope; code uses `ui-monospace, SFMono-Regular, Menlo, monospace`.

**Character:** Bricolage Grotesque gives headings a distinctive, warm voice; Manrope keeps long-form questions, labels, and workflow scanning calm and legible. Hierarchy comes from size, weight, and line height.

### Hierarchy
- **Display** (650, `clamp(40px, 6vw, 70px)`, 1.04): Sign-in story headline.
- **Title** (650, `clamp(28px, 3vw, 38px)`, 1.15): Dashboard and authoring page headings.
- **Section heading** (700, 20–21px, about 1.25): Work area and dashboard section titles.
- **Body** (400, 16px, 1.55; question copy uses 1.7): Interface instructions and candidate-facing question text.
- **Label** (650, 14px, 1.4): Form labels and supporting controls; metadata may use smaller sizes where implemented.

### Named Rules
**The Readable Body Rule.** Keep general body copy at 16px and form labels at 14px; reserve smaller text for compact metadata and hints.

## Layout

The application shell uses a fixed 236px desktop navigation rail beside a flexible main area. Main content is capped at 1500px with responsive horizontal padding. The question workbench uses two columns (roughly equal, with minimum widths) and a 22px gap: editable source at left and a sticky candidate preview at right. On narrow screens, the workbench becomes a single view controlled by Edit question and Candidate view tabs, preserving the same draft.

Dashboard content uses grouped metric and workflow sections, with recent questions shown as a list. Spacing follows a 4px base and commonly uses 8, 12, 16, 24, 32, and 48px. At 900px the sign-in layout stacks; at 680px workspace navigation and authoring adapt to the compact layout.

## Elevation & Depth

Depth is a hybrid of tonal layering, thin borders, and restrained shadows. Work surfaces remain distinct through background and border contrast; soft ambient shadows support metric panels, the candidate sheet, and the sign-in card. Hover may lift an interactive row or metric slightly. Dark mode deepens shadows while retaining the same surface hierarchy.

### Shadow Vocabulary
- **Soft** (`0 8px 26px rgb(45 43 36 / 6%)` light): Ambient separation for panels and low-elevation surfaces.
- **Lift** (`0 14px 35px rgb(45 43 36 / 11%)` light): Hover emphasis and the sign-in card. Dark values are separately tuned in CSS.

### Named Rules
**The Boundary-First Rule.** Use surface tone and a quiet border to define work areas; reserve stronger lift for meaningful emphasis or interaction.

## Shapes

The shape language uses gently rounded rectangles. Shared radii are 10px for controls, 16px for grouped surfaces, and 24px for major work areas; the candidate sheet uses 17px and the sign-in card 22px. Chips and theme controls use pill shapes. Inputs have a clear stroke and a three-pixel focus halo; private review content is grouped in a softly tinted, labeled region.

## Components

### Buttons
Buttons are compact and direct, with the blue action carrying the strongest emphasis.
- **Shape:** Rounded control corners (11px primary).
- **Primary:** Developer Blue fill, white label, 14px horizontal padding, 45px minimum height.
- **Hover / Focus:** Hover deepens blue and may lift by 1px; keyboard focus has a visible three-pixel ring.
- **Secondary:** White/surface fill, strong border, graphite text; use for save and secondary actions.

### Cards / Containers
Panels clarify functional boundaries and remain content-first.
- **Corner Style:** 16px for dashboard and grouped sections; 24px for authoring and preview work areas.
- **Background:** Surface for editor and candidate sheet; pale candidate blue for the preview surround; canvas-soft for grouped details.
- **Shadow Strategy:** Soft shadow with a thin border; use stronger lift sparingly.
- **Internal Padding:** Commonly 20–32px for work areas, responsive in authoring.

### Inputs / Fields
Fields use a clean surface, visible border, and consistent label above the control.
- **Style:** Surface background, strong divider stroke, 10px radius, 46px minimum height, 15px entered text.
- **Focus:** Blue border and three-pixel translucent blue halo.
- **Error / Disabled:** Errors use explicit text and red status treatment; disabled actions reduce opacity and suppress hover lift.

### Navigation
The desktop sidebar uses quiet labels and icons; the current destination gets a pale blue fill and a narrow blue edge. The top bar carries GDG on Campus context, page title, save state where relevant, and the theme toggle. Navigation rows respond with a subtle background shift and small horizontal movement.

### Candidate Preview
The preview is the candidate-safe rendered counterpart to the editor. It sits on a pale blue surround and contains a white question sheet with a compact four-color top stripe. Candidate-facing copy remains 16px with generous line height. Never include answer keys, explanations, reviewer notes, reference solutions, or hidden tests in this view; code is displayed and not executed.

### Theme Toggle
A pill-shaped surface control shows the destination theme with a moon/sun icon and label. The preference is stored as `gdg-theme` and applied from the document head before the app mounts.

## Do's and Don'ts

### Do:
- **Do** use the Google Developers/GDG identity through the implemented four-color mark and clear GDG wording; do not imply an unprovided official logo asset.
- **Do** keep editor and candidate preview paired on desktop and preserve the draft when switching mobile views.
- **Do** give private review material its own labeled and tinted region, separate from candidate content.
- **Do** retain distinct light and dark surface, text, border, and blue-action tokens.
- **Do** use real application values for metrics, statuses, and progress.

### Don't:
- **Don't** turn the four signature colors into a page-wide gradient or use color alone to communicate status.
- **Don't** leak answer keys, explanations, reviewer notes, reference solutions, or hidden tests into candidate preview.
- **Don't** execute code shown in a question.
- **Don't** introduce fake metrics or static workflow state.
