import { EventEmitter } from "node:events";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  DEBUG_PORT_PLACEHOLDER,
  describeDefaultDebugCommand,
  describeDefaultStartCommand,
  resolveDebugSpawnPlan,
} from "./debugSpawn";
import { readEnvFile, writeEnvFile } from "./envFile";
import {
  loadGithubActions,
  loadGithubJobLogs,
  type GithubActionsSnapshot,
} from "./githubActions";
import {
  emptyPanelConfig,
  loadPanelConfig,
  normalizeServiceCwd,
  savePanelConfig,
  type PanelConfig,
} from "./panelConfig";
import { ProcessManager, type StartOptions } from "./processManager";
import { resolveDebugPort } from "./ports";
import type { HiddenServiceInfo } from "./protocol";
import {
  createServiceFromDirectory,
  discoverServices,
  ensureUniqueIds,
  nextDebugPort,
  resolveEnvFilePath,
  type ProjectRoots,
} from "./serviceDiscovery";
import { compactServiceOverride, parseBuiltinOverrides, parseCustomActions } from "./serviceOverrides";
import type { DebugOptions, ServiceConfig, ServiceOverride } from "./types";

type OrchestratorEvents = {
  servicesChanged: [];
  serviceUpdated: [serviceId: string];
};

/** Services of one project (a folder or a multi-root workspace), without any editor dependency. */
export class ProjectOrchestrator extends EventEmitter<OrchestratorEvents> {
  readonly processManager = new ProcessManager();

  private services: ServiceConfig[] = [];
  private discoveredAll: ServiceConfig[] = [];
  private config: PanelConfig = emptyPanelConfig();
  private readonly lastDebugOptions = new Map<string, DebugOptions>();
  private readonly githubCache = new Map<string, GithubActionsSnapshot>();

  constructor(private projectRoots: ProjectRoots) {
    super();
  }

  get roots(): ProjectRoots {
    return this.projectRoots;
  }

  /** Folder holding `.devpanel/config.json`. */
  get configRoot(): string {
    return this.projectRoots.roots[0];
  }

  /** Call `reload()` afterwards to rediscover services. */
  setRoots(roots: ProjectRoots): void {
    this.projectRoots = roots;
  }

  async reload(): Promise<void> {
    this.config = await loadPanelConfig(this.configRoot);
    this.discoveredAll = await discoverServices(this.roots);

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
      const service = await createServiceFromDirectory(this.roots, normalized, port, "manual");
      if (!service) {
        continue;
      }
      manualServices.push(service);
      knownCwds.add(normalized);
      port += 1;
    }

