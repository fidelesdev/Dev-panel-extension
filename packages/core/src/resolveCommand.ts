import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);

let cachedLoginPath: string | undefined | null = null;

function listNvmBins(home: string): string[] {
  const versionsRoot = path.join(home, ".nvm", "versions", "node");
  try {
    return fs
      .readdirSync(versionsRoot)
      .map((version) => path.join(versionsRoot, version, "bin"))
      .filter((binDir) => fs.existsSync(binDir))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

function listFnmBins(home: string): string[] {
  const versionsRoot = path.join(home, ".local", "share", "fnm", "node-versions");
  try {
    return fs
      .readdirSync(versionsRoot)
      .map((version) => path.join(versionsRoot, version, "installation", "bin"))
      .filter((binDir) => fs.existsSync(binDir))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

function loginShellPath(): string | undefined {
  if (cachedLoginPath !== null) {
    return cachedLoginPath ?? undefined;
  }
  if (process.platform === "win32") {
    cachedLoginPath = undefined;
    return undefined;
  }
  const shell = process.env.SHELL || "/bin/bash";
  try {
    const output = execFileSync(shell, ["-ilc", "printf %s \"$PATH\""], {
      encoding: "utf8",
      timeout: 4000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    cachedLoginPath = output || undefined;
    return cachedLoginPath;
  } catch {
    cachedLoginPath = undefined;
    return undefined;
  }
}

/** Widen PATH so GUI-launched editors still find nvm/fnm/volta npm. */
export function enrichPathEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const home = os.homedir();
  const pathKey = process.platform === "win32" && env.Path && !env.PATH ? "Path" : "PATH";
  const current = env[pathKey] ?? env.PATH ?? env.Path ?? "";
  const parts = current.split(path.delimiter).filter(Boolean);

  const extras = [
    path.join(home, ".local", "bin"),
    path.join(home, ".nvm", "current", "bin"),
    ...listNvmBins(home).slice(0, 3),
    path.join(home, ".fnm", "current", "bin"),
    ...listFnmBins(home).slice(0, 3),
    path.join(home, ".volta", "bin"),
    path.join(home, ".asdf", "shims"),
    "/usr/local/bin",
    "/opt/homebrew/bin",
  ];

  const loginPath = loginShellPath();
  if (loginPath) {
    for (const segment of loginPath.split(path.delimiter).filter(Boolean)) {
      extras.push(segment);
    }
  }

  for (const extra of extras) {
    if (extra && fs.existsSync(extra) && !parts.includes(extra)) {
      parts.unshift(extra);
    }
  }

  const next = { ...env, [pathKey]: parts.join(path.delimiter) };
  if (process.platform === "win32") {
    next.Path = next[pathKey];
    next.PATH = next[pathKey];
  }
  return next;
}

function windowsManagerName(command: string): string {
  if (command === "bun") {
    return "bun.exe";
  }
  return `${command}.cmd`;
}

/** Resolve npm/pnpm/yarn/bun to a real executable when the editor PATH is thin. */
export function resolveSpawnCommand(command: string, env: NodeJS.ProcessEnv): string {
  if (!PACKAGE_MANAGERS.has(command) || path.isAbsolute(command)) {
    return command;
  }

  const lookup = process.platform === "win32" ? windowsManagerName(command) : command;
  const whichBinary = process.platform === "win32" ? "where.exe" : "which";

  try {
    const found = execFileSync(whichBinary, [lookup], {
      env,
      encoding: "utf8",
      timeout: 3000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (found) {
      return found;
    }
  } catch {
    // keep falling back
  }

  return lookup;
}

export function shouldUseShell(command: string): boolean {
  if (process.platform !== "win32") {
    return false;
  }
  const base = path.basename(command).toLowerCase();
  return (
    PACKAGE_MANAGERS.has(base.replace(/\.cmd$/i, "").replace(/\.exe$/i, "")) ||
    base.endsWith(".cmd") ||
    base.endsWith(".bat")
  );
}
