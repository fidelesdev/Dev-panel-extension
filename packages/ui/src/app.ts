import type {
  Capabilities,
  HiddenServiceInfo,
  Method,
  MethodParams,
  MethodResult,
  PanelEvent,
  ProjectInfo,
  ProjectSnapshot,
  ServiceSnapshot,
} from "@devpanel/core/protocol";
import type { DebugBrowser, NextDebugTarget } from "@devpanel/core/types";
import { ActionsModal, type SaveActionsPayload } from "./actionsModal";
import { confirmDialog, promptDialog } from "./dialogs";
import { byId, errorMessage, query } from "./dom";
import { EnvModal } from "./envModal";
import { displayStatus, isActive } from "./format";
import { GithubPanel } from "./githubPanel";
import { resolveLocale, setLocale, t, tn } from "./i18n";
import { LogView, MAX_LOG_LINES } from "./logView";
import { appMarkup } from "./markup";
import { McpModal } from "./mcpModal";
import { PopoverMenu, type MenuItem } from "./menu";
import { ProjectRail, projectHue } from "./projectRail";
import { ServiceDetail, type DetailCommand, type DetailTab } from "./serviceDetail";
import {
  filterLabel,
  ProjectMap,
  ServiceList,
  StatusFilterBar,
  matchesFilter,
  type FilterCounts,
  type PendingAction,
  type StatusFilter,
} from "./serviceList";
import { TerminalPool } from "./terminalPool";
import { Toasts } from "./toasts";
import type { Appearance, Density, HostBridge, PersistedUiState, TerminalTypography, Transport } from "./transport";

export type MountOptions = {
  transport: Transport;
  host: HostBridge;
  terminalTypography: TerminalTypography;
  /** Preferred languages, most preferred first (editor display language or system languages). */
  languages?: readonly string[];
};

const GITHUB_POLL_MS = 20_000;

export async function mountDevPanel(root: HTMLElement, options: MountOptions): Promise<void> {
  setLocale(resolveLocale(options.languages ?? navigator.languages));
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty("--devpanel-terminal-font-family", options.terminalTypography.fontFamily);
  rootStyle.setProperty("--devpanel-terminal-font-size", `${options.terminalTypography.fontSize}px`);
  root.innerHTML = appMarkup();
  await new DevPanelApp(options).start();
}

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

class DevPanelApp {
  private capabilities: Capabilities = {
    multiProject: false,
    nextDebugTargets: ["server"],
    envEditor: "embedded",
    devTools: false,
  };
  private projects: ProjectInfo[] = [];
  private activeProjectId: string | null = null;
  private loadedProjectId: string | null = null;
  private services: ServiceSnapshot[] = [];
  private hidden: HiddenServiceInfo[] = [];
  private selectedId: string | null = null;
  private filter: StatusFilter = "all";
  private search = "";
  private focusMode = false;
  private loaded = false;
  private readonly pending = new Map<string, PendingAction>();
  private readonly uiState: PersistedUiState;

  private readonly shell = query<HTMLElement>(document, ".app-shell");
  private readonly work = byId<HTMLDivElement>("work");
  private readonly listPane = query<HTMLElement>(document, ".list-pane");
  private readonly searchInput = byId<HTMLInputElement>("serviceSearch");
  private readonly projectTitle = byId<HTMLHeadingElement>("projectTitle");
  private readonly projectSummary = byId<HTMLParagraphElement>("projectSummary");
  private readonly projectBadge = byId<HTMLSpanElement>("projectBadge");
  private readonly detailEmpty = byId<HTMLDivElement>("detailEmpty");
  private readonly systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  private readonly rail = new ProjectRail((projectId) => void this.switchProject(projectId));
  private readonly list = new ServiceList({
    projectRoot: () => this.activeProject()?.root ?? null,
    onSelect: (serviceId) => this.select(serviceId),
    onNavigate: (serviceId) => this.navigateTo(serviceId),
    onToggle: (serviceId) => this.toggleService(serviceId),
    onUnhide: (cwd) => this.unhide(cwd),
  });
  private readonly filterBar = new StatusFilterBar((filter) => this.setFilter(filter));
  private readonly map = new ProjectMap((serviceId) => this.select(serviceId));
  private readonly detail: ServiceDetail;
  private readonly logView: LogView;
  private readonly github: GithubPanel;
  private readonly terminals: TerminalPool;
  private readonly toasts = new Toasts(byId<HTMLElement>("toasts"));
  private readonly envModal: EnvModal;
  private readonly actionsModal: ActionsModal;
  private readonly mcpModal: McpModal;

