import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";

export type PanelConfig = {
  hiddenCwds: string[];
  extraCwds: string[];
};

const CONFIG_DIR = ".devpanel";
const LEGACY_CONFIG_DIR = ".cursor-dev-panel";
const CONFIG_FILE = "config.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeCwd(cwd: string): string {
  return path.resolve(cwd);
}

function getConfigPath(dirName = CONFIG_DIR): string | undefined {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!root) {
    return undefined;
  }
  return path.join(root, dirName, CONFIG_FILE);
}

export function emptyPanelConfig(): PanelConfig {
  return { hiddenCwds: [], extraCwds: [] };
}

async function readConfigAt(configPath: string): Promise<PanelConfig | undefined> {
  try {
    const raw = await fs.readFile(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return emptyPanelConfig();
    }

    const hiddenCwds = Array.isArray(parsed.hiddenCwds)
      ? parsed.hiddenCwds.filter((entry): entry is string => typeof entry === "string").map(normalizeCwd)
      : [];
    const extraCwds = Array.isArray(parsed.extraCwds)
      ? parsed.extraCwds.filter((entry): entry is string => typeof entry === "string").map(normalizeCwd)
      : [];

    return {
      hiddenCwds: [...new Set(hiddenCwds)],
      extraCwds: [...new Set(extraCwds)],
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

export async function loadPanelConfig(): Promise<PanelConfig> {
  const configPath = getConfigPath();
  if (!configPath) {
    return emptyPanelConfig();
  }

  const current = await readConfigAt(configPath);
  if (current) {
    return current;
  }

  const legacyPath = getConfigPath(LEGACY_CONFIG_DIR);
  if (legacyPath) {
    const legacy = await readConfigAt(legacyPath);
    if (legacy) {
      return legacy;
    }
  }

  return emptyPanelConfig();
}

export async function savePanelConfig(config: PanelConfig): Promise<void> {
  const configPath = getConfigPath();
  if (!configPath) {
    throw new Error("No workspace folder open to save DevPanel config");
  }

  await fs.mkdir(path.dirname(configPath), { recursive: true });
  const payload: PanelConfig = {
    hiddenCwds: [...new Set(config.hiddenCwds.map(normalizeCwd))],
    extraCwds: [...new Set(config.extraCwds.map(normalizeCwd))],
  };
  await fs.writeFile(configPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

export function normalizeServiceCwd(cwd: string): string {
  return normalizeCwd(cwd);
}
