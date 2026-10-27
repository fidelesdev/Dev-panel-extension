# Product

<!-- impeccable:product-schema 1 -->

> Facts marked *(inferred)* were not confirmed in an interview: the user asked to proceed without answering. They come from the repository, the README and observed usage, and should be corrected when they turn out wrong.

## Platform

web

The same UI package (`packages/ui`) renders in two hosts:

- **VS Code / Cursor extension** — a webview panel that inherits the editor theme (`--vscode-*` variables).
- **Desktop app** — Tauri v2 window (WebKitGTK on Linux) with a Node sidecar, a project sidebar and a tray icon. It supplies its own theme.

The redesign must look native to the editor inside the extension and carry its own identity in the desktop app (confirmed).

## Users

- **Primary** *(inferred)*: a full-stack developer who works on several client projects at once (Nest APIs, Next frontends, workers), each with many Node services. Projects in real use hold from 3 to ~40 services, with a handful running at the same time.
- **Secondary** *(inferred)*: developers who install the extension from the VS Code Marketplace / Open VSX (it is published there).
- **Agents**: AI coding agents (Cursor, Claude Code, Claude Desktop) that operate the panel through the `fdls-devpanel` MCP server while the developer watches the panel react live.

## Product Purpose

Run, watch and debug every local Node service of a project from one place, without juggling terminals. Success: the developer can tell at a glance what is up, what crashed and why, and act on it in one click — and switch to another client's project without losing that picture.

## Positioning

Zero-config discovery (no `services.json`: any folder with a `package.json` script is a service), debug that understands Nest and Next out of the box, one panel shared by the editor, a standalone desktop app and AI agents over MCP.

## Operating Context

- Runs beside the editor all day; glanced at between coding sessions, inspected closely when something fails.
- Typical loop *(inferred)*: start the services a task needs → watch logs until ready → code → read stderr when something breaks → restart or debug → stop at the end of the day.
- Switching between client projects (multi-project sidebar in the desktop app).
- Embedded terminal per service for migrations and one-off commands.
- `.env` editing, GitHub Actions status of the current branch, CPU/RAM per running service.

## Capabilities and Constraints

- Service actions: start, debug, restart, stop, clear logs, edit env, custom actions (user-defined commands with a color), rename, hide/show, add/remove manual folders, reorder/remove projects.
- Debug: Node inspector; Next targets server/client/full in the extension, server only in the desktop app (DevTools button opens Chrome DevTools).
- Runtime states: `stopped`, `running`, `debugging` (see `packages/core/src/types.ts`).
- Per-project config lives in `<project>/.devpanel/config.json`; the protocol between UI and backend is a public contract for MCP clients and must evolve additively.
- No framework in the UI: plain TypeScript + DOM, xterm.js for terminals, bundled with esbuild.
- Interface language *(inferred)*: Brazilian Portuguese for every label, message and status; code tokens (commands, paths, ports) stay verbatim. Bilingual i18n is an open decision.

## Brand Commitments

- Name: **DevPanel** (desktop app and MCP server: "Fdls DevPanel"). Publisher `fidelesdev`.
- Existing activity-bar icons in `media/`.

## Evidence on Hand

- README and CHANGELOG describe the features; `docs/gifs/` is empty. No screenshots, testimonials or metrics exist — do not fabricate them.

## Product Principles

1. **State first.** What is running, what failed and why must be readable at a glance, before any detail.
2. **One click to act.** The next sensible action for a service (start when stopped, stop/restart when running) is always the most prominent control.
3. **Scale to forty.** Every screen works for a project with 40 services as well as for one with 3.
4. **Native in the editor, distinct on the desktop.** Inherit the editor theme inside VS Code; carry an own identity in the desktop app without changing behaviour.
5. **Agents are first-class operators.** Anything an agent does through MCP shows up live and legibly in the panel.

## Accessibility & Inclusion

Keyboard-operable end to end, visible focus, WCAG AA contrast in both hosts, `prefers-reduced-motion` respected. No product-specific requirement beyond that was established.
