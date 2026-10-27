import type { LogLine } from "@devpanel/core/types";
import { byId } from "./dom";
import { formatClock } from "./format";

export const MAX_LOG_LINES = 2000;
const STICK_THRESHOLD_PX = 24;
const FILTER_DEBOUNCE_MS = 150;
/** Frameworks (Nest, Prisma) print errors on stdout, so the text matters as much as the stream. */
const ERROR_PATTERN = /\b(ERROR|FATAL|Exception|ECONNREFUSED|EADDRINUSE)\b|\w*Error:/;
/** Node writes its inspector notices to stderr; they are not failures. */
const BENIGN_STDERR = /^(Debugger listening on|Debugger attached|For help, see: https:\/\/nodejs\.org|Waiting for the debugger)/;

export type LogViewDeps = {
  copy: (text: string) => void;
  clear: () => void;
};

/** Log output of the selected service, with filtering and auto-scroll that pauses while reading. */
export class LogView {
  private readonly output = byId<HTMLDivElement>("logOutput");
  private readonly filterInput = byId<HTMLInputElement>("logFilter");
  private readonly errorsOnlyButton = byId<HTMLButtonElement>("btnErrorsOnly");
  private readonly jumpButton = byId<HTMLButtonElement>("btnJumpEnd");
  private filter = "";
  private errorsOnly = false;
  private stick = true;
  private filterTimer = 0;

  constructor(deps: LogViewDeps) {
    this.output.addEventListener("scroll", () => {
      this.stick = this.isAtBottom();
      if (this.stick) this.jumpButton.hidden = true;
    });
    this.jumpButton.addEventListener("click", () => this.scrollToEnd());
    this.filterInput.addEventListener("input", () => {
      window.clearTimeout(this.filterTimer);
      this.filterTimer = window.setTimeout(() => {
        this.filter = this.filterInput.value.trim().toLowerCase();
        this.applyFilter();
      }, FILTER_DEBOUNCE_MS);
    });
    this.errorsOnlyButton.addEventListener("click", () => {
      this.errorsOnly = !this.errorsOnly;
      this.errorsOnlyButton.setAttribute("aria-pressed", String(this.errorsOnly));
      this.applyFilter();
    });
    byId<HTMLButtonElement>("btnCopyLogs").addEventListener("click", () => deps.copy(this.visibleText()));
    byId<HTMLButtonElement>("btnClearLogs").addEventListener("click", () => deps.clear());
  }

  setLines(lines: LogLine[]): void {
    this.output.textContent = "";
    this.stick = true;
    this.jumpButton.hidden = true;
    this.append(lines);
    this.renderEmpty();
  }

  append(lines: LogLine[]): void {
    if (!lines.length) return;
    this.output.querySelector(".log-empty")?.remove();
    const fragment = document.createDocumentFragment();
    for (const line of lines) {
      fragment.appendChild(this.renderLine(line));
    }
    this.output.appendChild(fragment);
    while (this.output.childElementCount > MAX_LOG_LINES) {
      this.output.firstElementChild?.remove();
    }
    if (this.stick) {
      this.scrollToEnd();
    } else {
      this.jumpButton.hidden = false;
    }
  }

  clear(): void {
    this.setLines([]);
  }

  /** Scrolling has no effect while the pane is hidden, so it is redone when the pane shows again. */
  reveal(): void {
    if (this.stick) this.scrollToEnd();
  }

  private renderLine(line: LogLine): HTMLDivElement {
    const row = document.createElement("div");
    row.className = "log-line";
    row.dataset.stream = line.stream;
    row.dataset.error = String(
      ERROR_PATTERN.test(line.text) || (line.stream === "stderr" && !BENIGN_STDERR.test(line.text.trim())),
    );
    const time = document.createElement("time");
    time.dateTime = new Date(line.timestamp).toISOString();
    time.textContent = line.text.trim() ? formatClock(line.timestamp) : "";
    const text = document.createElement("span");
    text.className = "log-text";
    text.textContent = line.text;
    row.append(time, text);
    row.hidden = !this.matches(row);
    return row;
  }

  private renderEmpty(): void {
    if (this.output.childElementCount) return;
    const empty = document.createElement("p");
    empty.className = "log-empty";
    empty.textContent = "Sem logs ainda. A saída aparece aqui quando o serviço iniciar.";
    this.output.appendChild(empty);
  }

  private matches(row: HTMLElement): boolean {
    if (this.errorsOnly && row.dataset.error !== "true") return false;
    return !this.filter || (row.textContent ?? "").toLowerCase().includes(this.filter);
  }

  private applyFilter(): void {
    for (const row of this.output.querySelectorAll<HTMLElement>(".log-line")) {
      row.hidden = !this.matches(row);
    }
    if (this.stick) this.scrollToEnd();
  }

  private visibleText(): string {
    return [...this.output.querySelectorAll<HTMLElement>(".log-line:not([hidden]) .log-text")]
      .map((text) => text.textContent ?? "")
      .join("\n");
  }

  private isAtBottom(): boolean {
    const { scrollTop, scrollHeight, clientHeight } = this.output;
    return scrollHeight - scrollTop - clientHeight < STICK_THRESHOLD_PX;
  }

  private scrollToEnd(): void {
    this.output.scrollTop = this.output.scrollHeight;
    this.stick = true;
    this.jumpButton.hidden = true;
  }
}
