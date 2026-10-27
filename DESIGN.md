---
name: DevPanel
description: Run, watch and debug every local Node service of a project from one panel.
colors:
  ink-ground: "#16191f"
  ink-surface: "#1b1f27"
  ink-raised: "#1f242d"
  ink-sunken: "#111419"
  ink-selected: "#272d39"
  seam: "#2c323e"
  paper: "#ede9e1"
  paper-muted: "#a7a59f"
  paper-faint: "#8c8a84"
  focus-cobalt: "#7b98f5"
  state-running: "#2fb173"
  state-debugging: "#f2c230"
  state-crashed: "#f0644a"
  state-idle: "#5a6170"
  project-cobalt: "#2f55d4"
  project-ochre: "#c7853a"
  project-lilac: "#8e7cc3"
  project-paper: "#ede9e1"
  scrim: "rgb(0 0 0 / 0.55)"
  paper-ground: "#f2f0ea"
  paper-surface: "#e9e6de"
  paper-raised: "#fbfaf7"
  paper-sunken: "#eae7df"
  paper-hover: "#e4e1d8"
  paper-selected: "#dcd8cd"
  paper-seam: "#cdc8bc"
  paper-input-border: "#c4beb1"
  ink: "#1b1e24"
  ink-hover: "#2c3039"
  ink-muted: "#565961"
  ink-faint: "#63666d"
  paper-focus: "#2f55d4"
  paper-link: "#2442b0"
  paper-scroll: "#c9c4b8"
  paper-scroll-hover: "#aea89a"
  paper-running: "#17784b"
  paper-debugging: "#8a6300"
  paper-crashed: "#c03a22"
  paper-idle: "#7d8088"
  paper-project-ochre: "#b8762e"
  paper-project-lilac: "#7a68b3"
typography:
  headline:
    fontFamily: "system-ui, Segoe UI, Ubuntu, Noto Sans, sans-serif"
    fontSize: "1.4rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.015em"
  title:
    fontFamily: "system-ui, Segoe UI, Ubuntu, Noto Sans, sans-serif"
    fontSize: "1.3rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  dialog-title:
    fontFamily: "system-ui, Segoe UI, Ubuntu, Noto Sans, sans-serif"
    fontSize: "1.15rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  body:
    fontFamily: "system-ui, Segoe UI, Ubuntu, Noto Sans, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "system-ui, Segoe UI, Ubuntu, Noto Sans, sans-serif"
    fontSize: "0.85rem"
    fontWeight: 600
    lineHeight: 1.3
  data:
    fontFamily: "JetBrains Mono, Fira Code, DejaVu Sans Mono, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.6
    fontFeature: "tnum"
rounded:
  control: "2px"
spacing:
  hairline: "4px"
  tight: "8px"
  group: "12px"
  edge: "1.25rem"
components:
  button-primary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink-ground}"
    rounded: "{rounded.control}"
    height: "2rem"
    padding: "0 0.75rem"
  button-secondary:
    backgroundColor: "{colors.ink-raised}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "2rem"
    padding: "0 0.75rem"
  button-danger:
    textColor: "{colors.state-crashed}"
    rounded: "{rounded.control}"
    height: "2rem"
  segment-selected:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink-ground}"
  input:
    backgroundColor: "{colors.ink-raised}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "2rem"
  list-row-selected:
    backgroundColor: "{colors.ink-selected}"
    height: "2.75rem"
---

# Design System: DevPanel

## Overview

**Creative North Star: "Concreto"** *(name inferred from the roll-assigned direction; not yet confirmed by the owner)*

Brazilian concrete art and the identity programs of the 1960s and 70s treated form as information: flat colour fields, a strict module, geometry that means something. DevPanel borrows that discipline for a working tool. Every service is a module, every state is a geometric mark, and a whole project reads as one composition before any detail is opened. The world lends only type, palette, density and one signature move, the project map; layout, navigation and controls stay the ones a developer already knows.

