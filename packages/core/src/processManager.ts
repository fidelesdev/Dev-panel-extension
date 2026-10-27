import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { parseEnvFile, readEnvFile } from "./envFile";
import {
  enrichPathEnv,
  resolveSpawnCommand,
  shouldUseShell,
} from "./resolveCommand";
import { ResourceSampler } from "./resourceUsage";
import { resolveEnvFilePath, resolveServiceCwd } from "./serviceDiscovery";
import { stripAnsi } from "./stripAnsi";
import { killTree } from "./treeKill";
import type {
  LogLine,
  ResourceUsage,
  ServiceConfig,
  ServiceExit,
  ServiceRuntimeState,
  ServiceStatus,
} from "./types";

export type { LogLine } from "./types";

type ManagedProcess = {
  child: ChildProcess;
  status: ServiceStatus;
  debugPort?: number;
  url?: string;
  usage?: ResourceUsage;
};

const USAGE_INTERVAL_MS = 2000;

/** Dev servers (Next, Vite) print the URL they actually bound, e.g. after falling back to a free port. */
const LOCAL_URL_PATTERN = /\bLocal:\s+(https?:\/\/\S+)/;
/** `node --inspect next dev` inspects the CLI; Next then announces the app server's own inspector port. */
const APP_DEBUG_PORT_PATTERN = /\bDebugger port:\s*(\d+)/;

export type StartOptions = {
  debug?: boolean;
  debugPort?: number;
  debugMode?: "inspect" | "inspect-brk";
  /** When false, do not inject NODE_OPTIONS --inspect (e.g. nest --debug=PORT). Default true when debug. */
  injectNodeOptions?: boolean;
  commandOverride?: string;
  argsOverride?: string[];
  /** User-defined command line run through the shell; takes precedence over command/args. */
  commandLine?: string;
};

export class ProcessManager extends EventEmitter {
  private readonly processes = new Map<string, ManagedProcess>();
  private readonly exits = new Map<string, ServiceExit>();
  private readonly stopRequested = new Set<string>();
  private readonly logBuffers = new Map<string, LogLine[]>();
  private readonly maxLogLines = 2000;
  private usageTimer: NodeJS.Timeout | undefined;
  private sampler = new ResourceSampler();

  getUsage(serviceId: string): ResourceUsage | undefined {
    return this.processes.get(serviceId)?.usage;
  }