  constructor(private readonly options: MountOptions) {
    const { host } = options;
    this.uiState = host.loadState();
    this.detail = new ServiceDetail(
      () => this.capabilities,
      () => this.activeProject()?.root ?? null,
      (command) => this.handleDetailCommand(command),
    );
    this.logView = new LogView({
      copy: (text) =>
        void host.clipboardWrite(text).then(
          () => this.toasts.show("success", t("toast.logsCopied")),
          (error: unknown) => this.showError(t("error.copyLogs"), error),
        ),
      clear: () => this.withSelected((service) => this.fire("service.clearLogs", this.ref(service.id))),
    });
    this.github = new GithubPanel({
      refresh: (serviceId) => this.request("github.refresh", this.ref(serviceId)),
      loadJobLogs: (serviceId, runId, jobId) => this.request("github.jobLogs", { ...this.ref(serviceId), runId, jobId }),
      openUrl: (url) => void host.openUrl(url),
      onStatus: (serviceId) => {
        if (serviceId === this.selectedId) this.detail.setGithubStatus(this.github.status(serviceId));
      },
    });
    this.terminals = new TerminalPool({
      typography: options.terminalTypography,
      isVisible: (serviceId) => serviceId === this.selectedId && this.detail.currentTab === "terminal",
      attach: async (serviceId, cols, rows) =>
        (await this.request("terminal.attach", { ...this.ref(serviceId), cols, rows })).scrollback,
      input: (serviceId, data) => this.fire("terminal.input", { ...this.ref(serviceId), data }),
      resize: (serviceId, cols, rows) => this.fire("terminal.resize", { ...this.ref(serviceId), cols, rows }),
      copy: (text) => void host.clipboardWrite(text),
      paste: (serviceId) =>
        void host.clipboardRead().then((text) => {
          if (text) this.fire("terminal.input", { ...this.ref(serviceId), data: text });
        }),
    });
    this.envModal = new EnvModal({
      read: (serviceId) => this.request("env.read", this.ref(serviceId)),
      write: (serviceId, content) => this.request("env.write", { ...this.ref(serviceId), content }),
      restart: (serviceId) => this.runAction(serviceId, "restart"),
      notify: (message) => this.toasts.show("success", message),
    });
    this.actionsModal = new ActionsModal((serviceId, payload) => this.saveActions(serviceId, payload));
    this.mcpModal = new McpModal({
      overview: () => this.request("mcp.overview", {}),
      install: (client) => this.request("mcp.install", { client }),
      uninstall: (client) => this.request("mcp.uninstall", { client }),
      copy: (text) => host.clipboardWrite(text),
    });
  }

  async start(): Promise<void> {
    this.shell.dataset.density = this.uiState.density ?? "comfortable";
    if (this.options.host.supportsAppearance) {
      this.applyAppearance(this.uiState.appearance ?? "system");
      this.systemDark.addEventListener("change", () => this.applyAppearance(this.uiState.appearance ?? "system"));
    }
    this.bindHeader();
    this.bindShortcuts();
    this.options.transport.onEvent((event) => this.handleEvent(event));

    this.capabilities = await this.request("app.capabilities", {});
    this.shell.dataset.multiProject = String(this.capabilities.multiProject);
    byId<HTMLElement>("projectRail").hidden = !this.capabilities.multiProject;
    new PopoverMenu(byId<HTMLButtonElement>("btnProjectMenu"), () => this.projectMenuItems());
    new PopoverMenu(byId<HTMLButtonElement>("btnServiceMenu"), () => this.serviceMenuItems());

    this.setProjects(await this.request("projects.list", {}));
    await this.loadActiveProject();

    setInterval(() => {
      for (const serviceId of this.github.servicesNeedingPoll()) void this.github.refresh(serviceId);
    }, GITHUB_POLL_MS);
  }

