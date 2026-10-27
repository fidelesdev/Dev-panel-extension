import * as fs from "node:fs/promises";
import * as path from "node:path";
import { compactServiceOverride, parseServiceOverrides } from "./serviceOverrides";
import type { ServiceOverride } from "./types";

export type PanelConfig = {
  hiddenCwds: string[];
  extraCwds: string[];
  /** Per-service customizations keyed by normalized cwd. */
  services: Record<string, ServiceOverride>;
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

function getConfigPath(projectRoot: string, dirName = CONFIG_DIR): string {
  return path.join(projectRoot, dirName, CONFIG_FILE);
}

export function emptyPanelConfig(): PanelConfig {
  return { hiddenCwds: [], extraCwds: [], services: {} };
}

function normalizeServiceKeys(
  services: Record<string, ServiceOverride>,
): Record<string, ServiceOverride> {
  const normalized: Record<string, ServiceOverride> = {};
  for (const [cwd, override] of Object.entries(services)) {
    const compacted = compactServiceOverride(override);
    if (compacted) {
      normalized[normalizeCwd(cwd)] = compacted;
    }
  }
  return normalized;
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
      services: normalizeServiceKeys(parseServiceOverrides(parsed.services)),
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

export async function loadPanelConfig(projectRoot: string): Promise<PanelConfig> {
  const current = await readConfigAt(getConfigPath(projectRoot));
  if (current) {
    return current;
  }
  const legacy = await readConfigAt(getConfigPath(projectRoot, LEGACY_CONFIG_DIR));
  return legacy ?? emptyPanelConfig();
}

export async function savePanelConfig(projectRoot: string, config: PanelConfig): Promise<void> {
  const configPath = getConfigPath(projectRoot);
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  const services = normalizeServiceKeys(config.services);
  const payload = {
    hiddenCwds: [...new Set(config.hiddenCwds.map(normalizeCwd))],
    extraCwds: [...new Set(config.extraCwds.map(normalizeCwd))],
    ...(Object.keys(services).length ? { services } : {}),
  };
  await fs.writeFile(configPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

export function normalizeServiceCwd(cwd: string): string {
  return normalizeCwd(cwd);
}
