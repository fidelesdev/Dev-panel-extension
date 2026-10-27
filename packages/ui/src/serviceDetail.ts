import type { Capabilities, ServiceSnapshot } from "@devpanel/core/protocol";
import type { ActionColor, DebugBrowser, NextDebugTarget } from "@devpanel/core/types";
import { byId } from "./dom";
import {
  STATUS_LABELS,
  displayStatus,
  exitSummary,
  formatUsage,
  isActive,
  relativePath,
  serviceUrl,
} from "./format";
import type { GithubStatus } from "./githubPanel";
import { icon } from "./icons";
import { PENDING_LABELS, type PendingAction } from "./serviceList";

export type DetailTab = "logs" | "terminal" | "github";

export type DetailCommand =
  | { kind: "start" | "stop" | "restart" | "devtools" | "back" | "focus" }
  | { kind: "debug"; nextTarget?: NextDebugTarget; browser?: DebugBrowser }
  | { kind: "env"; trigger: HTMLElement }
  | { kind: "custom"; actionId: string }
  | { kind: "openUrl"; url: string }
  | { kind: "tab"; tab: DetailTab };

const NEXT_TARGET_LABELS: Record<NextDebugTarget, string> = {
  server: "Debug do servidor",
  client: "Debug do navegador",
  full: "Debug completo",
};

const TABS: DetailTab[] = ["logs", "terminal", "github"];

function closestFrom<T extends Element>(target: EventTarget | null, selector: string): T | null {
  return target instanceof Element ? target.closest<T>(selector) : null;
}

/** Built-in slots set their own emphasis (the next sensible action is primary); only a chromatic pick overrides it. */
function chromatic(color: ActionColor): string {
  return color === "primary" || color === "secondary" ? "" : color;
}

/** The selected service: identity, state, the next sensible action first, and its output tabs. */
export class ServiceDetail {
  private readonly empty = byId<HTMLDivElement>("detailEmpty");
  private readonly body = byId<HTMLDivElement>("detailBody");
  private readonly mark = byId<HTMLElement>("detailMark");
  private readonly name = byId<HTMLHeadingElement>("detailName");
  private readonly status = byId<HTMLSpanElement>("detailStatus");
  private readonly meta = byId<HTMLParagraphElement>("detailMeta");
  private readonly runtime = byId<HTMLParagraphElement>("detailRuntime");
  private readonly primary = byId<HTMLButtonElement>("btnPrimary");
  private readonly secondary = byId<HTMLButtonElement>("btnSecondary");
  private readonly debugTargets = byId<HTMLDivElement>("debugTargets");
  private readonly debugTarget = byId<HTMLSelectElement>("debugTarget");
  private readonly debugBrowser = byId<HTMLSelectElement>("debugBrowser");
  private readonly devtools = byId<HTMLButtonElement>("btnDevtools");
  private readonly env = byId<HTMLButtonElement>("btnEnv");
  private readonly custom = byId<HTMLSpanElement>("customActions");
  private readonly focusButton = byId<HTMLButtonElement>("btnFocus");
  private readonly githubStatus = byId<HTMLSpanElement>("githubStatus");
  private readonly terminalHosts = byId<HTMLDivElement>("terminalHosts");
  private service: ServiceSnapshot | null = null;
  private tab: DetailTab = "logs";

  constructor(
    private readonly capabilities: () => Capabilities,
    private readonly projectRoot: () => string | null,
    private readonly onCommand: (command: DetailCommand) => void,
  ) {
    this.primary.addEventListener("click", () => this.onCommand({ kind: this.activeService() ? "stop" : "start" }));
    this.secondary.addEventListener("click", () => {
      if (this.activeService()) {
        this.onCommand({ kind: "restart" });
        return;
      }
      const target = this.capabilities().nextDebugTargets.find((value) => value === this.debugTarget.value);
      const browser: DebugBrowser = this.debugBrowser.value === "msedge" ? "msedge" : "chrome";
      this.onCommand(this.service?.kind === "next" ? { kind: "debug", nextTarget: target, browser } : { kind: "debug" });
    });
    this.debugTarget.addEventListener("change", () => this.syncBrowserField());
    this.devtools.addEventListener("click", () => this.onCommand({ kind: "devtools" }));
    this.env.addEventListener("click", () => this.onCommand({ kind: "env", trigger: this.env }));
    this.focusButton.addEventListener("click", () => this.onCommand({ kind: "focus" }));
    byId<HTMLButtonElement>("btnBack").addEventListener("click", () => this.onCommand({ kind: "back" }));
    this.custom.addEventListener("click", (event) => {
      const button = closestFrom<HTMLButtonElement>(event.target, "button[data-action-id]");
      if (button?.dataset.actionId) this.onCommand({ kind: "custom", actionId: button.dataset.actionId });
    });
    this.runtime.addEventListener("click", (event) => {
      const link = closestFrom<HTMLButtonElement>(event.target, "button[data-url]");
      if (link?.dataset.url) this.onCommand({ kind: "openUrl", url: link.dataset.url });
    });
    const tablist = this.body.querySelector<HTMLElement>("[role=tablist]");
    tablist?.addEventListener("click", (event) => {
      const tab = closestFrom<HTMLButtonElement>(event.target, "[role=tab]");
      const value = TABS.find((name) => name === tab?.dataset.tab);
      if (value) this.onCommand({ kind: "tab", tab: value });
    });
    tablist?.addEventListener("keydown", (event) => this.handleTabKey(event));
  }

  get currentTab(): DetailTab {
    return this.tab;
  }

