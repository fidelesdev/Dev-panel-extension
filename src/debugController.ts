import * as vscode from "vscode";
import type { ProcessManager } from "./processManager";
import { getWorkspaceFolderForService } from "./serviceDiscovery";
import type { DebugBrowser, ServiceConfig } from "./types";

const DEFAULT_BASE_PORT = 9229;

export class DebugController {
  private readonly sessionsByService = new Map<string, Set<vscode.DebugSession>>();
  private readonly serviceBySessionId = new Map<string, string>();

  constructor(private readonly processManager: ProcessManager) {}

  registerSessionListeners(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
      vscode.debug.onDidStartDebugSession((session) => {
        const serviceId = session.configuration.__devPanelServiceId as string | undefined;
        if (!serviceId) {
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

  async resolveDebugPort(service: ServiceConfig, usedPorts: Set<number>): Promise<number> {
    let port = service.debug?.port ?? DEFAULT_BASE_PORT;
    while (usedPorts.has(port) || (await isPortOpen(port))) {
      port += 1;
    }
    return port;
  }

  async startNodeAttach(service: ServiceConfig, debugPort: number): Promise<boolean> {
    const mode = service.debug?.mode ?? "inspect";
    const folder = getWorkspaceFolderForService(service);
    const config: vscode.DebugConfiguration = {
      type: "node",
      request: "attach",
      name: `Dev Panel: ${service.name} (server)`,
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

    const started = await vscode.debug.startDebugging(folder, config);
    if (!started) {
      throw new Error(`Failed to attach Node debugger for "${service.name}"`);
    }
    return started;
  }

  /** @deprecated use startNodeAttach */
  async startDebugging(service: ServiceConfig, debugPort: number): Promise<boolean> {
    return this.startNodeAttach(service, debugPort);
  }

  async startBrowserDebugging(
    service: ServiceConfig,
    browser: DebugBrowser,
    url: string,
  ): Promise<boolean> {
    const folder = getWorkspaceFolderForService(service);
    const debugType = browser === "msedge" ? "msedge" : "chrome";
    const config: vscode.DebugConfiguration = {
      type: debugType,
      request: "launch",
      name: `Dev Panel: ${service.name} (client)`,
      url,
      webRoot: service.cwd,
      __devPanelServiceId: service.id,
    };

    const started = await vscode.debug.startDebugging(folder, config);
    if (!started) {
      throw new Error(
        `Failed to launch ${browser === "msedge" ? "Edge" : "Chrome"} debugger for "${service.name}"`,
      );
    }
    return started;
  }

  async stopDebugging(serviceId: string): Promise<void> {
    const sessions = [...(this.sessionsByService.get(serviceId) ?? [])];
    await Promise.all(sessions.map((session) => vscode.debug.stopDebugging(session)));
  }

  hasSessions(serviceId: string): boolean {
    return (this.sessionsByService.get(serviceId)?.size ?? 0) > 0;
  }

  collectUsedPorts(services: ServiceConfig[]): Set<number> {
    const used = new Set<number>();
    for (const service of services) {
      const state = this.processManager.getState(service.id);
      if (state.debugPort) {
        used.add(state.debugPort);
      }
    }
    return used;
  }
}

export async function waitForDebugPort(port: number, timeoutMs = 90_000): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await isPortOpen(port)) {
      return;
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for debug port ${port}`);
}

export async function waitForHttpUrl(url: string, timeoutMs = 90_000): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const ready = await canReachHttp(url);
    if (ready) {
      return;
    }
    await delay(400);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function canReachHttp(url: string): Promise<boolean> {
  try {
    const parsed = new URL(url);
    const lib = parsed.protocol === "https:" ? await import("node:https") : await import("node:http");
    return await new Promise((resolve) => {
      const request = lib.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
          path: parsed.pathname + parsed.search,
          method: "GET",
          timeout: 2000,
        },
        (response) => {
          response.resume();
          resolve(true);
        },
      );
      request.on("error", () => resolve(false));
      request.on("timeout", () => {
        request.destroy();
        resolve(false);
      });
      request.end();
    });
  } catch {
    return false;
  }
}

export async function isPortOpen(port: number): Promise<boolean> {
  const net = await import("node:net");
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
