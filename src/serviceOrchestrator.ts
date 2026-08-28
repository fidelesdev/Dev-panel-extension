import * as vscode from "vscode";
import {
  DebugController,
  waitForDebugPort,
  waitForHttpUrl,
} from "./debugController";
import { resolveDebugSpawnPlan } from "./debugSpawn";
import { DevPanelView } from "./devPanelView";
import {
  loadPanelConfig,
  normalizeServiceCwd,
  savePanelConfig,
  type PanelConfig,
} from "./panelConfig";
import { ProcessManager } from "./processManager";
import {
  createServiceFromDirectory,
  discoverServices,
  nextDebugPort,
} from "./serviceDiscovery";
import {
  loadGithubActions,
  loadGithubJobLogs,
  type GithubActionsSnapshot,
} from "./githubActions";
import { ServicesTreeProvider, ServiceTreeItem } from "./servicesTreeProvider";
import type { DebugOptions, ServiceConfig } from "./types";

export type HiddenServiceInfo = {
  cwd: string;
  name: string;
};

export class ServiceOrchestrator {
  readonly processManager = new ProcessManager();
  readonly debugController = new DebugController(this.processManager);
  readonly treeProvider = new ServicesTreeProvider(this.processManager);

  private services: ServiceConfig[] = [];
  private discoveredAll: ServiceConfig[] = [];
  private config: PanelConfig = { hiddenCwds: [], extraCwds: [] };
  private readonly lastDebugOptions = new Map<string, DebugOptions>();
  private readonly githubCache = new Map<string, GithubActionsSnapshot>();

  constructor() {
    this.processManager.on("stateChanged", () => {
      this.treeProvider.refresh();
    });
  }

  async reloadServices(): Promise<void> {
    this.config = await loadPanelConfig();
    this.discoveredAll = await discoverServices();

    const hidden = new Set(this.config.hiddenCwds.map(normalizeServiceCwd));
    const visibleDiscovered = this.discoveredAll.filter(
      (service) => !hidden.has(normalizeServiceCwd(service.cwd)),
    );

    const knownCwds = new Set(visibleDiscovered.map((service) => normalizeServiceCwd(service.cwd)));
    const manualServices: ServiceConfig[] = [];
    let port = nextDebugPort(visibleDiscovered);

    for (const extraCwd of this.config.extraCwds) {
      const normalized = normalizeServiceCwd(extraCwd);
      if (knownCwds.has(normalized)) {
        continue;
      }
      const service = await createServiceFromDirectory(normalized, port, "manual");
      if (!service) {
        continue;
      }
      manualServices.push(service);
      knownCwds.add(normalized);
      port += 1;
    }

    this.services = ensureUniqueIds([...visibleDiscovered, ...manualServices]);
    const visibleIds = new Set(this.services.map((service) => service.id));
    for (const cachedId of [...this.githubCache.keys()]) {
      if (!visibleIds.has(cachedId)) {
        this.githubCache.delete(cachedId);
      }
    }
    this.treeProvider.setServices(this.services);
    DevPanelView.current?.refresh();
  }

  listServices(): ServiceConfig[] {
    return this.services;
  }

  getGithubSnapshot(serviceId: string): GithubActionsSnapshot | undefined {
    return this.githubCache.get(serviceId);
  }

  async refreshGithub(serviceId: string): Promise<GithubActionsSnapshot> {
    const service = this.getService(serviceId);
    const snapshot = await loadGithubActions(service.cwd);
    this.githubCache.set(serviceId, snapshot);
    return snapshot;
  }

  async loadGithubJobLogs(serviceId: string, runId: number, jobId: number): Promise<string> {
    const service = this.getService(serviceId);
    return loadGithubJobLogs(service.cwd, runId, jobId);
  }

  listHiddenServices(): HiddenServiceInfo[] {
    const hidden = new Set(this.config.hiddenCwds.map(normalizeServiceCwd));
    return this.discoveredAll
      .filter((service) => hidden.has(normalizeServiceCwd(service.cwd)))
      .map((service) => ({
        cwd: normalizeServiceCwd(service.cwd),
        name: service.name,
      }));
  }

  getService(serviceId: string): ServiceConfig {
    const service = this.services.find((item) => item.id === serviceId);
    if (!service) {
      throw new Error(`Unknown service: ${serviceId}`);
    }
    return service;
  }