  render(service: ServiceSnapshot | null, pending: PendingAction | undefined): void {
    const changed = service?.id !== this.service?.id;
    this.service = service;
    this.empty.hidden = Boolean(service);
    this.body.hidden = !service;
    if (!service) return;
    if (changed) this.setupDebugTargets(service);

    const status = displayStatus(service.state);
    const active = isActive(service.state);
    this.mark.dataset.status = status;
    this.name.textContent = service.name;
    this.name.title = service.detectedName !== service.name ? `Nome detectado: ${service.detectedName}` : "";
    const exit = exitSummary(service.state);
    this.status.dataset.status = status;
    this.status.textContent = exit ? `${STATUS_LABELS[status]} · ${exit}` : STATUS_LABELS[status];

    this.meta.textContent = [relativePath(service.cwd, this.projectRoot()), service.commandLabel].join(" · ");
    this.meta.title = service.cwd;
    this.renderRuntime(service);

    const colors = service.actions.colors;
    this.primary.textContent = pending ? PENDING_LABELS[pending] : active ? "Parar" : "Iniciar";
    this.primary.dataset.color = chromatic(active ? colors.stop : colors.start);
    this.secondary.textContent = active ? "Reiniciar" : "Debug";
    this.secondary.dataset.color = chromatic(active ? colors.restart : colors.debug);
    this.primary.disabled = Boolean(pending);
    this.secondary.disabled = Boolean(pending);
    this.debugTargets.hidden = active || this.debugTarget.options.length < 2;

    const debugPort = service.state.debugPort;
    this.devtools.hidden = !(this.capabilities().devTools && service.state.status === "debugging" && debugPort);
    this.devtools.textContent = debugPort ? `DevTools :${debugPort}` : "DevTools";

    this.env.hidden = !service.envFile;
    this.env.textContent = `Editar ${service.envFile ?? ".env"}`;
    this.env.dataset.color = chromatic(colors.editEnv);

    this.custom.textContent = "";
    for (const action of service.actions.custom) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button";
      button.dataset.actionId = action.id;
      button.dataset.color = action.color;
      button.textContent = action.label;
      button.title = `Roda no terminal: ${action.command}`;
      this.custom.appendChild(button);
    }
  }

  setFocusMode(enabled: boolean): void {
    this.focusButton.setAttribute("aria-pressed", String(enabled));
    this.focusButton.innerHTML = icon(enabled ? "collapse" : "expand");
  }

  /** Lands keyboard focus on the detail when it replaces the list (narrow layout). */
  focusHeading(): void {
    this.name.focus();
  }

  setGithubStatus(status: GithubStatus): void {
    this.githubStatus.textContent = status.label;
    this.githubStatus.dataset.tone = status.tone;
  }

  setTab(tab: DetailTab): void {
    this.tab = tab;
    for (const name of TABS) {
      const selected = name === tab;
      const button = byId<HTMLButtonElement>(`tab-${name}`);
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      byId<HTMLDivElement>(`pane-${name}`).hidden = !selected;
    }
  }

  /** One xterm host per service; only the selected one is shown. */
  terminalHost(serviceId: string): HTMLElement {
    let host = this.terminalHosts.querySelector<HTMLElement>(`[data-service-id="${CSS.escape(serviceId)}"]`);
    if (!host) {
      host = document.createElement("div");
      host.className = "terminal-host";
      host.dataset.serviceId = serviceId;
      this.terminalHosts.appendChild(host);
    }
    for (const child of this.terminalHosts.children) {
      if (child instanceof HTMLElement) child.hidden = child !== host;
    }
    return host;
  }

  removeTerminalHost(serviceId: string): void {
    this.terminalHosts.querySelector(`[data-service-id="${CSS.escape(serviceId)}"]`)?.remove();
  }

  clearTerminalHosts(): void {
    this.terminalHosts.textContent = "";
  }

  private activeService(): boolean {
    return Boolean(this.service && isActive(this.service.state));
  }

  private renderRuntime(service: ServiceSnapshot): void {
    this.runtime.textContent = "";
    const parts: Array<string | HTMLElement> = [];
    const url = serviceUrl(service);
    if (url) {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "link";
      link.dataset.url = url;
      const label = document.createElement("span");
      label.textContent = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
      link.innerHTML = icon("external");
      link.appendChild(label);
      link.setAttribute("aria-label", `Abrir ${url} no navegador`);
      parts.push(link);
    }
    if (service.state.status === "debugging" && service.state.debugPort) parts.push(`Inspector na porta ${service.state.debugPort}`);
    if (isActive(service.state) && service.usage) parts.push(formatUsage(service.usage));
    if (isActive(service.state) && service.state.pid) parts.push(`PID ${service.state.pid}`);
    this.runtime.hidden = !parts.length;
    parts.forEach((part, index) => {
      if (index) this.runtime.append(" · ");
      this.runtime.append(part);
    });
  }

  private setupDebugTargets(service: ServiceSnapshot): void {
    const targets = service.kind === "next" ? this.capabilities().nextDebugTargets : [];
    const previous = this.debugTarget.value;
    this.debugTarget.textContent = "";
    for (const target of targets) {
      const option = document.createElement("option");
      option.value = target;
      option.textContent = NEXT_TARGET_LABELS[target];
      this.debugTarget.appendChild(option);
    }
    if (targets.some((target) => target === previous)) this.debugTarget.value = previous;
    this.syncBrowserField();
  }

  private syncBrowserField(): void {
    const target = this.debugTarget.value;
    this.debugBrowser.hidden = !(target === "client" || target === "full");
  }

  private handleTabKey(event: KeyboardEvent): void {
    const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!offset) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(this.tab) + offset + TABS.length) % TABS.length];
    this.onCommand({ kind: "tab", tab: next });
    byId<HTMLButtonElement>(`tab-${next}`).focus();
  }
}