  // ── Transport ────────────────────────────────────────────────────────────

  private request<M extends Method>(method: M, params: MethodParams<M>): Promise<MethodResult<M>> {
    return this.options.transport.request(method, params);
  }

  /** Fire-and-forget request whose failure becomes an error notice. */
  private fire<M extends Method>(method: M, params: MethodParams<M>, context?: string): void {
    void this.request(method, params).catch((error: unknown) => this.showError(context, error));
  }

  private showError(context: string | undefined, error: unknown): void {
    this.toasts.show("error", context ? `${context}: ${errorMessage(error)}` : errorMessage(error));
  }

  /** Services on screen belong to the loaded project, which lags the active one while switching. */
  private ref(serviceId: string): { projectId: string; serviceId: string } {
    return { projectId: this.loadedProjectId ?? this.activeProjectId ?? "", serviceId };
  }

  private persist(patch: PersistedUiState): void {
    Object.assign(this.uiState, patch);
    this.options.host.saveState({ ...this.uiState });
  }

  // ── Projects ─────────────────────────────────────────────────────────────

  private activeProject(): ProjectInfo | undefined {
    return this.projects.find((project) => project.id === this.activeProjectId);
  }

  private setProjects(projects: ProjectInfo[]): void {
    this.projects = projects;
    const saved = this.activeProjectId ?? this.uiState.activeProjectId;
    this.activeProjectId = (projects.find((project) => project.id === saved) ?? projects[0])?.id ?? null;
    this.rail.render(projects, this.activeProjectId);
    const active = this.activeProject();
    this.projectTitle.textContent = active?.name ?? "DevPanel";
    this.projectBadge.hidden = !this.capabilities.multiProject || !active;
    this.projectBadge.dataset.hue = projectHue(projects, this.activeProjectId);
    document.title = active ? `${active.name} · DevPanel` : "DevPanel";
  }

  private async switchProject(projectId: string): Promise<void> {
    if (projectId === this.activeProjectId) return;
    this.activeProjectId = projectId;
    this.persist({ activeProjectId: projectId });
    this.setProjects(this.projects);
    await this.loadActiveProject();
  }

  private async loadActiveProject(): Promise<void> {
    const projectId = this.activeProjectId;
    if (!projectId) {
      this.renderSnapshot(null);
      return;
    }
    try {
      const snapshot = await this.request("project.snapshot", { projectId });
      if (projectId === this.activeProjectId) this.renderSnapshot(snapshot);
    } catch (error) {
      if (projectId === this.activeProjectId) this.showError(t("error.loadProject"), error);
    }
  }

  private async addProject(pick: () => Promise<string | null>): Promise<void> {
    const root = await pick();
    if (!root) return;
    try {
      const project = await this.request("projects.add", { root });
      this.setProjects(await this.request("projects.list", {}));
      await this.switchProject(project.id);
    } catch (error) {
      this.showError(t("error.addProject"), error);
    }
  }

  private async removeActiveProject(): Promise<void> {
    const project = this.activeProject();
    if (!project) return;
    const confirmed = await confirmDialog({
      title: t("project.removeTitle", { name: project.name }),
      message: t("project.removeMessage"),
      confirmLabel: t("project.removeConfirm"),
      danger: true,
    });
    if (!confirmed) return;
    try {
      await this.request("projects.remove", { projectId: project.id });
      this.activeProjectId = null;
      this.setProjects(await this.request("projects.list", {}));
      await this.loadActiveProject();
      this.toasts.show("info", t("toast.projectRemoved", { name: project.name }));
    } catch (error) {
      this.showError(t("error.removeProject"), error);
    }
  }

  private async addManualService(): Promise<void> {
    const projectId = this.activeProjectId;
    if (!projectId) return;
    const cwd = await this.options.host.pickFolder();
    if (cwd) this.fire("project.addManual", { projectId, cwd }, t("error.addFolder"));
  }