  resolveServiceId(target?: string | ServiceTreeItem | vscode.TreeItem): string {
    if (typeof target === "string") {
      return target;
    }
    if (target && typeof target === "object") {
      const treeItem = target as ServiceTreeItem;
      if (treeItem.service?.id) {
        return treeItem.service.id;
      }
      if (typeof treeItem.id === "string" && this.treeProvider.findService(treeItem.id)) {
        return treeItem.id;
      }
    }
    const selected = this.treeProvider.getServices();
    if (selected.length === 1) {
      return selected[0].id;
    }
    throw new Error("Select a service in the DevPanel view");
  }

  async hideService(serviceId: string): Promise<void> {
    const service = this.getService(serviceId);
    if (service.source === "manual") {
      throw new Error("Use remove for manually added services");
    }
    const cwd = normalizeServiceCwd(service.cwd);
    if (this.processManager.getState(serviceId).status !== "stopped") {
      await this.stop(serviceId);
    }
    if (!this.config.hiddenCwds.includes(cwd)) {
      this.config.hiddenCwds.push(cwd);
      await savePanelConfig(this.config);
    }
    await this.reloadServices();
  }

  async unhideService(cwd: string): Promise<void> {
    const normalized = normalizeServiceCwd(cwd);
    this.config.hiddenCwds = this.config.hiddenCwds.filter(
      (entry) => normalizeServiceCwd(entry) !== normalized,
    );
    await savePanelConfig(this.config);
    await this.reloadServices();
  }

  async removeManualService(serviceId: string): Promise<void> {
    const service = this.getService(serviceId);
    if (service.source !== "manual") {
      throw new Error("Only manually added services can be removed");
    }
    const cwd = normalizeServiceCwd(service.cwd);
    if (this.processManager.getState(serviceId).status !== "stopped") {
      await this.stop(serviceId);
    }
    this.config.extraCwds = this.config.extraCwds.filter(
      (entry) => normalizeServiceCwd(entry) !== cwd,
    );
    await savePanelConfig(this.config);
    await this.reloadServices();
  }