The surface is dense and quiet. Colour is spent on two jobs only: telling client projects apart (flat blocks in the rail) and telling states apart (the marks). Everything else is ink and paper. The desktop app carries this world in full; the VS Code extension keeps the same marks, structure and rules, painted in the editor's own theme through `--vscode-*` variables.

**Key Characteristics:**
- Blue-ink graphite ground with paper text; dark because the panel lives beside a dark editor all day.
- Geometric state marks shared by map, list and detail.
- Flat colour fields reserved for project identity.
- 1px seams instead of shadows inside the work area; 2px corners everywhere.
- Monospaced, tabular figures only for data: ports, CPU, RAM, timestamps, paths, commands.

## Colors

Ink and paper carry the surface; four saturated hues are reserved for state and project identity.

### Primary
- **Paper** (paper): the text colour and the primary action. A filled paper button on ink is the strongest control on screen, and only the next sensible action gets it.

### Secondary
- **Project hues** (project-cobalt, project-ochre, project-lilac, project-paper): one flat block per client project in the rail and beside the project title, assigned by rail position. Never used for state.

### Tertiary
- **State colours** (state-running, state-debugging, state-crashed, state-idle): green filled square while running, yellow half square while debugging, vermilion struck square when a run ended on its own with an error, hollow square when stopped. Error text uses the crashed colour pulled toward the text colour (28% on dark themes, 48% on the editor's light themes) so it keeps AA contrast on the selected row and on the error-line tint.

### Neutral
- **Ink ground** (ink-ground): the page.
- **Ink surface / raised / sunken** (ink-surface, ink-raised, ink-sunken): the rail, popovers and dialogs, and the log/terminal well, one tonal step each.
- **Selected ink** (ink-selected): the selected row, project and job, and the focused menu item.
- **Scrim** (scrim): the backdrop behind dialogs.
- **Seam** (seam): every divider and control border, always 1px.
- **Muted / faint paper** (paper-muted, paper-faint): secondary text and timestamps; both stay above 4.5:1 on the ground.
- **Focus cobalt** (focus-cobalt): the 2px focus ring, and nothing else.

### Paper appearance (desktop light theme)
The desktop app offers system, light and dark themes. The light theme is the same world inverted: paper ground (paper-ground) with ink text (ink), the primary action filled in ink, state colours deepened (paper-running, paper-debugging, paper-crashed) to keep AA on paper, and the paper project field turned to ink so it stays visible. Tokens switch through `data-theme="light"` on the root; "system" follows the OS preference live.

### Named Rules
**The Two Jobs Rule.** Saturated colour only identifies a project or a state. A hue that does neither is decoration and gets removed.

**The Shape-First Rule.** Every state reads from its mark's shape as well as its colour (filled, half, struck, hollow), so it survives colour blindness and the editor's own palette.

## Typography

**Body Font:** the system UI sans (system-ui, with Segoe UI, Ubuntu, Noto Sans)
**Data Font:** JetBrains Mono (with Fira Code, DejaVu Sans Mono)

**Character:** a workhorse grotesk for everything a person reads, a monospace only for what a machine produced or a person must copy exactly.

### Hierarchy
- **Headline** (700, 1.4rem, -0.015em): the project name in the header.
- **Title** (700, 1.3rem, -0.01em): the selected service's name.
- **Dialog title** (700, 1.15rem, -0.01em): dialog headings, one step under Title.
- **Body** (400, 1rem = 13px, 1.45): labels, summaries, menus, buttons (600) and section titles (700).
- **Label** (600, 0.85rem): column heads, map label, filter counts, status badges.
- **Data** (400 mono, 0.875rem, tabular figures): ports, CPU, RAM, paths, commands, log lines and timestamps.

### Named Rules
**The Machine Voice Rule.** Monospace marks data, never decoration: if the text was not produced by a process or meant to be copied verbatim, it is set in the sans.

## Layout

The app is a fixed-height shell with internal scroll regions. Desktop: a 15rem project rail beside the main column. The main column stacks the header (title, state summary, search, state filter, project menu), the project map, and the work area: a dense service list (minimum 24rem, 40%) beside the selected service's detail. The extension drops the rail.

Below a 60rem main column the work area becomes one column that navigates list → detail with a back control; below a 32rem list pane the CPU and RAM columns drop. Focus mode hides rail, header, map and list so one service's output fills the window.

Spacing runs on 4 / 8 / 12px steps inside components and a 1.25rem edge inset shared by header, map, list, detail and dialogs. Rows are 2.75rem (comfortable) or 2rem (compact); compact keeps the crash reason inline.

## Elevation & Depth

Flat by default. Inside the work area depth is tonal: rail and dialogs one step up, the log and terminal well one step down, separated by 1px seams. Only floating layers that cover content (menus, dialogs, notices) carry a shadow.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 12px 32px rgb(0 0 0 / 0.45)`): menus, dialogs and notices.

### Named Rules
**The Seam Rule.** Panels are divided by a 1px seam, never by a shadow. A shadow means the layer floats over content.

## Shapes

Square geometry with a 2px corner on every control, panel and dialog. State marks and project blocks have no radius at all. No pills, no circles: the square is the module.

## Components

### Buttons
- **Shape:** squared (2px), 2rem tall; small variant 1.6rem.
- **Primary:** filled paper on ink, reserved for the next sensible action (Iniciar when stopped, Parar when running) and for confirming dialogs.
- **Secondary:** raised ink with a seam border.
- **Danger:** outline in the crashed colour; used only for destructive confirmations and set apart in menus by a divider.
- **Hover / Focus:** one tonal step on hover (120ms ease-out on colour only); a 2px focus-cobalt ring on keyboard focus.
- **User-coloured actions:** custom actions may take one of six chromatic fills (blue, green, yellow, orange, red, purple) with ink text.

### Chips
- **Style:** the state filter is a segmented radio group with a seam frame; the selected segment inverts to paper on ink and shows its count in data type.

### Inputs / Fields
- **Style:** raised ink, seam border, 2px corner, 2rem tall; search fields carry a stroke icon and the `/` hint.
- **Focus:** 2px focus-cobalt ring on the whole field.
- **Error:** border in the crashed colour.

### Navigation
- **Rail:** each project is a row of colour block, name, short path and an active/total count; hover is one tonal step, the current project is selected ink.
- **Tabs:** text tabs with a 2px paper underline on the selected one and arrow-key navigation; the GitHub Actions tab appends the last run's verdict in its state colour.

### Project map (signature component)
One square per visible service in list order, coloured by its state mark and grouped in fives; the selected service is outlined in paper. It answers "what is up in this project?" before any list is read, and clicking a square selects that service.

### Service list row
Mark, name with a subline (folder, or the crash reason in error colour), port, CPU, RAM and a start/stop button. The row of a crashed service promotes its button to the primary treatment.

## Do's and Don'ts

### Do:
- **Do** show state with the four marks (filled, half, struck, hollow) everywhere a service appears.
- **Do** give the primary paper treatment to exactly one action per context: the next sensible one.
- **Do** keep data (ports, figures, paths, commands, logs) in the mono face with tabular figures.
- **Do** divide panels with 1px seams and keep shadows for floating layers.
- **Do** let the extension inherit the editor theme through the `--dp-*` tokens instead of hard-coding colours.

### Don't:
- **Don't** use project hues for state, or state colours for anything but state.
- **Don't** add coloured side stripes above 1px to rows, cards or notices.
- **Don't** use Unicode glyphs or emoji as icons; icons are 16px stroke SVGs (1.5px).
- **Don't** set labels in uppercase with tracking; labels are sentence case.
- **Don't** round marks or project blocks; the square is the module.