  // ── Snapshot & rendering ─────────────────────────────────────────────────

  private renderSnapshot(snapshot: ProjectSnapshot | null): void {
    const projectChanged = snapshot?.projectId !== this.loadedProjectId;
    this.loadedProjectId = snapshot?.projectId ?? null;
    if (projectChanged) {
      this.terminals.disposeAll();
      this.detail.clearTerminalHosts();
      this.github.clear();
      this.pending.clear();
    }
    this.services = snapshot?.services ?? [];
    this.hidden = snapshot?.hidden ?? [];
    for (const service of this.services) this.github.set(service.id, service.github);
    if (this.filter === "hidden" && !this.hidden.length) this.filter = "all";
    this.loaded = Boolean(snapshot);

    const ids = new Set(this.services.map((service) => service.id));
    const remembered = this.activeProjectId ? this.uiState.selectedServices?.[this.activeProjectId] : undefined;
    const current = projectChanged ? null : this.selectedId;
    const keep = [current, remembered].find((serviceId) => serviceId && ids.has(serviceId));
    const fallback =
      this.services.find((service) => displayStatus(service.state) === "crashed") ??
      this.services.find((service) => isActive(service.state)) ??
      this.services[0];
    const nextId = keep ?? fallback?.id ?? null;
    if (!nextId) this.selectedId = null;
    this.renderAll();
    if (nextId) this.select(nextId, { reveal: false, reload: projectChanged || nextId !== current });
    else this.renderDetail();
  }

  private visibleServices(): ServiceSnapshot[] {
    const needle = this.search.toLowerCase();
    return this.services.filter(
      (service) =>
        matchesFilter(displayStatus(service.state), this.filter) &&
        (!needle ||
          service.name.toLowerCase().includes(needle) ||
          service.cwd.toLowerCase().includes(needle) ||
          service.commandLabel.toLowerCase().includes(needle)),
    );
  }

  private counts(): FilterCounts {
    const counts: FilterCounts = { all: this.services.length, active: 0, error: 0, stopped: 0, hidden: this.hidden.length };
    for (const service of this.services) {
      const status = displayStatus(service.state);
      if (matchesFilter(status, "active")) counts.active += 1;
      else if (matchesFilter(status, "error")) counts.error += 1;
      else counts.stopped += 1;
    }
    return counts;
  }

  private renderAll(): void {
    const counts = this.counts();
    this.filterBar.render(this.filter, counts);
    this.renderSummary(counts);
    this.map.render(this.services, this.selectedId);

    if (this.filter === "hidden") {
      this.list.renderHidden(this.hidden);
      this.list.setEmpty(null);
      return;
    }
    const visible = this.visibleServices();
    this.list.render(visible, this.selectedId, this.pending);
    this.list.setEmpty(visible.length ? null : this.emptyState());
  }

  private renderSummary(counts: FilterCounts): void {
    if (!this.loaded) {
      this.projectSummary.textContent = "";
      return;
    }
    const parts = [
      { count: counts.active, text: tn("summary.active", counts.active), error: false },
      { count: counts.error, text: tn("summary.crashed", counts.error), error: true },
      { count: counts.stopped, text: tn("summary.stopped", counts.stopped), error: false },
    ].filter((part) => part.count > 0);
    this.projectSummary.textContent = parts.length ? "" : t("summary.none");
    parts.forEach((part, index) => {
      if (index) this.projectSummary.append(" · ");
      if (!part.error) {
        this.projectSummary.append(part.text);
        return;
      }
      const error = document.createElement("span");
      error.className = "summary-error";
      error.textContent = part.text;
      this.projectSummary.append(error);
    });
  }

