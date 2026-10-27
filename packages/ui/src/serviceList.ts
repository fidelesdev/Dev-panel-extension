import type { HiddenServiceInfo, ServiceSnapshot } from "@devpanel/core/protocol";
import { byId, query } from "./dom";
import {
  STATUS_LABELS,
  displayStatus,
  exitSummary,
  formatCpu,
  formatMemory,
  isActive,
  portLabel,
  relativePath,
  serviceUrl,
  type DisplayStatus,
} from "./format";

export type PendingAction = "start" | "stop" | "restart" | "debug";
export type StatusFilter = "all" | "active" | "error" | "stopped" | "hidden";

export const PENDING_LABELS: Record<PendingAction, string> = {
  start: "Iniciando…",
  stop: "Parando…",
  restart: "Reiniciando…",
  debug: "Iniciando…",
};

const FILTERS: StatusFilter[] = ["all", "active", "error", "stopped", "hidden"];

export const FILTER_LABELS: Record<StatusFilter, string> = {
  all: "Todos",
  active: "Ativos",
  error: "Com erro",
  stopped: "Parados",
  hidden: "Ocultos",
};

export function matchesFilter(status: DisplayStatus, filter: StatusFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "active":
      return status === "running" || status === "debugging";
    case "error":
      return status === "crashed";
    case "stopped":
      return status === "stopped" || status === "exited";
    case "hidden":
      return false;
  }
}

/** State news first; otherwise the folder, which tells apart services with the same name. */
function subline(service: ServiceSnapshot, status: DisplayStatus, root: string | null): string {
  const exit = exitSummary(service.state);
  if (exit) return `${STATUS_LABELS[status]} · ${exit}`;
  if (status === "debugging" && service.state.debugPort) return `Debug na porta ${service.state.debugPort}`;
  return relativePath(service.cwd, root);
}

export type ServiceListDeps = {
  projectRoot: () => string | null;
  onSelect: (serviceId: string) => void;
  /** Arrow-key browsing: selects without leaving the list in narrow layouts. */
  onNavigate: (serviceId: string) => void;
  onToggle: (serviceId: string) => void;
  onUnhide: (cwd: string) => void;
};

export type EmptyState = { message: string; action?: { label: string; onSelect: () => void } };

/** Dense, keyboard-navigable list of services; rows are updated in place to keep focus. */
export class ServiceList {
  private readonly list = byId<HTMLUListElement>("serviceList");
  private readonly empty = byId<HTMLDivElement>("listEmpty");
  private readonly rows = new Map<string, HTMLLIElement>();

  constructor(private readonly deps: ServiceListDeps) {
    this.list.addEventListener("keydown", (event) => this.handleKey(event));
  }

  render(services: ServiceSnapshot[], selectedId: string | null, pending: Map<string, PendingAction>): void {
    const keep = new Set(services.map((service) => service.id));
    for (const [serviceId, row] of this.rows) {
      if (!keep.has(serviceId)) {
        row.remove();
        this.rows.delete(serviceId);
      }
    }
    this.list.querySelectorAll(".row[data-hidden-row]").forEach((row) => row.remove());
    services.forEach((service, index) => {
      const row = this.rows.get(service.id) ?? this.createRow(service.id);
      this.fillRow(row, service, service.id === selectedId, pending.get(service.id));
      // Moving a focused row would drop its focus, so only touch rows that are out of place.
      const current = this.list.children[index];
      if (current !== row) this.list.insertBefore(row, current ?? null);
    });
  }

  renderHidden(hidden: HiddenServiceInfo[]): void {
    for (const row of this.rows.values()) row.remove();
    this.rows.clear();
    this.list.textContent = "";
    for (const item of hidden) {
      const row = document.createElement("li");
      row.className = "row";
      row.dataset.hiddenRow = "true";
      const info = document.createElement("div");
      info.className = "row-main";
      info.innerHTML = `<i class="mark" data-status="hidden"></i><span class="row-name"><span class="row-title"></span><span class="row-sub mono"></span></span>`;
      query(info, ".row-title").textContent = item.name;
      query(info, ".row-sub").textContent = item.cwd;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button small row-action";
      button.textContent = "Mostrar";
      button.setAttribute("aria-label", `Mostrar ${item.name} na lista`);
      button.addEventListener("click", () => this.deps.onUnhide(item.cwd));
      row.append(info, button);
      this.list.appendChild(row);
    }
  }

  update(service: ServiceSnapshot, selected: boolean, pending: PendingAction | undefined): void {
    const row = this.rows.get(service.id);
    if (row) this.fillRow(row, service, selected, pending);
  }

