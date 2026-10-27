import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { McpClientId, McpClientInfo, McpInstallStatus, McpOverview } from "@devpanel/core";

const SERVER_NAME = "fdls-devpanel";
const CLI_TIMEOUT_MS = 30_000;
const execFileAsync = promisify(execFile);

type LaunchSpec = { command: string; args: string[] };

type McpClient = {
  id: McpClientId;
  label: string;
  configPath: string;
  detect(): boolean;
  readEntry(): Promise<unknown>;
  /** `null` removes the registration. */
  writeEntry(spec: LaunchSpec | null): Promise<void>;
};

const configSchema = z.record(z.string(), z.unknown());
const serversSchema = z.record(z.string(), z.unknown());
const entrySchema = z.object({ command: z.string(), args: z.array(z.string()).optional() });

function home(...segments: string[]): string {
  return path.join(os.homedir(), ...segments);
}

function configHome(...segments: string[]): string {
  return path.join(process.env.XDG_CONFIG_HOME || home(".config"), ...segments);
}

/** Agent configs hold credentials: never echo their content, only our own entry. */
async function readConfig(file: string): Promise<Record<string, unknown>> {
  let raw: string;
  try {
    raw = await fs.promises.readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return {};
    throw error;
  }
  if (!raw.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${file} não é um JSON válido; corrija o arquivo antes de continuar`);
  }
  const config = configSchema.safeParse(parsed);
  if (!config.success) throw new Error(`${file} não contém um objeto JSON`);
  return config.data;
}

function serversOf(file: string, config: Record<string, unknown>): Record<string, unknown> {
  if (config.mcpServers === undefined) return {};
  const servers = serversSchema.safeParse(config.mcpServers);
  if (!servers.success) throw new Error(`"mcpServers" em ${file} não é um objeto`);
  return servers.data;
}

/** Keeps a `.bak`, preserves the file mode and swaps atomically so a crash never truncates it. */
async function writeConfig(file: string, config: Record<string, unknown>): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const stat = await fs.promises.stat(file).catch(() => null);
  if (stat) await fs.promises.copyFile(file, `${file}.bak`);
  const temp = `${file}.${process.pid}.tmp`;
  await fs.promises.writeFile(temp, `${JSON.stringify(config, null, 2)}\n`, {
    mode: stat ? stat.mode & 0o777 : 0o600,
  });
  await fs.promises.rename(temp, file);
}

function jsonConfigClient(
  id: McpClientId,
  label: string,
  configPath: string,
  detectPath: string,
): McpClient {
  return {
    id,
    label,
    configPath,
    detect: () => fs.existsSync(detectPath),
    readEntry: async () => serversOf(configPath, await readConfig(configPath))[SERVER_NAME],
    writeEntry: async (spec) => {
      const config = await readConfig(configPath);
      const servers = { ...serversOf(configPath, config) };
      if (spec) servers[SERVER_NAME] = { command: spec.command, args: spec.args };
      else delete servers[SERVER_NAME];
      await writeConfig(configPath, { ...config, mcpServers: servers });
    },
  };
}

function findExecutable(name: string, extraDirs: string[]): string | null {
  const dirs = [...(process.env.PATH ?? "").split(path.delimiter), ...extraDirs].filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

async function runCli(binary: string, args: string[]): Promise<void> {
  try {
    await execFileAsync(binary, args, { timeout: CLI_TIMEOUT_MS, cwd: os.homedir() });
  } catch (error) {
    const stderr = error instanceof Error && "stderr" in error ? String(error.stderr).trim() : "";
    throw new Error(`${path.basename(binary)} ${args.slice(0, 2).join(" ")} falhou: ${stderr || String(error)}`);
  }
}

/** User scope lives in ~/.claude.json, but writes go through the CLI it owns. */
function claudeCodeClient(): McpClient {
  const configPath = home(".claude.json");
  const binary = () => findExecutable("claude", [home(".local", "bin"), home(".claude", "local")]);
  const readEntry = async () => serversOf(configPath, await readConfig(configPath))[SERVER_NAME];
  return {
    id: "claudeCode",
    label: "Claude Code",
    configPath,
    detect: () => binary() !== null,
    readEntry,
    writeEntry: async (spec) => {
      const cli = binary();
      if (!cli) throw new Error("CLI do Claude Code (claude) não encontrado");
      if ((await readEntry()) !== undefined) {
        await runCli(cli, ["mcp", "remove", "--scope", "user", SERVER_NAME]);
      }
      if (spec) {
        await runCli(cli, ["mcp", "add", "--scope", "user", SERVER_NAME, "--", spec.command, ...spec.args]);
      }
    },
  };
}

function statusOf(entry: unknown, spec: LaunchSpec): McpInstallStatus {
  if (entry === undefined) return "missing";
  const parsed = entrySchema.safeParse(entry);
  const args = parsed.success ? (parsed.data.args ?? []) : [];
  const matches =
    parsed.success &&
    parsed.data.command === spec.command &&
    args.length === spec.args.length &&
    args.every((arg, index) => arg === spec.args[index]);
  return matches ? "installed" : "outdated";
}

/** Registers `<app> --mcp` as the `fdls-devpanel` MCP server in the AI agents found on this machine. */
export class McpInstaller {
  private readonly spec: LaunchSpec;
  private readonly clients: McpClient[] = [
    jsonConfigClient("cursor", "Cursor", home(".cursor", "mcp.json"), home(".cursor")),
    claudeCodeClient(),
    jsonConfigClient(
      "claudeDesktop",
      "Claude Desktop",
      configHome("Claude", "claude_desktop_config.json"),
      configHome("Claude"),
    ),
  ];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(appExe: string) {
    this.spec = { command: appExe, args: ["--mcp"] };
  }

  async overview(): Promise<McpOverview> {
    const detected = this.clients.filter((client) => client.detect());
    return {
      serverName: SERVER_NAME,
      command: this.spec.command,
      args: this.spec.args,
      clients: await Promise.all(
        detected.map((client) =>
          this.describe(client).catch(
            (error: unknown): McpClientInfo => ({
              id: client.id,
              label: client.label,
              configPath: client.configPath,
              status: "missing",
              error: error instanceof Error ? error.message : String(error),
            }),
          ),
        ),
      ),
    };
  }

  install(id: McpClientId): Promise<McpClientInfo> {
    return this.serialize(id, (client) => client.writeEntry(this.spec));
  }

  uninstall(id: McpClientId): Promise<McpClientInfo> {
    return this.serialize(id, (client) => client.writeEntry(null));
  }

  /** One write at a time: two clicks must not race on the same config file. */
  private serialize(id: McpClientId, change: (client: McpClient) => Promise<void>): Promise<McpClientInfo> {
    const client = this.clients.find((candidate) => candidate.id === id);
    if (!client) return Promise.reject(new Error(`Agente desconhecido: ${id}`));
    const run = this.queue.then(async () => {
      await change(client);
      return this.describe(client);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async describe(client: McpClient): Promise<McpClientInfo> {
    return {
      id: client.id,
      label: client.label,
      configPath: client.configPath,
      status: statusOf(await client.readEntry(), this.spec),
    };
  }
}