  private emptyState(): { message: string; action?: { label: string; onSelect: () => void } } {
    if (!this.activeProjectId) {
      return this.capabilities.multiProject
        ? {
            message: t("empty.noProject"),
            action: { label: t("rail.addFolder"), onSelect: () => void this.addProject(() => this.options.host.pickFolder()) },
          }
        : { message: t("empty.noProjectEditor") };
    }
    if (!this.services.length) {
      return {
        message: t("empty.noServices"),
        action: { label: t("empty.addServiceFolder"), onSelect: () => void this.addManualService() },
      };
    }
    const scope = this.filter === "all" ? "" : t("empty.scope", { filter: filterLabel(this.filter) });
    return {
      message: this.search ? t("empty.noMatchSearch", { search: this.search, scope }) : t("empty.noMatch", { scope }),
      action: { label: t("empty.clearFilters"), onSelect: () => this.clearFilters() },
    };
  }

  private refreshService(serviceId: string): void {
    const service = this.services.find((item) => item.id === serviceId);
    if (!service) return;
    this.list.update(service, serviceId === this.selectedId, this.pending.get(serviceId));
    if (serviceId === this.selectedId) this.renderDetail();
  }

  private renderDetail(): void {
    const service = this.selected();
    this.detailEmpty.textContent = this.services.length ? t("detail.empty") : "";
    this.detail.render(service ?? null, service ? this.pending.get(service.id) : undefined);
  }

  // ── Selection, filters, modes ────────────────────────────────────────────

  private selected(): ServiceSnapshot | undefined {
    return this.services.find((service) => service.id === this.selectedId);
  }

  private withSelected(run: (service: ServiceSnapshot) => void): void {
    const service = this.selected();
    if (service) run(service);
  }

  /**
   * `reveal` switches a narrow layout to the detail view (a deliberate pick, not arrow-key browsing);
   * `reload` re-renders logs and tabs even when the id did not change (a new project's snapshot).
   */
  private select(serviceId: string, options: { reveal?: boolean; reload?: boolean } = {}): void {
    const service = this.services.find((item) => item.id === serviceId);
    if (!service) return;
    const changed = options.reload ?? serviceId !== this.selectedId;
    this.selectedId = serviceId;
    if (this.loadedProjectId) {
      this.persist({ selectedServices: { ...this.uiState.selectedServices, [this.loadedProjectId]: serviceId } });
    }
    this.renderAll();
    this.renderDetail();
    if (changed) {
      this.logView.setLines(service.logs);
      this.detail.setGithubStatus(this.github.status(serviceId));
      this.setTab(this.detail.currentTab, false);
    }
    if (options.reveal === false) return;
    this.work.dataset.view = "detail";
    if (this.listPane.offsetParent === null) this.detail.focusHeading();
  }

  private navigateTo(serviceId: string): void {
    this.select(serviceId, { reveal: false });
    this.list.focus(serviceId);
  }

  private moveSelection(offset: number): void {
    const visible = this.visibleServices();
    if (!visible.length) return;
    const index = visible.findIndex((service) => service.id === this.selectedId);
    const next = visible[Math.min(Math.max(index + offset, 0), visible.length - 1)];
    if (next) this.navigateTo(next.id);
  }

  private setFilter(filter: StatusFilter): void {
    this.filter = filter;
    this.renderAll();
  }

  private clearFilters(): void {
    this.filter = "all";
    this.search = "";
    this.searchInput.value = "";
    this.renderAll();
    this.searchInput.focus();
  }

  /** `focus` moves keyboard focus into the terminal; only when the user opened the tab. */
  private setTab(tab: DetailTab, focus = true): void {
    this.detail.setTab(tab);
    if (tab === "logs") this.logView.reveal();
    const serviceId = this.selectedId;
    if (!serviceId) return;
    if (tab === "terminal") this.terminals.ensure(serviceId, this.detail.terminalHost(serviceId), focus);
    this.github.show(serviceId, tab === "github");
  }

  private setFocusMode(enabled: boolean): void {
    this.focusMode = enabled;
    this.shell.dataset.focus = String(enabled);
    this.detail.setFocusMode(enabled);
  }

  private setDensity(density: Density): void {
    this.shell.dataset.density = density;
    this.persist({ density });
  }

  /** The theme stylesheet keys off `data-theme`; "system" resolves through the OS preference. */
  private applyAppearance(appearance: Appearance): void {
    const theme = appearance === "system" ? (this.systemDark.matches ? "dark" : "light") : appearance;
    document.documentElement.dataset.theme = theme;
    this.terminals.refreshTheme();
  }

