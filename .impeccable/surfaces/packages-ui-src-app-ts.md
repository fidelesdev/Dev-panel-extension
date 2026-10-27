---
version: 1
slug: "packages-ui-src-app-ts"
primary_target: "packages/ui/src/app.ts"
related_targets: ["packages/ui/src/styles.css","apps/desktop/web/theme.css"]
---

# DevPanel — painel de serviços

Scope: the whole panel UI in `packages/ui` (project rail, header, service list, project map, service detail with logs/terminal/GitHub Actions, dialogs). Mode: Operate.

Audience/job: a developer running and watching many local Node services across client projects; glances between coding sessions, inspects closely when something fails. Constraints: shared by the desktop app (own identity) and the VS Code extension (inherits the editor theme through `--vscode-*`); plain TypeScript + DOM; protocol changes additive only.

Unresolved: the user did not answer the direction round (asleep, asked to proceed unattended); Concreto was built as the assigned direction and must stay swappable through tokens. Interface language assumed PT-BR. Light theme for the desktop app not decided.

## Direction contract

THESIS: Every service is a geometric module and the whole project reads as one concrete composition; refuses the category's grid of tall identical cards with a dot and seven same-weight buttons.

OWN-WORLD: Desktop: blue-ink graphite ground (#16191f), paper text (#ede9e1), project identity as flat colour fields (cobalt, ochre, lilac, paper) only on the rail and project badge; state as geometric marks — filled green square running, yellow half-square debugging, vermilion struck square crashed, hollow square stopped. 2px radius, 1px seams, system grotesk, monospaced figures. Extension: same marks and structure in the editor's own colours.

STORY: The developer sees which client projects have something running, what in this project is up or down, why the broken one fell, and fixes it in one click without leaving the screen.

FIRST VIEWPORT: Left rail with projects (colour block, name, active/total). Header: project name, state summary, search (/), state filter (Todos, Ativos, Com erro, Parados, Ocultos). Below: the project map strip, one square per service. Work area: dense service list (mark, name + subline, port, CPU, RAM, start/stop) beside the selected service detail (name, state badge, primary action first, logs with timestamps and the error line marked).

FORM: candidate 4 of 7 (Concreto, Brazilian concrete art and identity programs); seed:609724cd1668720f

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
