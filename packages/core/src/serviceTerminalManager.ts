import * as os from "node:os";
import type { IPty } from "node-pty";
import { enrichPathEnv } from "./resolveCommand";

type NodePtyModule = {
  spawn: (
    file: string,
    args: string[] | string,
    options: {
      name?: string;
      cols?: number;
      rows?: number;
      cwd?: string;
      env?: Record<string, string>;
    },
  ) => IPty;
};

type PtySession = {
  process: IPty;
  scrollback: string;
};

const MAX_SCROLLBACK = 200_000;

export class ServiceTerminalManager {
  private readonly sessions = new Map<string, PtySession>();
  private nodePty: NodePtyModule | undefined;

  constructor(
    private readonly resolveCwd: (serviceId: string) => string | undefined,
    private readonly onData: (serviceId: string, data: string) => void,
    private readonly onExit: (serviceId: string, exitCode: number) => void,
  ) {}

  /** Create or reuse a PTY; returns scrollback so the webview can catch up. */
  attach(serviceId: string, cols: number, rows: number): string {
    const existing = this.sessions.get(serviceId);
    if (existing) {
      existing.process.resize(clamp(cols, 40, 500), clamp(rows, 8, 200));
      return existing.scrollback;
    }

    const pty = this.loadNodePty();
    const cwd = this.resolveCwd(serviceId) ?? os.homedir();
    const shell =
      process.platform === "win32"
        ? process.env.COMSPEC || "cmd.exe"
        : process.env.SHELL || "/bin/bash";
    const args = process.platform === "win32" ? [] : ["-l"];
    const env = buildPtyEnv();

    const processPty = pty.spawn(shell, args, {
      name: "xterm-256color",
      cols: clamp(cols, 40, 500),
      rows: clamp(rows, 8, 200),
      cwd,
      env,
    });

    const session: PtySession = { process: processPty, scrollback: "" };
    this.sessions.set(serviceId, session);

    processPty.onData((data) => {
      session.scrollback = trimScrollback(session.scrollback + data, MAX_SCROLLBACK);
      this.onData(serviceId, data);
    });

    processPty.onExit(({ exitCode }) => {
      this.sessions.delete(serviceId);
      this.onExit(serviceId, exitCode);
    });

    return session.scrollback;
  }

  /** Current scrollback without creating or resizing the PTY; null when no shell is open. */
  read(serviceId: string): string | null {
    return this.sessions.get(serviceId)?.scrollback ?? null;
  }

  write(serviceId: string, data: string): void {
    this.sessions.get(serviceId)?.process.write(data);
  }

  /** Runs a command line in the service shell, creating the PTY if needed. */
  runCommand(serviceId: string, commandLine: string): void {
    if (!this.sessions.has(serviceId)) {
      this.attach(serviceId, 120, 30);
    }
    this.write(serviceId, `${commandLine}\r`);
  }

  resize(serviceId: string, cols: number, rows: number): void {
    this.sessions.get(serviceId)?.process.resize(clamp(cols, 40, 500), clamp(rows, 8, 200));
  }

  disposeService(serviceId: string): void {
    const session = this.sessions.get(serviceId);
    if (!session) {
      return;
    }
    try {
      session.process.kill();
    } catch {
      // already dead
    }
    this.sessions.delete(serviceId);
  }

  disposeAll(): void {
    for (const serviceId of [...this.sessions.keys()]) {
      this.disposeService(serviceId);
    }
  }

  private loadNodePty(): NodePtyModule {
    if (this.nodePty) {
      return this.nodePty;
    }
    try {
      // Loaded lazily so the extension activates even if node-pty is missing from the VSIX.
      const loaded = require("node-pty") as NodePtyModule;
      this.nodePty = loaded;
      return loaded;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Terminal indisponível (node-pty não carregou). Reinstale o DevPanel ou use o terminal integrado. ${detail}`,
      );
    }
  }
}

function buildPtyEnv(): Record<string, string> {
  const enriched = enrichPathEnv({ ...process.env });
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(enriched)) {
    if (typeof value === "string") {
      env[key] = value;
    }
  }

  if (process.platform !== "win32") {
    const utf8Locale =
      firstUtf8Locale(env.LC_ALL, env.LC_CTYPE, env.LANG) ??
      (process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8");
    if (!env.LANG || !/utf-?8/i.test(env.LANG)) {
      env.LANG = utf8Locale;
    }
    if (!env.LC_CTYPE || !/utf-?8/i.test(env.LC_CTYPE)) {
      env.LC_CTYPE = env.LANG;
    }
    if (env.LC_ALL && !/utf-?8/i.test(env.LC_ALL)) {
      env.LC_ALL = env.LANG;
    }
  }

  env.TERM = env.TERM && env.TERM !== "dumb" ? env.TERM : "xterm-256color";
  env.COLORTERM = env.COLORTERM || "truecolor";
  return env;
}

function firstUtf8Locale(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (value && /utf-?8/i.test(value)) {
      return value;
    }
  }
  return undefined;
}

function trimScrollback(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  let start = text.length - max;
  const code = text.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff) {
    start += 1;
  }
  return text.slice(start);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}