  private setAppearance(appearance: Appearance): void {
    this.persist({ appearance });
    this.applyAppearance(appearance);
  }

  // ── Actions ──────────────────────────────────────────────────────────────

  private toggleService(serviceId: string): void {
    const service = this.services.find((item) => item.id === serviceId);
    if (service) this.runAction(serviceId, isActive(service.state) ? "stop" : "start");
  }

  /** Marks the service busy for as long as the request runs; the backend's events carry the outcome. */
  private runAction(
    serviceId: string,
    action: PendingAction,
    debug: { nextTarget?: NextDebugTarget; browser?: DebugBrowser } = {},
  ): void {
    if (this.pending.has(serviceId)) return;
    const service = this.services.find((item) => item.id === serviceId);
    const ref = this.ref(serviceId);
    const request =
      action === "debug" ? this.request("service.debug", { ...ref, ...debug })
      : action === "start" ? this.request("service.start", ref)
      : action === "stop" ? this.request("service.stop", ref)
      : this.request("service.restart", ref);
    this.pending.set(serviceId, action);
    this.refreshService(serviceId);
    void request
      .catch((error: unknown) => this.showError(service?.name, error))
      .finally(() => {
        this.pending.delete(serviceId);
        this.refreshService(serviceId);
      });
  }

  private stopAll(): void {
    for (const service of this.services) {
      if (isActive(service.state)) this.runAction(service.id, "stop");
    }
  }

  private unhide(cwd: string, projectId = this.loadedProjectId): void {
    if (projectId) this.fire("project.unhide", { projectId, cwd }, t("error.showService"));
  }

  private hideService(service: ServiceSnapshot): void {
    this.terminals.dispose(service.id);
    this.detail.removeTerminalHost(service.id);
    const ref = this.ref(service.id);
    void this.request("service.hide", ref).then(
      () =>
        this.toasts.show("info", t("toast.hidden", { name: service.name }), {
          label: t("action.undo"),
          onSelect: () => this.unhide(service.cwd, ref.projectId),
        }),
      (error: unknown) => this.showError(t("error.hideService"), error),
    );
  }

  private async removeManualService(service: ServiceSnapshot): Promise<void> {
    const confirmed = await confirmDialog({
      title: t("service.removeTitle", { name: service.name }),
      message: t("service.removeMessage"),
      confirmLabel: t("service.removeConfirm"),
      danger: true,
    });
    if (!confirmed) return;
    this.terminals.dispose(service.id);
    this.detail.removeTerminalHost(service.id);
    this.fire("service.removeManual", this.ref(service.id), t("error.removeService"));
  }

  private async renameService(service: ServiceSnapshot): Promise<void> {
    const name = await promptDialog({
      title: t("rename.title"),
      label: t("rename.label"),
      value: service.name,
      placeholder: service.detectedName,
      hint: t("rename.hint", { name: service.detectedName }),
      confirmLabel: t("rename.confirm"),
    });
    if (name === null || name === service.name) return;
    this.fire("service.rename", { ...this.ref(service.id), name }, t("error.rename"));
  }

  private saveActions(serviceId: string, payload: SaveActionsPayload): void {
    void this.request("service.saveActions", { ...this.ref(serviceId), ...payload }).then(
      () => this.toasts.show("success", t("toast.actionsSaved")),
      (error: unknown) => this.showError(t("error.saveActions"), error),
    );
  }

  private async openDevTools(serviceId: string): Promise<void> {
    try {
      const inspector = await this.request("debug.inspector", this.ref(serviceId));
      if (this.options.host.openDevTools) await this.options.host.openDevTools(inspector);
      else if (inspector.devtoolsUrl) await this.options.host.openUrl(inspector.devtoolsUrl);
    } catch (error) {
      this.showError(t("error.devtools"), error);
    }
  }

