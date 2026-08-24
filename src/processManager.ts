import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { parseEnvFile, readEnvFile } from "./envFile";
import {
  enrichPathEnv,
  resolveSpawnCommand,
  shouldUseShell,
} from "./resolveCommand";
import { resolveEnvFilePath, resolveServiceCwd } from "./serviceDiscovery";
import { stripAnsi } from "./stripAnsi";
import { killTree } from "./treeKill";
import type { ServiceConfig, ServiceRuntimeState, ServiceStatus } from "./types";

export type LogLine = {
  serviceId: string;
  stream: "stdout" | "stderr" | "system";
  text: string;
  timestamp: number;
};

type ManagedProcess = {
  child: ChildProcess;
  status: ServiceStatus;
  debugPort?: number;
};

export type StartOptions = {
  debug?: boolean;
  debugPort?: number;
  debugMode?: "inspect" | "inspect-brk";
  /** When false, do not inject NODE_OPTIONS --inspect (e.g. nest --debug=PORT). Default true when debug. */
  injectNodeOptions?: boolean;
  commandOverride?: string;
  argsOverride?: string[];
};

export class ProcessManager extends EventEmitter {
  private readonly processes = new Map<string, ManagedProcess>();
  private readonly logBuffers = new Map<string, LogLine[]>();
  private readonly maxLogLines = 2000;

  getState(serviceId: string): ServiceRuntimeState {
    const managed = this.processes.get(serviceId);
    if (!managed) {
      return { status: "stopped" };
    }
    return {
      status: managed.status,
      pid: managed.child.pid,
      debugPort: managed.debugPort,
    };
  }

  getLogs(serviceId: string): LogLine[] {
    return [...(this.logBuffers.get(serviceId) ?? [])];
  }

  clearLogs(serviceId: string): void {
    this.logBuffers.set(serviceId, []);
    this.emit("logsCleared", serviceId);
  }

  async start(service: ServiceConfig, options: StartOptions = {}): Promise<void> {
    const existing = this.processes.get(service.id);
    if (existing && !existing.child.killed) {
      throw new Error(`Service "${service.name}" is already running`);
    }

    const cwd = resolveServiceCwd(service);
    const command = options.commandOverride ?? service.command;
    const args = options.argsOverride ?? service.args ?? [];
    const env = enrichPathEnv(await this.buildEnv(service, cwd, options));
    const resolvedCommand = resolveSpawnCommand(command, env);

    this.appendLog(service.id, "system", `Starting: ${command} ${args.join(" ")}`);
    if (resolvedCommand !== command) {
      this.appendLog(service.id, "system", `Resolved command: ${resolvedCommand}`);
    }
    if (options.debug && options.debugPort) {
      this.appendLog(
        service.id,
        "system",
        `Debug ${options.debugMode ?? "inspect"} on port ${options.debugPort}` +
          (options.injectNodeOptions === false ? " (via process args)" : " (via NODE_OPTIONS)"),
      );
    }

    const child = spawn(resolvedCommand, args, {
      cwd,
      env,
      shell: shouldUseShell(resolvedCommand),
      stdio: ["ignore", "pipe", "pipe"],
    });

    const managed: ManagedProcess = {
      child,
      status: options.debug ? "debugging" : "running",
      debugPort: options.debug ? options.debugPort : undefined,
    };
    this.processes.set(service.id, managed);
    this.emit("stateChanged", service.id, this.getState(service.id));

    child.stdout?.on("data", (chunk: Buffer) => {
      this.appendLog(service.id, "stdout", chunk.toString("utf8"));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      this.appendLog(service.id, "stderr", chunk.toString("utf8"));
    });

    child.on("error", (error: Error) => {
      this.appendLog(service.id, "system", `Process error: ${error.message}`);
      this.processes.delete(service.id);
      this.emit("stateChanged", service.id, this.getState(service.id));
      this.emit("exit", service.id, null);
    });

    child.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
      this.appendLog(
        service.id,
        "system",
        `Exited${code !== null ? ` with code ${code}` : ""}${signal ? ` (signal ${signal})` : ""}`,
      );
      this.processes.delete(service.id);
      this.emit("stateChanged", service.id, this.getState(service.id));
      this.emit("exit", service.id, code);
    });
  }

  async stop(serviceId: string): Promise<void> {
    const managed = this.processes.get(serviceId);
    if (!managed) {
      return;
    }

    this.appendLog(serviceId, "system", "Stopping...");
    const pid = managed.child.pid;
    if (pid === undefined) {
      managed.child.kill("SIGTERM");
      return;
    }

    await killTree(pid, "SIGTERM");

    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        void killTree(pid, "SIGKILL").finally(() => resolve());
      }, 5000);

      managed.child.once("exit", () => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }

  async stopAll(): Promise<void> {
    const ids = [...this.processes.keys()];
    await Promise.all(ids.map((serviceId) => this.stop(serviceId)));
  }

  private async buildEnv(
    service: ServiceConfig,
    cwd: string,
    options: StartOptions,
  ): Promise<NodeJS.ProcessEnv> {
    const env: NodeJS.ProcessEnv = { ...process.env, ...(service.env ?? {}) };

    if (service.envFile) {
      const envPath = resolveEnvFilePath(cwd, service.envFile);
      const content = await readEnvFile(envPath);
      Object.assign(env, parseEnvFile(content));
      Object.assign(env, service.env ?? {});
    }

    if (options.debug && options.debugPort && options.injectNodeOptions !== false) {
      const flag =
        options.debugMode === "inspect-brk"
          ? `--inspect-brk=${options.debugPort}`
          : `--inspect=${options.debugPort}`;
      const existing = env.NODE_OPTIONS?.trim();
      const cleaned = (existing ?? "")
        .split(/\s+/)
        .filter((part) => part && !part.startsWith("--inspect"))
        .join(" ");
      env.NODE_OPTIONS = cleaned ? `${cleaned} ${flag}` : flag;
    } else if (options.debug && options.injectNodeOptions === false && env.NODE_OPTIONS) {
      // Nest/Next debug args own the inspector — strip inherited --inspect to avoid port clash
      const cleaned = env.NODE_OPTIONS.split(/\s+/)
        .filter((part) => part && !part.startsWith("--inspect"))
        .join(" ")
        .trim();
      if (cleaned) {
        env.NODE_OPTIONS = cleaned;
      } else {
        delete env.NODE_OPTIONS;
      }
    }

    return env;
  }

  private appendLog(serviceId: string, stream: LogLine["stream"], text: string): void {
    const buffer = this.logBuffers.get(serviceId) ?? [];
    const cleaned = stripAnsi(text);
    const chunks = cleaned.replace(/\r\n/g, "\n").split("\n");
    for (let index = 0; index < chunks.length; index += 1) {
      const line = chunks[index];
      const isLast = index === chunks.length - 1;
      if (line === "" && isLast) {
        continue;
      }
      const entry: LogLine = {
        serviceId,
        stream,
        text: line,
        timestamp: Date.now(),
      };
      buffer.push(entry);
      this.emit("log", serviceId, entry);
    }
    while (buffer.length > this.maxLogLines) {
      buffer.shift();
    }
    this.logBuffers.set(serviceId, buffer);
  }
}