  setEmpty(state: EmptyState | null): void {
    this.empty.hidden = !state;
    this.empty.textContent = "";
    if (!state) return;
    const message = document.createElement("p");
    message.textContent = state.message;
    this.empty.appendChild(message);
    if (state.action) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button";
      button.textContent = state.action.label;
      button.addEventListener("click", state.action.onSelect);
      this.empty.appendChild(button);
    }
  }

  focus(serviceId: string): void {
    this.rows.get(serviceId)?.querySelector<HTMLButtonElement>(".row-main")?.focus();
  }

  private createRow(serviceId: string): HTMLLIElement {
    const row = document.createElement("li");
    row.className = "row";
    row.dataset.serviceId = serviceId;
    row.innerHTML = `
      <button class="row-main" type="button">
        <i class="mark"></i>
        <span class="row-name"><span class="row-title"></span><span class="row-sub"></span></span>
        <span class="num row-port"></span><span class="num row-cpu"></span><span class="num row-ram"></span>
      </button>
      <button class="button small row-action" type="button"></button>`;
    row.querySelector(".row-main")?.addEventListener("click", () => this.deps.onSelect(serviceId));
    row.querySelector(".row-action")?.addEventListener("click", () => this.deps.onToggle(serviceId));
    this.rows.set(serviceId, row);
    return row;
  }

  private fillRow(row: HTMLLIElement, service: ServiceSnapshot, selected: boolean, pending: PendingAction | undefined): void {
    const status = displayStatus(service.state);
    const active = isActive(service.state);
    const usage = active ? service.usage : undefined;
    row.dataset.status = status;
    row.dataset.selected = String(selected);
    row.dataset.pending = String(Boolean(pending));
    const main = row.querySelector<HTMLButtonElement>(".row-main");
    main?.setAttribute("aria-current", String(selected));
    main?.setAttribute("aria-label", `${service.name}, ${STATUS_LABELS[status]}`);
    query<HTMLElement>(row, ".mark").dataset.status = status;
    query(row, ".row-title").textContent = service.name;
    query(row, ".row-sub").textContent = subline(service, status, this.deps.projectRoot());
    query(row, ".row-port").textContent = portLabel(serviceUrl(service)) || "—";
    query(row, ".row-cpu").textContent = usage ? formatCpu(usage.cpuPercent) : "—";
    query(row, ".row-ram").textContent = usage ? formatMemory(usage.memoryBytes) : "—";
    const action = query<HTMLButtonElement>(row, ".row-action");
    const label = pending ? PENDING_LABELS[pending] : active ? "Parar" : "Iniciar";
    action.textContent = label;
    action.disabled = Boolean(pending);
    action.dataset.kind = active ? "stop" : "start";
    action.setAttribute("aria-label", `${label} ${service.name}`);
  }

  private handleKey(event: KeyboardEvent): void {
    const current = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button.row-main") : null;
    if (!current) return;
    const mains = [...this.list.querySelectorAll<HTMLButtonElement>("button.row-main")];
    const index = mains.indexOf(current);
    const next =
      event.key === "ArrowDown" ? mains[index + 1]
      : event.key === "ArrowUp" ? mains[index - 1]
      : event.key === "Home" ? mains[0]
      : event.key === "End" ? mains[mains.length - 1]
      : undefined;
    const serviceId = next?.closest<HTMLElement>(".row")?.dataset.serviceId;
    if (!serviceId) return;
    event.preventDefault();
    this.deps.onNavigate(serviceId);
  }
}

export type FilterCounts = Record<StatusFilter, number>;

/** Radio group of state filters with live counts; Ocultos only shows when something is hidden. */
export class StatusFilterBar {
  private readonly root = byId<HTMLDivElement>("statusFilter");
  private readonly buttons = new Map<StatusFilter, HTMLButtonElement>();

  constructor(private readonly onChange: (filter: StatusFilter) => void) {
    for (const filter of FILTERS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "segment";
      button.setAttribute("role", "radio");
      button.dataset.filter = filter;
      button.addEventListener("click", () => this.onChange(filter));
      this.buttons.set(filter, button);
      this.root.appendChild(button);
    }
    this.root.addEventListener("keydown", (event) => this.handleKey(event));
  }

  render(active: StatusFilter, counts: FilterCounts): void {
    for (const [filter, button] of this.buttons) {
      const checked = filter === active;
      button.hidden = filter === "hidden" && !counts.hidden && !checked;
      button.setAttribute("aria-checked", String(checked));
      button.tabIndex = checked ? 0 : -1;
      button.innerHTML = `${FILTER_LABELS[filter]} <span class="segment-count">${counts[filter]}</span>`;
    }
  }

  private handleKey(event: KeyboardEvent): void {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const visible = [...this.buttons.values()].filter((button) => !button.hidden);
    const index = visible.findIndex((button) => button === document.activeElement);
    const next = visible[(index + (event.key === "ArrowRight" ? 1 : -1) + visible.length) % visible.length];
    event.preventDefault();
    next?.focus();
    next?.click();
  }
}

/** One square per service, coloured by state: the whole project at a glance. */
export class ProjectMap {
  private readonly root = byId<HTMLDivElement>("projectMap");
  private readonly cells = byId<HTMLDivElement>("mapCells");

  constructor(onSelect: (serviceId: string) => void) {
    this.cells.addEventListener("click", (event) => {
      const cell = event.target instanceof Element ? event.target.closest<HTMLElement>(".map-cell") : null;
      if (cell?.dataset.serviceId) onSelect(cell.dataset.serviceId);
    });
  }

  render(services: ServiceSnapshot[], selectedId: string | null): void {
    this.root.hidden = services.length < 2;
    this.cells.textContent = "";
    for (const service of services) {
      const status = displayStatus(service.state);
      const cell = document.createElement("i");
      cell.className = "map-cell mark";
      cell.dataset.serviceId = service.id;
      cell.dataset.status = status;
      cell.dataset.selected = String(service.id === selectedId);
      cell.title = `${service.name} · ${STATUS_LABELS[status]}`;
      this.cells.appendChild(cell);
    }
  }
}