  private handleDetailCommand(command: DetailCommand): void {
    const service = this.selected();
    if (!service) return;
    switch (command.kind) {
      case "start":
      case "stop":
      case "restart":
        this.runAction(service.id, command.kind);
        return;
      case "debug":
        this.runAction(service.id, "debug", { nextTarget: command.nextTarget, browser: command.browser });
        return;
      case "devtools":
        void this.openDevTools(service.id);
        return;
      case "env":
        if (this.capabilities.envEditor === "native") this.fire("service.openEnv", this.ref(service.id), t("error.openEnv"));
        else
          void this.envModal.open({
            serviceId: service.id,
            serviceName: service.name,
            running: isActive(service.state),
            trigger: command.trigger,
          });
        return;
      case "custom":
        this.setTab("terminal");
        this.fire("service.runCustomAction", { ...this.ref(service.id), actionId: command.actionId }, t("error.runAction"));
        return;
      case "openUrl":
        void this.options.host.openUrl(command.url).catch((error: unknown) => this.showError(t("error.openUrl"), error));
        return;
      case "tab":
        this.setTab(command.tab);
        return;
      case "back":
        this.work.dataset.view = "list";
        this.list.focus(service.id);
        return;
      case "focus":
        this.setFocusMode(!this.focusMode);
        return;
    }
  }

  // ── Menus & header ───────────────────────────────────────────────────────

  private projectMenuItems(): MenuItem[] {
    const items: MenuItem[] = [];
    if (this.activeProjectId) {
      items.push({ key: "addService", label: t("menu.addService"), onSelect: () => void this.addManualService() });
    }
    if (this.services.some((service) => isActive(service.state))) {
      items.push({ key: "stopAll", label: t("menu.stopAll"), onSelect: () => this.stopAll() });
    }
    items.push({
      key: "density",
      label: t("menu.compact"),
      checked: this.shell.dataset.density === "compact",
      onSelect: () => this.setDensity(this.shell.dataset.density === "compact" ? "comfortable" : "compact"),
    });
    if (this.options.host.supportsAppearance) {
      const current = this.uiState.appearance ?? "system";
      const themes: Array<{ appearance: Appearance; label: string }> = [
        { appearance: "system", label: t("menu.themeSystem") },
        { appearance: "light", label: t("menu.themeLight") },
        { appearance: "dark", label: t("menu.themeDark") },
      ];
      themes.forEach(({ appearance, label }, index) =>
        items.push({
          key: `theme-${appearance}`,
          label,
          radio: true,
          checked: appearance === current,
          separated: index === 0,
          onSelect: () => this.setAppearance(appearance),
        }),
      );
    }
    if (this.capabilities.mcpInstaller) {
      items.push({
        key: "mcp",
        label: t("menu.mcp"),
        onSelect: () => void this.mcpModal.open(byId<HTMLButtonElement>("btnProjectMenu")),
      });
    }
    if (this.capabilities.multiProject && this.activeProjectId) {
      items.push({
        key: "removeProject",
        label: t("menu.removeProject"),
        danger: true,
        separated: true,
        onSelect: () => void this.removeActiveProject(),
      });
    }
    return items;
  }

  private serviceMenuItems(): MenuItem[] {
    const service = this.selected();
    if (!service) return [];
    const trigger = byId<HTMLButtonElement>("btnServiceMenu");
    return [
      { key: "rename", label: t("menu.rename"), onSelect: () => void this.renameService(service) },
      { key: "actions", label: t("menu.actions"), onSelect: () => this.actionsModal.open(service, trigger) },
      {
        key: "clear",
        label: t("menu.clearLogs"),
        onSelect: () => this.fire("service.clearLogs", this.ref(service.id), t("error.clearLogs")),
      },
      service.source === "manual"
        ? {
            key: "remove",
            label: t("menu.removeService"),
            danger: true,
            separated: true,
            onSelect: () => void this.removeManualService(service),
          }
        : { key: "hide", label: t("menu.hide"), separated: true, onSelect: () => this.hideService(service) },
    ];
  }

