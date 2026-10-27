import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type FontWeight } from "@xterm/xterm";
import { t } from "./i18n";
import type { TerminalTypography } from "./transport";

const FONT_WEIGHTS = ["normal", "bold", "100", "200", "300", "400", "500", "600", "700", "800", "900"] as const;

function toFontWeight(value: string | number, fallback: FontWeight): FontWeight {
  if (typeof value === "number") return value;
  return FONT_WEIGHTS.find((weight) => weight === value) ?? fallback;
}

type TerminalEntry = {
  term: Terminal;
  fit: FitAddon;
  observer: ResizeObserver;
  /** Removes the host listeners; the host element outlives the xterm when a shell is reopened. */
  listeners: AbortController;
};

export type TerminalPoolDeps = {
  typography: TerminalTypography;
  isVisible: (serviceId: string) => boolean;
  attach: (serviceId: string, cols: number, rows: number) => Promise<string>;
  input: (serviceId: string, data: string) => void;
  resize: (serviceId: string, cols: number, rows: number) => void;
  copy: (text: string) => void;
  paste: (serviceId: string) => void;
};

/** One xterm per service the user opened a terminal for; the PTY lives in the backend. */
export class TerminalPool {
  private readonly terminals = new Map<string, TerminalEntry>();
  /** Shells that exited: their output stays visible until the tab is opened again. */
  private readonly exited = new Set<string>();

  constructor(private readonly deps: TerminalPoolDeps) {}

  markExited(serviceId: string): void {
    if (this.terminals.has(serviceId)) this.exited.add(serviceId);
  }

  ensure(serviceId: string, host: HTMLElement, focus = true): void {
    if (this.exited.delete(serviceId)) this.dispose(serviceId);
    const existing = this.terminals.get(serviceId);
    if (existing) {
      existing.fit.fit();
      if (focus) existing.term.focus();
      this.deps.resize(serviceId, existing.term.cols, existing.term.rows);
      return;
    }

    const foreground = getComputedStyle(document.body).color || "#cccccc";
    const { typography } = this.deps;
    const term = new Terminal({
      convertEol: false,
      cursorBlink: true,
      fontFamily: typography.fontFamily,
      fontSize: typography.fontSize,
      fontWeight: toFontWeight(typography.fontWeight, "normal"),
      fontWeightBold: toFontWeight(typography.fontWeightBold, "bold"),
      letterSpacing: typography.letterSpacing,
      lineHeight: typography.lineHeight,
      theme: {
        background: "#00000000",
        foreground,
        cursor: foreground,
        selectionBackground: "rgba(128, 128, 128, 0.45)",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);

    const isCurrent = () => this.terminals.get(serviceId)?.term === term;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!isCurrent()) return;
        fit.fit();
        this.deps
          .attach(serviceId, Math.max(term.cols, 40), Math.max(term.rows, 8))
          .then(
            (scrollback) => {
              if (isCurrent()) this.applyScrollback(serviceId, scrollback);
            },
            (error: unknown) => {
              if (isCurrent()) {
                term.write(`${t("terminal.attachError", { error: error instanceof Error ? error.message : String(error) })}\r\n`);
              }
            },
          );
        if (focus) term.focus();
      }),
    );

    term.onData((data) => this.deps.input(serviceId, data));
    term.attachCustomKeyEventHandler((event) => this.handleShortcut(serviceId, term, event));
    const listeners = new AbortController();
    host.addEventListener(
      "copy",
      (event) => {
        const selection = term.getSelection();
        if (!selection) return;
        event.preventDefault();
        this.deps.copy(selection);
      },
      { signal: listeners.signal },
    );
    host.addEventListener(
      "paste",
      (event) => {
        event.preventDefault();
        this.deps.paste(serviceId);
      },
      { signal: listeners.signal },
    );

    const observer = new ResizeObserver(() => {
      if (!this.deps.isVisible(serviceId)) return;
      fit.fit();
      this.deps.resize(serviceId, term.cols, term.rows);
    });
    observer.observe(host);
    this.terminals.set(serviceId, { term, fit, observer, listeners });
  }

  /** xterm keeps the colours it was created with; called after the panel theme changes. */
  refreshTheme(): void {
    const foreground = getComputedStyle(document.body).color || "#cccccc";
    for (const { term } of this.terminals.values()) {
      term.options.theme = { ...term.options.theme, foreground, cursor: foreground };
    }
  }

  write(serviceId: string, data: string): void {
    this.terminals.get(serviceId)?.term.write(data);
  }

  applyScrollback(serviceId: string, data: string): void {
    const entry = this.terminals.get(serviceId);
    if (!entry) return;
    entry.term.reset();
    if (data) entry.term.write(data);
  }

  dispose(serviceId: string): void {
    const entry = this.terminals.get(serviceId);
    if (!entry) return;
    entry.observer.disconnect();
    entry.listeners.abort();
    entry.term.dispose();
    this.terminals.delete(serviceId);
    this.exited.delete(serviceId);
  }

  disposeAll(): void {
    for (const serviceId of [...this.terminals.keys()]) {
      this.dispose(serviceId);
    }
  }

  private handleShortcut(serviceId: string, term: Terminal, event: KeyboardEvent): boolean {
    if (event.type !== "keydown") return true;
    const key = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey)) return true;

    if (key === "c") {
      const selection = term.getSelection();
      if (selection || event.shiftKey) {
        if (selection) this.deps.copy(selection);
        return false;
      }
      return true;
    }
    if (key === "v") {
      this.deps.paste(serviceId);
      return false;
    }
    return true;
  }
}
