import { execFileSync, spawn } from "node:child_process";
import * as net from "node:net";
import * as readline from "node:readline";
import { z } from "zod";
import type { Method, MethodParams, MethodResult } from "@devpanel/core";
import { sidecarSocketPath, userRuntimeDir } from "../runtimePaths";

const LAUNCH_TIMEOUT_MS = 30_000;
const RETRY_INTERVAL_MS = 300;
const REQUEST_TIMEOUT_MS = 60_000;
/** Host-editor / AppImage variables that must not leak into the app (and the services it spawns). */
const LEAKY_ENV = /^(ELECTRON_|VSCODE_|CURSOR_|APPIMAGE$|APPDIR$|ARGV0$|OWD$|DEVPANEL_)/;

const responseSchema = z.object({
  kind: z.literal("response"),
  id: z.number(),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional(),
});

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function tryConnect(socketPath: string): Promise<net.Socket | null> {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath);
    socket.once("connect", () => resolve(socket));
    socket.once("error", () => resolve(null));
  });
}

/** Desktop session variables (display, Wayland, D-Bus…) as the desktop itself launches apps with. */
function graphicalSessionEnv(): Record<string, string> {
  const runtimeDir = userRuntimeDir();
  try {
    const output = execFileSync("systemctl", ["--user", "show-environment"], {
      encoding: "utf8",
      timeout: 3000,
      env: { ...process.env, ...(runtimeDir ? { XDG_RUNTIME_DIR: runtimeDir } : {}) },
      stdio: ["ignore", "pipe", "ignore"],
    });
    const entries = output
      .split("\n")
      .map((line) => line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/))
      .filter((match): match is RegExpMatchArray => match !== null && !match[2].startsWith("$'"))
      .map((match): [string, string] => [match[1], match[2]]);
    return Object.fromEntries(entries);
  } catch {
    return runtimeDir ? { XDG_RUNTIME_DIR: runtimeDir } : {};
  }
}

/** Starts the desktop app hidden in the tray; the MCP bridge then talks to its sidecar. */
function launchDesktopApp(): void {
  const executable = process.env.DEVPANEL_APP_EXE;
  if (!executable) {
    throw new Error("O DevPanel não está aberto. Abra o app DevPanel e tente de novo.");
  }
  const env = Object.fromEntries(
    Object.entries({ ...graphicalSessionEnv(), ...process.env }).filter(
      ([key, value]) => value !== undefined && !LEAKY_ENV.test(key),
    ),
  );
  spawn(executable, ["--background"], { detached: true, stdio: "ignore", env }).unref();
}

/** Request/response client for the DevPanel sidecar socket (same protocol as the panel). */
export class SidecarClient {
  private socket: net.Socket | null = null;
  private connecting: Promise<net.Socket> | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  async request<M extends Method>(method: M, params: MethodParams<M>): Promise<MethodResult<M>> {
    const socket = await this.connect();
    const id = this.nextId++;
    return new Promise<MethodResult<M>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`O DevPanel não respondeu a ${method}`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, {
        // The sidecar validated params against the same method contract.
        resolve: (value) => resolve(value as MethodResult<M>),
        reject,
        timer,
      });
      socket.write(`${JSON.stringify({ kind: "request", id, method, params })}\n`);
    });
  }

  close(): void {
    this.socket?.end();
  }

  private connect(): Promise<net.Socket> {
    if (this.socket && !this.socket.destroyed) {
      return Promise.resolve(this.socket);
    }
    this.connecting ??= this.establish().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async establish(): Promise<net.Socket> {
    const socketPath = sidecarSocketPath();
    let socket = await tryConnect(socketPath);
    if (!socket) {
      launchDesktopApp();
      const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
      while (!socket && Date.now() < deadline) {
        await delay(RETRY_INTERVAL_MS);
        socket = await tryConnect(socketPath);
      }
    }
    if (!socket) {
      throw new Error("Não foi possível conectar ao DevPanel. Abra o app DevPanel e tente de novo.");
    }
    this.attach(socket);
    return socket;
  }

  private attach(socket: net.Socket): void {
    this.socket = socket;
    readline
      .createInterface({ input: socket, crlfDelay: Infinity })
      .on("line", (line) => this.receive(line));
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      this.socket = null;
      for (const [id, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("A conexão com o DevPanel foi encerrada"));
        this.pending.delete(id);
      }
    });
  }

  private receive(line: string): void {
    let response: z.infer<typeof responseSchema>;
    try {
      response = responseSchema.parse(JSON.parse(line));
    } catch {
      return;
    }
    const entry = this.pending.get(response.id);
    if (!entry) {
      return;
    }
    this.pending.delete(response.id);
    clearTimeout(entry.timer);
    if (response.ok) {
      entry.resolve(response.result);
    } else {
      entry.reject(new Error(response.error ?? "Falha na requisição ao DevPanel"));
    }
  }
}
