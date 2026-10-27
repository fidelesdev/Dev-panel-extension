import { describeDefaultDebugCommand, describeDefaultStartCommand } from "./debugSpawn";
import { fetchInspectorInfo } from "./inspector";
import type { LogLine } from "./processManager";
import type { ProjectOrchestrator } from "./projectOrchestrator";
import {
  isMethod,
  parseParams,
  type Capabilities,
  type Method,
  type MethodHandler,
  type MethodHandlers,
  type MethodResult,
  type PanelEvent,
  type ProjectInfo,
  type ProjectSnapshot,
  type ServiceSnapshot,
} from "./protocol";
import { ServiceTerminalManager } from "./serviceTerminalManager";
import {
  BUILTIN_ACTION_IDS,
  DEFAULT_BUILTIN_COLORS,
  type ActionColor,
  type BuiltinActionId,
  type ServiceConfig,
  type ResourceUsage,
  type ServiceRuntimeState,
} from "./types";

const BATCH_INTERVAL_MS = 30;

export type PanelBackendOptions = {
  capabilities: Capabilities;
  emit: (event: PanelEvent) => void;
  /** Host-specific methods (projects.*, host.*, service.openEnv) or overrides of core ones. */
  handlers?: MethodHandlers;
};

type BackendProject = {
  info: ProjectInfo;
  orchestrator: ProjectOrchestrator;
  terminals: ServiceTerminalManager;
  detach: () => void;
};

/** Implements the panel protocol for any number of projects; transport-agnostic. */
export class PanelBackend {
  private readonly projects = new Map<string, BackendProject>();
  private readonly handlers: MethodHandlers;
  private readonly batcher: EventBatcher;

  constructor(private readonly options: PanelBackendOptions) {
    this.batcher = new EventBatcher(options.emit);
    this.handlers = { ...this.coreHandlers(), ...options.handlers };
  }

  listProjects(): ProjectInfo[] {
    return [...this.projects.values()].map(({ info, orchestrator }) => {
      const services = orchestrator.listServices();
      const activeCount = services.filter(
        (service) => orchestrator.processManager.getState(service.id).status !== "stopped",
      ).length;
      return { ...info, serviceCount: services.length, activeCount };
    });
  }

  getOrchestrator(projectId: string): ProjectOrchestrator {
    return this.getProject(projectId).orchestrator;
  }

  addProject(info: ProjectInfo, orchestrator: ProjectOrchestrator): void {
    const projectId = info.id;
    const { processManager } = orchestrator;
    const terminals = new ServiceTerminalManager(
      (serviceId) => orchestrator.listServices().find((service) => service.id === serviceId)?.cwd,
      (serviceId, data) => this.batcher.terminalData(projectId, serviceId, data),
      (serviceId, exitCode) =>
        this.emit({ event: "terminal.exit", payload: { projectId, serviceId, exitCode } }),
    );

    const onLog = (serviceId: string, line: LogLine) => this.batcher.log(projectId, serviceId, line);
    const lastStatus = new Map<string, ServiceRuntimeState["status"]>();
    const onState = (serviceId: string, state: ServiceRuntimeState) => {
      this.emit({ event: "service.state", payload: { projectId, serviceId, state } });
      if ((lastStatus.get(serviceId) ?? "stopped") === state.status) return;
      lastStatus.set(serviceId, state.status);
      this.emit({ event: "projects.changed", payload: { projects: this.listProjects() } });
    };
    const onLogsCleared = (serviceId: string) =>
      this.emit({ event: "service.logsCleared", payload: { projectId, serviceId } });
    const onUsage = (serviceId: string, usage: ResourceUsage) =>
      this.emit({ event: "service.usage", payload: { projectId, serviceId, usage } });
    const onServicesChanged = () => {
      void this.emitProjectSnapshot(projectId);
      this.emit({ event: "projects.changed", payload: { projects: this.listProjects() } });
    };
    const onServiceUpdated = (serviceId: string) => void this.emitServiceUpdated(projectId, serviceId);

    processManager.on("log", onLog);
    processManager.on("stateChanged", onState);
    processManager.on("logsCleared", onLogsCleared);
    processManager.on("usage", onUsage);
    orchestrator.on("servicesChanged", onServicesChanged);
    orchestrator.on("serviceUpdated", onServiceUpdated);

    this.projects.set(projectId, {
      info,
      orchestrator,
      terminals,
      detach: () => {
        processManager.off("log", onLog);
        processManager.off("stateChanged", onState);
        processManager.off("logsCleared", onLogsCleared);
        processManager.off("usage", onUsage);
        orchestrator.off("servicesChanged", onServicesChanged);
        orchestrator.off("serviceUpdated", onServiceUpdated);
      },
    });
  }

  async removeProject(projectId: string): Promise<void> {
    const project = this.projects.get(projectId);
    if (!project) {
      return;
    }
    project.detach();
    project.terminals.disposeAll();
    this.projects.delete(projectId);
    await project.orchestrator.dispose();
  }

