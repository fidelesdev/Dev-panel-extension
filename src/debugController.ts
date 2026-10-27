import * as vscode from "vscode";
import type { DebugBrowser, ServiceConfig } from "@devpanel/core";

function getWorkspaceFolderForService(service: ServiceConfig): vscode.WorkspaceFolder | undefined {
  return (
    vscode.workspace.getWorkspaceFolder(vscode.Uri.file(service.cwd)) ??
    vscode.workspace.workspaceFolders?.[0]
  );
}

/** Attaches the editor's own debugger (Node and browser) to DevPanel services. */
export class DebugController {
  private readonly sessionsByService = new Map<string, Set<vscode.DebugSession>>();
  private readonly serviceBySessionId = new Map<string, string>();

  registerSessionListeners(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
      vscode.debug.onDidStartDebugSession((session) => {
        const serviceId: unknown = session.configuration.__devPanelServiceId;
        if (typeof serviceId !== "string") {
          return;
        }
        const sessions = this.sessionsByService.get(serviceId) ?? new Set();
        sessions.add(session);
        this.sessionsByService.set(serviceId, sessions);
        this.serviceBySessionId.set(session.id, serviceId);
      }),
      vscode.debug.onDidTerminateDebugSession((session) => {
        const serviceId = this.serviceBySessionId.get(session.id);
        if (!serviceId) {
          return;
        }
        this.serviceBySessionId.delete(session.id);
        const sessions = this.sessionsByService.get(serviceId);
        if (!sessions) {
          return;
        }
        sessions.delete(session);
        if (sessions.size === 0) {
          this.sessionsByService.delete(serviceId);
        }
      }),
    );
  }

  async startNodeAttach(service: ServiceConfig, debugPort: number): Promise<void> {
    const mode = service.debug?.mode ?? "inspect";
    const config: vscode.DebugConfiguration = {
      type: "node",
      request: "attach",
      name: `DevPanel: ${service.name} (server)`,
      address: "127.0.0.1",
      port: debugPort,
      restart: true,
      timeout: 90_000,
      skipFiles: ["<node_internals>/**"],
      continueOnAttach: mode === "inspect",
      localRoot: service.cwd,
      remoteRoot: service.cwd,
      __devPanelServiceId: service.id,
    };

    const started = await vscode.debug.startDebugging(getWorkspaceFolderForService(service), config);
    if (!started) {
      throw new Error(`Failed to attach Node debugger for "${service.name}"`);
    }
  }

  async startBrowserDebugging(
    service: ServiceConfig,
    browser: DebugBrowser,
    url: string,
  ): Promise<void> {
    const config: vscode.DebugConfiguration = {
      type: browser === "msedge" ? "msedge" : "chrome",
      request: "launch",
      name: `DevPanel: ${service.name} (client)`,
      url,
      webRoot: service.cwd,
      __devPanelServiceId: service.id,
    };

    const started = await vscode.debug.startDebugging(getWorkspaceFolderForService(service), config);
    if (!started) {
      throw new Error(
        `Failed to launch ${browser === "msedge" ? "Edge" : "Chrome"} debugger for "${service.name}"`,
      );
    }
  }

  async stopDebugging(serviceId: string): Promise<void> {
    const sessions = [...(this.sessionsByService.get(serviceId) ?? [])];
    await Promise.all(sessions.map((session) => vscode.debug.stopDebugging(session)));
  }
}
