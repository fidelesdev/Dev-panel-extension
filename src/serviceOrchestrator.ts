import * as path from "node:path";
import * as vscode from "vscode";
import {
  PanelBackend,
  ProjectOrchestrator,
  resolveEnvFilePath,
  waitForDebugPort,
  waitForHttpUrl,
  type DebugBrowser,
  type DebugOptions,
  type ProjectInfo,
  type ProjectRoots,
  type ServiceConfig,
} from "@devpanel/core";
import { DebugController } from "./debugController";
import { DevPanelView } from "./devPanelView";
import { ServicesTreeProvider, ServiceTreeItem } from "./servicesTreeProvider";

const PROJECT_ID = "workspace";

function currentRoots(): ProjectRoots {
  return {
    roots: (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath),
    multiRoot: Boolean(vscode.workspace.workspaceFile),
  };
}

/** Core orchestrator plus the editor debugger: attaches Node/browser sessions after spawning. */
class EditorProjectOrchestrator extends ProjectOrchestrator {
  constructor(
    roots: ProjectRoots,
    private readonly debugController: DebugController,
  ) {
    super(roots);
  }

  override async stop(serviceId: string): Promise<void> {
    await this.debugController.stopDebugging(serviceId);
    await super.stop(serviceId);
  }

  override async dispose(): Promise<void> {
    await Promise.all(
      this.listServices().map((service) => this.debugController.stopDebugging(service.id)),
    );
    await super.dispose();
  }

  protected override async launchDebug(service: ServiceConfig, options: DebugOptions): Promise<void> {
    const target = service.kind === "next" ? (options.nextTarget ?? "server") : "server";
    const browser = options.browser ?? "chrome";
    const appUrl = service.appUrl ?? "http://localhost:3000";

    if (target === "client") {
      await this.debugNextClient(service, browser, appUrl);
      return;
    }

    const debugPort = await this.startDebugProcess(service);
    try {
      await waitForDebugPort(debugPort);
      await this.debugController.startNodeAttach(service, debugPort);
      if (target === "full") {
        await waitForHttpUrl(appUrl);
        await this.debugController.startBrowserDebugging(service, browser, appUrl);
      }
    } catch (error) {
      await this.stop(service.id);
      throw error;
    }
  }

  private async debugNextClient(
    service: ServiceConfig,
    browser: DebugBrowser,
    appUrl: string,
  ): Promise<void> {
    const state = this.processManager.getState(service.id);
    if (state.status === "debugging") {
      throw new Error(`Stop "${service.name}" before starting a new debug session`);
    }
    if (state.status === "stopped") {
      await this.processManager.start(service, { debug: true, ...this.startOptions(service) });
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
}

export class ServiceOrchestrator {
  readonly debugController = new DebugController();
  private readonly project = new EditorProjectOrchestrator(currentRoots(), this.debugController);
  readonly treeProvider = new ServicesTreeProvider(this.project.processManager);
  private readonly backend: PanelBackend;

  constructor() {
    const syncTree = () => this.treeProvider.setServices(this.project.listServices());
    this.project.on("servicesChanged", syncTree);
    this.project.on("serviceUpdated", syncTree);
    this.project.processManager.on("stateChanged", () => this.treeProvider.refresh());

    this.backend = new PanelBackend({
      capabilities: {
        multiProject: false,
        nextDebugTargets: ["server", "client", "full"],
        envEditor: "native",
        devTools: false,
      },
      emit: (event) => DevPanelView.current?.postEvent(event),
      handlers: {
        "service.openEnv": ({ serviceId }) => this.openEnvInEditor(serviceId),
        "host.pickFolder": () => pickFolder(),
        "host.openUrl": async ({ url }) => {
          await vscode.env.openExternal(vscode.Uri.parse(url));
        },
        "host.clipboardWrite": async ({ text }) => {
          await vscode.env.clipboard.writeText(text);
        },
        "host.clipboardRead": async () => vscode.env.clipboard.readText(),
      },
    });
    this.backend.addProject(this.projectInfo(), this.project);
  }

  async reloadServices(): Promise<void> {
    this.project.setRoots(currentRoots());
    await this.project.reload();
  }

  resolveServiceId(target?: string | ServiceTreeItem | vscode.TreeItem): string {
    if (typeof target === "string") {
      return target;
    }
    if (target instanceof ServiceTreeItem) {
      return target.service.id;
    }
    if (typeof target?.id === "string" && this.treeProvider.findService(target.id)) {
      return target.id;
    }
    const services = this.treeProvider.getServices();
    if (services.length === 1) {
      return services[0].id;
    }
    throw new Error("Select a service in the DevPanel view");
  }

  start(serviceId: string): Promise<void> {
    return this.project.start(serviceId);
  }

  stop(serviceId: string): Promise<void> {
    return this.project.stop(serviceId);
  }

  restart(serviceId: string): Promise<void> {
    return this.project.restart(serviceId);
  }

  debug(serviceId: string, options?: DebugOptions): Promise<void> {
    return this.project.debug(serviceId, options);
  }

  openPanel(context: vscode.ExtensionContext): void {
    DevPanelView.show(context, this.backend);
  }

  async dispose(): Promise<void> {
    await this.backend.dispose();
  }

  private projectInfo(): ProjectInfo {
    const root = this.project.roots.roots[0] ?? "";
    return { id: PROJECT_ID, name: vscode.workspace.name ?? path.basename(root), root };
  }

  private async openEnvInEditor(serviceId: string): Promise<void> {
    const service = this.project.getService(serviceId);
    if (!service.envFile) {
      throw new Error("Selected service has no env file path");
    }
    const uri = vscode.Uri.file(resolveEnvFilePath(service.cwd, service.envFile));
    try {
      await vscode.workspace.fs.stat(uri);
    } catch {
      await vscode.workspace.fs.writeFile(uri, new Uint8Array());
    }
    // Prefer vscode.open: Cursor/VS Code may refuse openTextDocument for .env
    // ("Documents above the size limit cannot be synchronized with extensions").
    await vscode.commands.executeCommand("vscode.open", uri, {
      viewColumn: vscode.ViewColumn.Active,
      preview: false,
      preserveFocus: false,
    });
  }
}

async function pickFolder(): Promise<string | null> {
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: "Add as DevPanel service",
    title: "Select a folder with package.json",
  });
  return selected?.[0]?.fsPath ?? null;
}