  async addServiceFromFolder(): Promise<void> {
    const selected = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: "Add as DevPanel service",
      title: "Select a folder with package.json",
    });
    const folder = selected?.[0];
    if (!folder) {
      return;
    }

    const cwd = normalizeServiceCwd(folder.fsPath);
    const probe = await createServiceFromDirectory(cwd, nextDebugPort(this.services), "manual");
    if (!probe) {
      throw new Error("Folder must contain a package.json with at least one script");
    }

    const alreadyVisible = this.services.some(
      (service) => normalizeServiceCwd(service.cwd) === cwd,
    );
    if (alreadyVisible) {
      throw new Error(`Service already listed: ${probe.name}`);
    }

    // If it was hidden, unhide instead of duplicating as manual
    if (this.config.hiddenCwds.includes(cwd)) {
      await this.unhideService(cwd);
      return;
    }

    if (!this.config.extraCwds.includes(cwd)) {
      this.config.extraCwds.push(cwd);
      await savePanelConfig(this.config);
    }
    await this.reloadServices();
    void vscode.window.showInformationMessage(`Added service: ${probe.name}`);
  }

  async start(serviceId: string): Promise<void> {
    const service = this.getService(serviceId);
    await this.processManager.start(service);
  }

  async stop(serviceId: string): Promise<void> {
    await this.debugController.stopDebugging(serviceId);
    await this.processManager.stop(serviceId);
  }

  async restart(serviceId: string): Promise<void> {
    const wasDebugging = this.processManager.getState(serviceId).status === "debugging";
    const options = this.lastDebugOptions.get(serviceId);
    await this.stop(serviceId);
    if (wasDebugging) {
      await this.debug(serviceId, options);
      return;
    }
    await this.start(serviceId);
  }

  async startAll(): Promise<void> {
    for (const service of this.services) {
      if (this.processManager.getState(service.id).status === "stopped") {
        await this.start(service.id);
      }
    }
  }

  async stopAll(): Promise<void> {
    await Promise.all(this.services.map((service) => this.stop(service.id)));
  }

  async debug(serviceId: string, options: DebugOptions = {}): Promise<void> {
    const service = this.getService(serviceId);
    this.lastDebugOptions.set(serviceId, options);

    if (service.kind === "next") {
      await this.debugNext(service, options);
      return;
    }

    await this.debugServerOnly(service);
  }

  private async debugNext(service: ServiceConfig, options: DebugOptions): Promise<void> {
    const target = options.nextTarget ?? "server";
    const browser = options.browser ?? "chrome";
    const appUrl = service.appUrl ?? "http://localhost:3000";

    if (target === "client") {
      await this.debugNextClient(service, browser, appUrl);
      return;
    }

    if (target === "full") {
      await this.debugNextFull(service, browser, appUrl);
      return;
    }

    await this.debugServerOnly(service);
  }

  private async debugNextClient(
    service: ServiceConfig,
    browser: NonNullable<DebugOptions["browser"]>,
    appUrl: string,
  ): Promise<void> {
    const state = this.processManager.getState(service.id);
    if (state.status === "stopped") {
      await this.processManager.start(service, { debug: true });
    } else if (state.status === "debugging") {
      throw new Error(`Stop "${service.name}" before starting a new debug session`);
    }

    try {
      await waitForHttpUrl(appUrl);
      await this.debugController.startBrowserDebugging(service, browser, appUrl);
    } catch (error) {
      if (state.status === "stopped") {
        await this.stop(service.id);
      } else {
        await this.debugController.stopDebugging(service.id);
      }
      throw error;
    }
  }

  private async debugNextFull(
    service: ServiceConfig,
    browser: NonNullable<DebugOptions["browser"]>,
    appUrl: string,
  ): Promise<void> {
    const state = this.processManager.getState(service.id);
    if (state.status !== "stopped") {
      throw new Error(`Stop "${service.name}" before starting debug`);
    }

    const usedPorts = this.debugController.collectUsedPorts(this.services);
    const debugPort = await this.debugController.resolveDebugPort(service, usedPorts);
    const plan = await resolveDebugSpawnPlan(service, debugPort);

    await this.processManager.start(service, {
      debug: true,
      debugPort,
      debugMode: service.debug?.mode ?? "inspect",
      injectNodeOptions: plan.injectNodeOptions,
      commandOverride: plan.command,
      argsOverride: plan.args,
    });

    try {
      await waitForDebugPort(debugPort);
      await this.debugController.startNodeAttach(service, debugPort);
      await waitForHttpUrl(appUrl);
      await this.debugController.startBrowserDebugging(service, browser, appUrl);
    } catch (error) {
      await this.stop(service.id);
      throw error;
    }
  }

  private async debugServerOnly(service: ServiceConfig): Promise<void> {
    const state = this.processManager.getState(service.id);
    if (state.status !== "stopped") {
      throw new Error(`Stop "${service.name}" before starting debug`);
    }

    const usedPorts = this.debugController.collectUsedPorts(this.services);
    const debugPort = await this.debugController.resolveDebugPort(service, usedPorts);
    const debugMode = service.debug?.mode ?? "inspect";
    const plan = await resolveDebugSpawnPlan(service, debugPort);

    await this.processManager.start(service, {
      debug: true,
      debugPort,
      debugMode,
      injectNodeOptions: plan.injectNodeOptions,
      commandOverride: plan.command,
      argsOverride: plan.args,
    });

    try {
      await waitForDebugPort(debugPort);
      await this.debugController.startNodeAttach(service, debugPort);
    } catch (error) {
      await this.processManager.stop(service.id);
      throw error;
    }
  }

  async dispose(): Promise<void> {
    const ids = this.services.map((service) => service.id);
    await Promise.all(ids.map((serviceId) => this.debugController.stopDebugging(serviceId)));
    await this.processManager.stopAll();
  }

  openPanel(context: vscode.ExtensionContext): void {
    DevPanelView.show(context, this.processManager, {
      start: (id) => this.start(id),
      stop: (id) => this.stop(id),
      restart: (id) => this.restart(id),
      debug: (id, options) => this.debug(id, options),
      listServices: () => this.listServices(),
      listHiddenServices: () => this.listHiddenServices(),
      getState: (id) => this.processManager.getState(id),
      hideService: (id) => this.hideService(id),
      unhideService: (cwd) => this.unhideService(cwd),
      removeManualService: (id) => this.removeManualService(id),
      addServiceFromFolder: () => this.addServiceFromFolder(),
      getGithubSnapshot: (id) => this.getGithubSnapshot(id),
      refreshGithub: (id) => this.refreshGithub(id),
      loadGithubJobLogs: (id, runId, jobId) => this.loadGithubJobLogs(id, runId, jobId),
    });
  }
}

function ensureUniqueIds(services: ServiceConfig[]): ServiceConfig[] {
  const seen = new Map<string, number>();
  return services.map((service) => {
    const count = seen.get(service.id) ?? 0;
    seen.set(service.id, count + 1);
    if (count === 0) {
      return service;
    }
    return {
      ...service,
      id: `${service.id}-${count + 1}`,
    };
  });
}