    this.services = ensureUniqueIds([...visibleDiscovered, ...manualServices]).map((service) =>
      this.withOverride(service),
    );
    const visibleIds = new Set(this.services.map((service) => service.id));
    for (const cachedId of [...this.githubCache.keys()]) {
      if (!visibleIds.has(cachedId)) {
        this.githubCache.delete(cachedId);
      }
    }
    this.emit("servicesChanged");
  }

  listServices(): ServiceConfig[] {
    return this.services;
  }

  getService(serviceId: string): ServiceConfig {
    const service = this.services.find((item) => item.id === serviceId);
    if (!service) {
      throw new Error(`Unknown service: ${serviceId}`);
    }
    return service;
  }

  listHiddenServices(): HiddenServiceInfo[] {
    const hidden = new Set(this.config.hiddenCwds.map(normalizeServiceCwd));
    return this.discoveredAll
      .filter((service) => hidden.has(normalizeServiceCwd(service.cwd)))
      .map((service) => ({
        cwd: normalizeServiceCwd(service.cwd),
        name: this.withOverride(service).name,
      }));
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
      await savePanelConfig(this.configRoot, this.config);
    }
    await this.reload();
  }

  async unhideService(cwd: string): Promise<void> {
    const normalized = normalizeServiceCwd(cwd);
    this.config.hiddenCwds = this.config.hiddenCwds.filter(
      (entry) => normalizeServiceCwd(entry) !== normalized,
    );
    await savePanelConfig(this.configRoot, this.config);
    await this.reload();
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
    await savePanelConfig(this.configRoot, this.config);
    await this.reload();
  }

  async addManualService(folder: string): Promise<void> {
    const cwd = normalizeServiceCwd(folder);
    const probe = await createServiceFromDirectory(
      this.roots,
      cwd,
      nextDebugPort(this.services),
      "manual",
    );
    if (!probe) {
      throw new Error("Folder must contain a package.json with at least one script");
    }

    const alreadyVisible = this.services.some(
      (service) => normalizeServiceCwd(service.cwd) === cwd,
    );
    if (alreadyVisible) {
      throw new Error(`Service already listed: ${probe.name}`);
    }

    if (this.config.hiddenCwds.includes(cwd)) {
      await this.unhideService(cwd);
      return;
    }

    if (!this.config.extraCwds.includes(cwd)) {
      this.config.extraCwds.push(cwd);
      await savePanelConfig(this.configRoot, this.config);
    }
    await this.reload();
  }

  async renameService(serviceId: string, name: string): Promise<void> {
    const service = this.getService(serviceId);
    await this.saveOverride(service, { ...service.override, name });
  }

  async saveServiceActions(
    serviceId: string,
    builtins: unknown,
    customActions: unknown,
  ): Promise<void> {
    const service = this.getService(serviceId);
    await this.saveOverride(service, {
      name: service.override?.name,
      builtins: parseBuiltinOverrides(builtins),
      customActions: parseCustomActions(customActions),
    });
  }

  getCustomActionCommand(serviceId: string, actionId: string): string {
    const action = this.getService(serviceId).override?.customActions?.find(
      (customAction) => customAction.id === actionId,
    );
    if (!action) {
      throw new Error(`Unknown action: ${actionId}`);
    }
    return action.command;
  }

  envFilePath(serviceId: string): string {
    const service = this.getService(serviceId);
    if (!service.envFile) {
      throw new Error("Selected service has no env file path");
    }
    return resolveEnvFilePath(service.cwd, service.envFile);
  }

  async readEnv(serviceId: string): Promise<{ path: string; content: string }> {
    const envPath = this.envFilePath(serviceId);
    return { path: envPath, content: await readEnvFile(envPath) };
  }

  async writeEnv(serviceId: string, content: string): Promise<void> {
    const envPath = this.envFilePath(serviceId);
    await fs.mkdir(path.dirname(envPath), { recursive: true });
    await writeEnvFile(envPath, content);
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
    return loadGithubJobLogs(this.getService(serviceId).cwd, runId, jobId);
  }

  async start(serviceId: string): Promise<void> {
    const service = this.getService(serviceId);
    await this.processManager.start(service, this.startOptions(service));
  }

  async stop(serviceId: string): Promise<void> {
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

  async debug(serviceId: string, options: DebugOptions = {}): Promise<void> {
    this.lastDebugOptions.set(serviceId, options);
    await this.launchDebug(this.getService(serviceId), options);
  }

  /** Hosts with a debugger (the editor extension) override this to attach after spawning. */
  protected async launchDebug(service: ServiceConfig, _options: DebugOptions): Promise<void> {
    await this.startDebugProcess(service);
  }

  async stopAll(): Promise<void> {
    await Promise.all(this.services.map((service) => this.stop(service.id)));
  }

  async dispose(): Promise<void> {
    await this.processManager.stopAll();
  }

  /** Spawns the service with the inspector enabled and returns the chosen port. */
  protected async startDebugProcess(service: ServiceConfig): Promise<number> {
    if (this.processManager.getState(service.id).status !== "stopped") {
      throw new Error(`Stop "${service.name}" before starting debug`);
    }
    const debugPort = await resolveDebugPort(service, this.collectUsedDebugPorts());
    await this.processManager.start(service, await this.debugStartOptions(service, debugPort));
    return debugPort;
  }

  protected startOptions(service: ServiceConfig): StartOptions {
    const commandLine = service.override?.builtins?.start?.command;
    return commandLine ? { commandLine } : {};
  }

  private collectUsedDebugPorts(): Set<number> {
    const used = new Set<number>();
    for (const service of this.services) {
      const debugPort = this.processManager.getState(service.id).debugPort;
      if (debugPort) {
        used.add(debugPort);
      }
    }
    return used;
  }

  private async debugStartOptions(service: ServiceConfig, debugPort: number): Promise<StartOptions> {
    const debugMode = service.debug?.mode ?? "inspect";
    const custom = service.override?.builtins?.debug?.command;
    if (custom) {
      const usesPlaceholder = custom.includes(DEBUG_PORT_PLACEHOLDER);
      return {
        debug: true,
        debugPort,
        debugMode,
        injectNodeOptions: !usesPlaceholder,
        commandLine: custom.split(DEBUG_PORT_PLACEHOLDER).join(String(debugPort)),
      };
    }
    const plan = await resolveDebugSpawnPlan(service, debugPort);
    return {
      debug: true,
      debugPort,
      debugMode,
      injectNodeOptions: plan.injectNodeOptions,
      commandOverride: plan.command,
      argsOverride: plan.args,
    };
  }

  private withOverride(service: ServiceConfig): ServiceConfig {
    const detectedName = service.detectedName ?? service.name;
    const override = this.config.services[normalizeServiceCwd(service.cwd)];
    return { ...service, detectedName, name: override?.name ?? detectedName, override };
  }

  private async saveOverride(service: ServiceConfig, override: ServiceOverride): Promise<void> {
    const cwd = normalizeServiceCwd(service.cwd);
    const compacted = compactServiceOverride(override, {
      name: service.detectedName,
      commands: {
        start: describeDefaultStartCommand(service),
        debug: await describeDefaultDebugCommand(service),
      },
    });
    const services = { ...this.config.services };
    if (compacted) {
      services[cwd] = compacted;
    } else {
      delete services[cwd];
    }
    this.config.services = services;
    await savePanelConfig(this.configRoot, this.config);

    this.services = this.services.map((item) => this.withOverride(item));
    this.emit("serviceUpdated", service.id);
  }
}