  private bindHeader(): void {
    const { host } = this.options;
    byId<HTMLButtonElement>("btnAddProject").addEventListener("click", () => void this.addProject(() => host.pickFolder()));
    const addWorkspace = byId<HTMLButtonElement>("btnAddWorkspace");
    const { pickWorkspaceFile } = host;
    addWorkspace.hidden = !pickWorkspaceFile;
    if (pickWorkspaceFile) {
      addWorkspace.addEventListener("click", () => void this.addProject(() => pickWorkspaceFile.call(host)));
    }
    this.searchInput.addEventListener("input", () => {
      this.search = this.searchInput.value.trim();
      this.renderAll();
    });
    this.searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.searchInput.value) {
        event.preventDefault();
        event.stopPropagation();
        this.clearFilters();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        const first = this.visibleServices()[0];
        if (first) this.navigateTo(first.id);
      }
    });
  }

  private bindShortcuts(): void {
    document.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector("dialog[open]") || isTypingTarget(event.target)) return;
      if (event.target instanceof Element && event.target.closest(".terminal-hosts, .menu")) return;
      switch (event.key) {
        case "/":
          this.searchInput.focus();
          break;
        case "j":
          this.moveSelection(1);
          break;
        case "k":
          this.moveSelection(-1);
          break;
        case "f":
          if (!this.selectedId) return;
          this.setFocusMode(!this.focusMode);
          break;
        case "Escape":
          if (!this.focusMode) return;
          this.setFocusMode(false);
          break;
        default:
          return;
      }
      event.preventDefault();
    });
  }

  // ── Backend events ───────────────────────────────────────────────────────

  private updateService(serviceId: string, patch: (service: ServiceSnapshot) => ServiceSnapshot): ServiceSnapshot | undefined {
    const index = this.services.findIndex((service) => service.id === serviceId);
    if (index < 0) return undefined;
    const updated = patch(this.services[index]);
    this.services = this.services.map((service, position) => (position === index ? updated : service));
    return updated;
  }

  private handleEvent(event: PanelEvent): void {
    if (event.event === "projects.changed") {
      const previous = this.activeProjectId;
      this.setProjects(event.payload.projects);
      if (this.activeProjectId !== previous) void this.loadActiveProject();
      return;
    }
    if (event.event === "project.snapshot") {
      if (event.payload.projectId === this.activeProjectId) this.renderSnapshot(event.payload);
      return;
    }
    if (event.payload.projectId !== this.loadedProjectId) return;

    switch (event.event) {
      case "service.updated": {
        const incoming = event.payload.service;
        this.updateService(incoming.id, (service) => ({ ...incoming, logs: service.logs }));
        this.renderAll();
        if (incoming.id === this.selectedId) this.renderDetail();
        return;
      }
      case "service.state": {
        const { serviceId, state } = event.payload;
        this.updateService(serviceId, (service) => ({
          ...service,
          state,
          usage: isActive(state) ? service.usage : undefined,
        }));
        this.renderAll();
        if (serviceId === this.selectedId) this.renderDetail();
        return;
      }
      case "service.usage": {
        const { serviceId, usage } = event.payload;
        this.updateService(serviceId, (service) => ({ ...service, usage }));
        this.refreshService(serviceId);
        return;
      }
      case "service.logs": {
        const { serviceId, lines } = event.payload;
        this.updateService(serviceId, (service) => ({ ...service, logs: [...service.logs, ...lines].slice(-MAX_LOG_LINES) }));
        if (serviceId === this.selectedId) this.logView.append(lines);
        return;
      }
      case "service.logsCleared": {
        const { serviceId } = event.payload;
        this.updateService(serviceId, (service) => ({ ...service, logs: [] }));
        if (serviceId === this.selectedId) this.logView.clear();
        return;
      }
      case "terminal.data":
        this.terminals.write(event.payload.serviceId, event.payload.data);
        return;
      case "terminal.exit": {
        const { serviceId, exitCode } = event.payload;
        this.terminals.write(serviceId, `\r\n${t("terminal.exited", { code: exitCode })}\r\n`);
        this.terminals.markExited(serviceId);
        return;
      }
      case "github.updated":
        this.github.set(event.payload.serviceId, event.payload.github);
        return;
    }
  }
}
