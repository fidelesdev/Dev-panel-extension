import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ServiceConfig } from "./types";

export const DEBUG_PORT_PLACEHOLDER = "${debugPort}";

export type DebugSpawnPlan = {
  command: string;
  args: string[];
  /** When true, ProcessManager adds NODE_OPTIONS=--inspect=PORT */
  injectNodeOptions: boolean;
  description: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readScripts(cwd: string): Promise<Record<string, string>> {
  try {
    const raw = await fs.readFile(path.join(cwd, "package.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !isRecord(parsed.scripts)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed.scripts).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

function tokenize(script: string): string[] {
  const tokens: string[] = [];
  const pattern = /"([^"\\]|\\.)*"|'([^'\\]|\\.)*'|[^\s]+/g;
  for (const match of script.matchAll(pattern)) {
    let token = match[0];
    if (
      (token.startsWith('"') && token.endsWith('"')) ||
      (token.startsWith("'") && token.endsWith("'"))
    ) {
      token = token.slice(1, -1);
    }
    tokens.push(token);
  }
  return tokens;
}

function scriptNameFromService(service: ServiceConfig): string | undefined {
  const args = service.args ?? [];
  const runIndex = args.findIndex((arg) => arg === "run");
  if (runIndex >= 0 && args[runIndex + 1]) {
    return args[runIndex + 1];
  }
  return undefined;
}

function stripNestBinary(tokens: string[]): string[] {
  if (tokens.length === 0) {
    return tokens;
  }
  const first = tokens[0];
  if (first === "nest" || first.endsWith("/nest") || first.endsWith("\\nest")) {
    return tokens.slice(1);
  }
  if (first === "npx" && tokens[1] === "nest") {
    return tokens.slice(2);
  }
  return tokens;
}

function buildNestDebugArgs(script: string, port: string): string[] | undefined {
  if (!/\bnest\b/.test(script)) {
    return undefined;
  }

  let tokens = stripNestBinary(tokenize(script));
  tokens = tokens.filter(
    (token) => token !== "--debug" && !token.startsWith("--debug=") && token !== "-d",
  );

  const startIndex = tokens.indexOf("start");
  if (startIndex >= 0) {
    tokens.splice(startIndex + 1, 0, `--debug=${port}`);
  } else {
    tokens = ["start", `--debug=${port}`, ...tokens];
  }

  return tokens;
}

function nestRunner(packageManager: string): { command: string; prefixArgs: string[] } {
  switch (packageManager) {
    case "pnpm":
      return { command: "pnpm", prefixArgs: ["exec", "nest"] };
    case "yarn":
      return { command: "yarn", prefixArgs: ["exec", "nest"] };
    case "bun":
      return { command: "bunx", prefixArgs: ["nest"] };
    default:
      return { command: "npx", prefixArgs: ["nest"] };
  }
}

function buildNextDebugArgs(script: string): string[] | undefined {
  if (!/\bnext\b/.test(script)) {
    return undefined;
  }
  const tokens = tokenize(script);
  const nextIndex = tokens.findIndex(
    (token) => token === "next" || token.endsWith("/next") || token.endsWith("\\next"),
  );
  if (nextIndex < 0) {
    return undefined;
  }
  return tokens.slice(nextIndex + 1);
}

/**
 * Nest --watch + NODE_OPTIONS=--inspect binds the inspector on the CLI parent,
 * then the forked app fails with "address already in use" and breakpoints miss.
 * Prefer `nest start --debug=PORT` so only the app process listens.
 */
export async function resolveDebugSpawnPlan(
  service: ServiceConfig,
  debugPort: number,
): Promise<DebugSpawnPlan> {
  return buildDebugSpawnPlan(service, String(debugPort));
}

/** Default debug command shown to the user, with the port as `${debugPort}`. */
export async function describeDefaultDebugCommand(service: ServiceConfig): Promise<string> {
  const plan = await buildDebugSpawnPlan(service, DEBUG_PORT_PLACEHOLDER);
  return formatCommandLine(plan.command, plan.args);
}

export function describeDefaultStartCommand(service: ServiceConfig): string {
  return formatCommandLine(service.command, service.args ?? []);
}

export function formatCommandLine(command: string, args: string[]): string {
  return [command, ...args].map(quoteShellToken).join(" ");
}

function quoteShellToken(token: string): string {
  if (token && !/[\s"'\\]/.test(token)) {
    return token;
  }
  return `"${token.replace(/(["\\])/g, "\\$1")}"`;
}

async function buildDebugSpawnPlan(
  service: ServiceConfig,
  debugPort: string,
): Promise<DebugSpawnPlan> {
  const scriptName = scriptNameFromService(service);
  const scripts = await readScripts(service.cwd);
  const script = scriptName ? scripts[scriptName] : undefined;

  if (script) {
    const nestArgs = buildNestDebugArgs(script, debugPort);
    if (nestArgs) {
      const runner = nestRunner(service.command);
      return {
        command: runner.command,
        args: [...runner.prefixArgs, ...nestArgs],
        injectNodeOptions: false,
        description: `${runner.command} ${[...runner.prefixArgs, ...nestArgs].join(" ")}`,
      };
    }

    const nextArgs = buildNextDebugArgs(script);
    if (nextArgs) {
      return {
        command: "node",
        args: [`--inspect=${debugPort}`, path.join(service.cwd, "node_modules", "next", "dist", "bin", "next"), ...nextArgs],
        injectNodeOptions: false,
        description: `node --inspect=${debugPort} next ${nextArgs.join(" ")}`,
      };
    }
  }

  return {
    command: service.command,
    args: service.args ?? [],
    injectNodeOptions: true,
    description: `${service.command} ${(service.args ?? []).join(" ")} (NODE_OPTIONS --inspect=${debugPort})`,
  };
}