  getState(serviceId: string): ServiceRuntimeState {
    const managed = this.processes.get(serviceId);
    if (!managed) {
      const lastExit = this.exits.get(serviceId);
      return lastExit ? { status: "stopped", lastExit } : { status: "stopped" };
    }
    return {
      status: managed.status,
      pid: managed.child.pid,
      debugPort: managed.debugPort,
      url: managed.url,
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
    const env = enrichPathEnv(await this.buildEnv(service, cwd, options));
    const target = this.resolveSpawnTarget(service, options, env);

    this.appendLog(service.id, "system", `Starting: ${target.label}`);
    if (target.resolvedFrom) {
      this.appendLog(service.id, "system", `Resolved command: ${target.command}`);
    }
    if (options.debug && options.debugPort) {
      this.appendLog(
        service.id,
        "system",
        `Debug ${options.debugMode ?? "inspect"} on port ${options.debugPort}` +
          (options.injectNodeOptions === false ? " (via process args)" : " (via NODE_OPTIONS)"),
      );
    }

    const child = spawn(target.command, target.args, {
      cwd,
      env,
      shell: target.shell,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const managed: ManagedProcess = {
      child,
      status: options.debug ? "debugging" : "running",
      debugPort: options.debug ? options.debugPort : undefined,
    };
    this.exits.delete(service.id);
    this.stopRequested.delete(service.id);
    this.processes.set(service.id, managed);
    this.emit("stateChanged", service.id, this.getState(service.id));
    this.startUsageSampling();

    child.stdout?.on("data", (chunk: Buffer) => {
      this.appendLog(service.id, "stdout", chunk.toString("utf8"));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      this.appendLog(service.id, "stderr", chunk.toString("utf8"));
    });

    child.on("error", (error: Error) => {
      this.appendLog(service.id, "system", `Process error: ${error.message}`);
      this.recordExit(service.id, child, null, null);
    });

    child.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
      this.appendLog(
        service.id,
        "system",
        `Exited${code !== null ? ` with code ${code}` : ""}${signal ? ` (signal ${signal})` : ""}`,
      );
      this.recordExit(service.id, child, code, signal);
    });
  }

  /** `error` and `exit` may both fire, and a restart may already own the slot: only the current child counts. */
  private recordExit(serviceId: string, child: ChildProcess, code: number | null, signal: string | null): void {
    if (this.processes.get(serviceId)?.child !== child) return;
    this.exits.set(serviceId, {
      code,
      signal,
      at: Date.now(),
      requested: this.stopRequested.delete(serviceId),
    });
    this.processes.delete(serviceId);
    this.emit("stateChanged", serviceId, this.getState(serviceId));
    this.emit("exit", serviceId, code);
  }

  async stop(serviceId: string): Promise<void> {
    const managed = this.processes.get(serviceId);
    if (!managed) {
      return;
    }

    this.appendLog(serviceId, "system", "Stopping...");
    this.stopRequested.add(serviceId);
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

  private resolveSpawnTarget(
    service: ServiceConfig,
    options: StartOptions,
    env: NodeJS.ProcessEnv,
  ): { command: string; args: string[]; shell: boolean; label: string; resolvedFrom?: string } {
    if (options.commandLine) {
      return { command: options.commandLine, args: [], shell: true, label: options.commandLine };
    }
    const command = options.commandOverride ?? service.command;
    const args = options.argsOverride ?? service.args ?? [];
    const resolvedCommand = resolveSpawnCommand(command, env);
    return {
      command: resolvedCommand,
      args,
      shell: shouldUseShell(resolvedCommand),
      label: `${command} ${args.join(" ")}`,
      resolvedFrom: resolvedCommand !== command ? command : undefined,
    };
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
      if (stream !== "system") {
        this.trackAnnouncements(serviceId, line);
      }
    }
    while (buffer.length > this.maxLogLines) {
      buffer.shift();
    }
    this.logBuffers.set(serviceId, buffer);
  }

  private startUsageSampling(): void {
    this.usageTimer ??= setInterval(() => void this.sampleUsage(), USAGE_INTERVAL_MS);
    this.usageTimer.unref();
  }

  private async sampleUsage(): Promise<void> {
    if (!this.processes.size) {
      clearInterval(this.usageTimer);
      this.usageTimer = undefined;
      this.sampler = new ResourceSampler();
      return;
    }
    const rootPids = new Map<string, number>();
    for (const [serviceId, managed] of this.processes) {
      if (managed.child.pid !== undefined) rootPids.set(serviceId, managed.child.pid);
    }
    const usages = await this.sampler.sample(rootPids).catch(() => null);
    if (!usages) {
      return;
    }
    for (const [serviceId, usage] of usages) {
      const managed = this.processes.get(serviceId);
      if (!managed) continue;
      managed.usage = usage;
      this.emit("usage", serviceId, usage);
    }
  }

  private trackAnnouncements(serviceId: string, line: string): void {
    const managed = this.processes.get(serviceId);
    if (!managed) {
      return;
    }
    const url = LOCAL_URL_PATTERN.exec(line)?.[1] ?? managed.url;
    const announcedPort = Number(APP_DEBUG_PORT_PATTERN.exec(line)?.[1]);
    const debugPort = managed.debugPort && announcedPort > 0 ? announcedPort : managed.debugPort;
    if (url === managed.url && debugPort === managed.debugPort) {
      return;
    }
    managed.url = url;
    managed.debugPort = debugPort;
    this.emit("stateChanged", serviceId, this.getState(serviceId));
  }
}