  reorderProjects(projectIds: string[]): void {
    const ordered = projectIds
      .map((projectId) => this.projects.get(projectId))
      .filter((project): project is BackendProject => Boolean(project));
    const remaining = [...this.projects.values()].filter((project) => !ordered.includes(project));
    this.projects.clear();
    for (const project of [...ordered, ...remaining]) {
      this.projects.set(project.info.id, project);
    }
  }

  async handle(method: string, params: unknown): Promise<unknown> {
    if (!isMethod(method)) {
      throw new Error(`Unknown method: ${method}`);
    }
    return this.dispatch(method, params);
  }

  /** Kills every PTY (e.g. when the panel that displayed them goes away). */
  disposeTerminals(): void {
    for (const project of this.projects.values()) {
      project.terminals.disposeAll();
    }
  }

  async refreshAll(): Promise<void> {
    await Promise.all([...this.projects.values()].map((project) => project.orchestrator.reload()));
  }

  async dispose(): Promise<void> {
    this.batcher.flush();
    await Promise.all([...this.projects.keys()].map((projectId) => this.removeProject(projectId)));
  }

  async buildProjectSnapshot(projectId: string): Promise<ProjectSnapshot> {
    const { orchestrator } = this.getProject(projectId);
    return {
      projectId,
      services: await Promise.all(
        orchestrator.listServices().map((service) => this.buildServiceSnapshot(orchestrator, service)),
      ),
      hidden: orchestrator.listHiddenServices(),
    };
  }

  private async dispatch<M extends Method>(method: M, rawParams: unknown): Promise<MethodResult<M>> {
    const handler: MethodHandler<M> | undefined = this.handlers[method];
    if (!handler) {
      throw new Error(`Method not supported here: ${method}`);
    }
    return handler(parseParams(method, rawParams));
  }

  private coreHandlers(): MethodHandlers {
    return {
      "app.capabilities": () => this.options.capabilities,
      "projects.list": () => this.listProjects(),
      "project.snapshot": async ({ projectId }) => {
        const snapshot = await this.buildProjectSnapshot(projectId);
        void this.refreshMissingGithub(projectId);
        return snapshot;
      },
      "project.addManual": ({ projectId, cwd }) =>
        this.getOrchestrator(projectId).addManualService(cwd),
      "project.unhide": ({ projectId, cwd }) => this.getOrchestrator(projectId).unhideService(cwd),
      "service.get": ({ projectId, serviceId }) => {
        const { orchestrator } = this.getProject(projectId);
        return this.buildServiceSnapshot(orchestrator, orchestrator.getService(serviceId));
      },
      "service.start": ({ projectId, serviceId }) => this.getOrchestrator(projectId).start(serviceId),
      "service.stop": ({ projectId, serviceId }) => this.getOrchestrator(projectId).stop(serviceId),
      "service.restart": ({ projectId, serviceId }) =>
        this.getOrchestrator(projectId).restart(serviceId),
      "service.debug": ({ projectId, serviceId, nextTarget, browser }) =>
        this.getOrchestrator(projectId).debug(serviceId, { nextTarget, browser }),
      "service.clearLogs": ({ projectId, serviceId }) =>
        this.getOrchestrator(projectId).processManager.clearLogs(serviceId),
      "service.hide": ({ projectId, serviceId }) => {
        const project = this.getProject(projectId);
        project.terminals.disposeService(serviceId);
        return project.orchestrator.hideService(serviceId);
      },
      "service.removeManual": ({ projectId, serviceId }) => {
        const project = this.getProject(projectId);
        project.terminals.disposeService(serviceId);
        return project.orchestrator.removeManualService(serviceId);
      },
      "service.rename": ({ projectId, serviceId, name }) =>
        this.getOrchestrator(projectId).renameService(serviceId, name),
      "service.saveActions": ({ projectId, serviceId, builtins, customActions }) =>
        this.getOrchestrator(projectId).saveServiceActions(serviceId, builtins, customActions),
      "service.runCustomAction": ({ projectId, serviceId, actionId }) => {
        const project = this.getProject(projectId);
        project.terminals.runCommand(
          serviceId,
          project.orchestrator.getCustomActionCommand(serviceId, actionId),
        );
      },
      "env.read": ({ projectId, serviceId }) => this.getOrchestrator(projectId).readEnv(serviceId),
      "env.write": ({ projectId, serviceId, content }) =>
        this.getOrchestrator(projectId).writeEnv(serviceId, content),
      "debug.inspector": ({ projectId, serviceId }) => {
        const debugPort = this.getOrchestrator(projectId).processManager.getState(serviceId).debugPort;
        if (!debugPort) {
          throw new Error("Service is not running in debug mode");
        }
        return fetchInspectorInfo(debugPort);
      },
      "terminal.attach": ({ projectId, serviceId, cols, rows }) => ({
        scrollback: this.getProject(projectId).terminals.attach(serviceId, cols, rows),
      }),
      "terminal.read": ({ projectId, serviceId }) => ({
        scrollback: this.getProject(projectId).terminals.read(serviceId),
      }),
      "terminal.input": ({ projectId, serviceId, data }) =>
        this.getProject(projectId).terminals.write(serviceId, data),
      "terminal.resize": ({ projectId, serviceId, cols, rows }) =>
        this.getProject(projectId).terminals.resize(serviceId, cols, rows),
      "terminal.detach": ({ projectId, serviceId }) =>
        this.getProject(projectId).terminals.disposeService(serviceId),
      "github.refresh": ({ projectId, serviceId }) =>
        this.getOrchestrator(projectId).refreshGithub(serviceId),
      "github.jobLogs": ({ projectId, serviceId, runId, jobId }) =>
        this.getOrchestrator(projectId).loadGithubJobLogs(serviceId, runId, jobId),
    };
  }

