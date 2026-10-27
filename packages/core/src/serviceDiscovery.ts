import * as fs from "node:fs/promises";
import * as path from "node:path";
import { parseEnvFile, readEnvFile } from "./envFile";
import type { ServiceConfig, ServiceKind } from "./types";

export type ProjectRoots = {
  roots: string[];
  /** Multi-root workspace: each root is a service candidate, children are not scanned. */
  multiRoot: boolean;
};

/** Mirrors `vscode.workspace.asRelativePath(path, false)` so service ids stay stable. */
function relativeSeed(roots: ProjectRoots, absolute: string): string {
  const owner = roots.roots
    .map((root) => path.resolve(root))
    .find((root) => absolute !== root && absolute.startsWith(`${root}${path.sep}`));
  return owner ? path.relative(owner, absolute) : absolute;
}

const SCRIPT_PREFERENCE = ["dev", "start:dev", "develop", "start"] as const;
const ENV_CANDIDATES = [".env.local", ".env.development", ".env"] as const;
const DEFAULT_DEBUG_PORT = 9229;
/** Child dirs that may contain package.json but are not runnable services. */
const SKIP_CHILD_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  ".next",
  ".turbo",
  ".nuxt",
  "tmp",
  "temp",
  "vendor",
]);
const NEXT_CONFIG_FILES = [
  "next.config.js",
  "next.config.mjs",
  "next.config.ts",
  "next.config.mts",
  "next.config.cjs",
] as const;

type PackageJson = {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    const stats = await fs.stat(targetPath);
    return stats.isDirectory();
  } catch {
    return false;
  }
}

async function readPackageJson(dirPath: string): Promise<PackageJson | undefined> {
  const packagePath = path.join(dirPath, "package.json");
  try {
    const raw = await fs.readFile(packagePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return undefined;
    }
    const scripts =
      parsed.scripts && isRecord(parsed.scripts)
        ? Object.fromEntries(
            Object.entries(parsed.scripts).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : undefined;
    return {
      name: typeof parsed.name === "string" ? parsed.name : undefined,
      scripts,
      dependencies: readStringMap(parsed.dependencies),
      devDependencies: readStringMap(parsed.devDependencies),
    };
  } catch {
    return undefined;
  }
}

function readStringMap(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );
  return Object.fromEntries(entries);
}

async function detectPackageManager(dirPath: string): Promise<"pnpm" | "yarn" | "bun" | "npm"> {
  if (await pathExists(path.join(dirPath, "pnpm-lock.yaml"))) {
    return "pnpm";
  }
  if (await pathExists(path.join(dirPath, "yarn.lock"))) {
    return "yarn";
  }
  if (
    (await pathExists(path.join(dirPath, "bun.lockb"))) ||
    (await pathExists(path.join(dirPath, "bun.lock")))
  ) {
    return "bun";
  }
  return "npm";
}

function pickScript(scripts: Record<string, string> | undefined): string | undefined {
  if (!scripts) {
    return undefined;
  }
  for (const scriptName of SCRIPT_PREFERENCE) {
    if (scripts[scriptName]) {
      return scriptName;
    }
  }
  const scriptNames = Object.keys(scripts);
  return scriptNames[0];
}

async function resolveEnvFile(dirPath: string): Promise<string | undefined> {
  for (const candidate of ENV_CANDIDATES) {
    if (await pathExists(path.join(dirPath, candidate))) {
      return candidate;
    }
  }
  return ".env";
}

async function detectServiceKind(
  dirPath: string,
  packageJson: PackageJson,
  scriptName: string,
): Promise<ServiceKind> {
  const script = packageJson.scripts?.[scriptName] ?? "";
  if (/\bnext\b/.test(script)) {
    return "next";
  }
  for (const configName of NEXT_CONFIG_FILES) {
    if (await pathExists(path.join(dirPath, configName))) {
      return "next";
    }
  }
  if (packageJson.dependencies?.next || packageJson.devDependencies?.next) {
    return "next";
  }
  if (/\bnest\b/.test(script) || packageJson.dependencies?.["@nestjs/core"]) {
    return "nest";
  }
  return "node";
}

async function resolveAppUrl(dirPath: string, envFile: string | undefined): Promise<string> {
  let port = 3000;
  if (envFile) {
    const content = await readEnvFile(path.isAbsolute(envFile) ? envFile : path.join(dirPath, envFile));
    const env = parseEnvFile(content);
    if (env.NEXT_PUBLIC_APP_URL?.startsWith("http")) {
      return env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
    }
    if (env.APP_URL?.startsWith("http")) {
      return env.APP_URL.replace(/\/$/, "");
    }
    if (env.PORT && /^\d+$/.test(env.PORT)) {
      port = Number(env.PORT);
    }
  }
  return `http://localhost:${port}`;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

async function buildServiceFromDirectory(
  dirPath: string,
  debugPort: number,
  idSeed: string,
): Promise<ServiceConfig | undefined> {
  const packageJson = await readPackageJson(dirPath);
  if (!packageJson) {
    return undefined;
  }

  const script = pickScript(packageJson.scripts);
  if (!script) {
    return undefined;
  }

  const packageManager = await detectPackageManager(dirPath);
  const folderName = path.basename(dirPath);
  const displayName = packageJson.name?.trim() || folderName;
  const idBase = slugify(idSeed || folderName) || `service-${debugPort}`;
  const envFile = await resolveEnvFile(dirPath);
  const kind = await detectServiceKind(dirPath, packageJson, script);

  return {
    id: idBase,
    name: displayName,
    cwd: path.resolve(dirPath),
    command: packageManager,
    args: ["run", script],
    envFile,
    kind,
    appUrl: kind === "next" ? await resolveAppUrl(dirPath, envFile) : undefined,
    source: "discovered",
    debug: {
      mode: "inspect",
      port: debugPort,
    },
  };
}

/** Public helper to build a service from an arbitrary folder (manual add). */
export async function createServiceFromDirectory(
  roots: ProjectRoots,
  dirPath: string,
  debugPort: number,
  source: "discovered" | "manual" = "manual",
): Promise<ServiceConfig | undefined> {
  const absolute = path.resolve(dirPath);
  const service = await buildServiceFromDirectory(absolute, debugPort, relativeSeed(roots, absolute));
  if (!service) {
    return undefined;
  }
  return { ...service, source, cwd: absolute };
}

async function listCandidateDirectories(roots: ProjectRoots): Promise<string[]> {
  if (roots.roots.length === 0) {
    return [];
  }

  if (roots.multiRoot) {
    return [...roots.roots];
  }

  const root = roots.roots[0];
  const candidates = [root];
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      entry.name.startsWith(".") ||
      SKIP_CHILD_DIRS.has(entry.name)
    ) {
      continue;
    }
    candidates.push(path.join(root, entry.name));
  }
  return candidates;
}

export function ensureUniqueIds(services: ServiceConfig[]): ServiceConfig[] {
  const seen = new Map<string, number>();
  return services.map((service) => {
    const count = seen.get(service.id) ?? 0;
    seen.set(service.id, count + 1);
    if (count === 0) {
      return service;
    }
    return {
      ...service,
      id: `${service.id}-${count + 1}`,
    };
  });
}

export async function discoverServices(roots: ProjectRoots): Promise<ServiceConfig[]> {
  const candidates = await listCandidateDirectories(roots);
  const discovered: ServiceConfig[] = [];
  let port = DEFAULT_DEBUG_PORT;

  for (const dirPath of candidates) {
    if (!(await isDirectory(dirPath))) {
      continue;
    }
    const service = await buildServiceFromDirectory(dirPath, port, relativeSeed(roots, dirPath));
    if (!service) {
      continue;
    }
    discovered.push(service);
    port += 1;
  }

  return ensureUniqueIds(discovered);
}

export function nextDebugPort(services: ServiceConfig[]): number {
  const used = new Set(
    services
      .map((service) => service.debug?.port)
      .filter((port): port is number => typeof port === "number"),
  );
  let port = DEFAULT_DEBUG_PORT;
  while (used.has(port)) {
    port += 1;
  }
  return port;
}

export function resolveServiceCwd(service: ServiceConfig): string {
  return service.cwd;
}

export function resolveEnvFilePath(serviceCwd: string, envFile: string): string {
  return path.isAbsolute(envFile) ? envFile : path.join(serviceCwd, envFile);
}