  private getProject(projectId: string): BackendProject {
    const project = this.projects.get(projectId);
    if (!project) {
      throw new Error(`Unknown project: ${projectId}`);
    }
    return project;
  }

  private emit(event: PanelEvent): void {
    this.batcher.flush();
    this.options.emit(event);
  }

  private async emitProjectSnapshot(projectId: string): Promise<void> {
    if (!this.projects.has(projectId)) {
      return;
    }
    this.emit({ event: "project.snapshot", payload: await this.buildProjectSnapshot(projectId) });
    void this.refreshMissingGithub(projectId);
  }

  private async emitServiceUpdated(projectId: string, serviceId: string): Promise<void> {
    const { orchestrator } = this.getProject(projectId);
    const service = await this.buildServiceSnapshot(orchestrator, orchestrator.getService(serviceId));
    this.emit({ event: "service.updated", payload: { projectId, service } });
  }

  private async refreshMissingGithub(projectId: string): Promise<void> {
    const project = this.projects.get(projectId);
    if (!project) {
      return;
    }
    const { orchestrator } = project;
    const missing = orchestrator
      .listServices()
      .filter((service) => !orchestrator.getGithubSnapshot(service.id));
    await Promise.all(
      missing.map(async (service) => {
        const github = await orchestrator.refreshGithub(service.id).catch((error: unknown) => ({
          available: false,
          error: error instanceof Error ? error.message : String(error),
          jobs: [],
        }));
        this.emit({
          event: "github.updated",
          payload: { projectId, serviceId: service.id, github },
        });
      }),
    );
  }

  private async buildServiceSnapshot(
    orchestrator: ProjectOrchestrator,
    service: ServiceConfig,
  ): Promise<ServiceSnapshot> {
    const builtins = service.override?.builtins;
    const colors: Record<BuiltinActionId, ActionColor> = { ...DEFAULT_BUILTIN_COLORS };
    for (const actionId of BUILTIN_ACTION_IDS) {
      colors[actionId] = builtins?.[actionId]?.color ?? colors[actionId];
    }
    const defaultStartCommand = describeDefaultStartCommand(service);
    const startCommand = builtins?.start?.command ?? null;

    return {
      id: service.id,
      name: service.name,
      detectedName: service.detectedName ?? service.name,
      cwd: service.cwd,
      commandLabel: startCommand ?? defaultStartCommand,
      actions: {
        colors,
        startCommand,
        debugCommand: builtins?.debug?.command ?? null,
        defaultStartCommand,
        defaultDebugCommand: await describeDefaultDebugCommand(service),
        custom: service.override?.customActions ?? [],
      },
      state: orchestrator.processManager.getState(service.id),
      envFile: service.envFile ?? null,
      logs: orchestrator.processManager.getLogs(service.id),
      kind: service.kind,
      appUrl: service.appUrl ?? null,
      source: service.source,
      github: orchestrator.getGithubSnapshot(service.id),
      usage: orchestrator.processManager.getUsage(service.id),
    };
  }
}

/** Coalesces chatty log/terminal output so the transport sends one message per tick. */
class EventBatcher {
  private readonly logs = new Map<string, { projectId: string; serviceId: string; lines: LogLine[] }>();
  private readonly terminal = new Map<string, { projectId: string; serviceId: string; data: string }>();
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly emit: (event: PanelEvent) => void) {}

  log(projectId: string, serviceId: string, line: LogLine): void {
    const key = `${projectId}\u0000${serviceId}`;
    const entry = this.logs.get(key) ?? { projectId, serviceId, lines: [] };
    entry.lines.push(line);
    this.logs.set(key, entry);
    this.schedule();
  }

  terminalData(projectId: string, serviceId: string, data: string): void {
    const key = `${projectId}\u0000${serviceId}`;
    const entry = this.terminal.get(key) ?? { projectId, serviceId, data: "" };
    entry.data += data;
    this.terminal.set(key, entry);
    this.schedule();
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    for (const payload of this.logs.values()) {
      this.emit({ event: "service.logs", payload });
    }
    for (const payload of this.terminal.values()) {
      this.emit({ event: "terminal.data", payload });
    }
    this.logs.clear();
    this.terminal.clear();
  }

  private schedule(): void {
    this.timer ??= setTimeout(() => this.flush(), BATCH_INTERVAL_MS);
  }
}
