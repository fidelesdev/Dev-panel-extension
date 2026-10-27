import {
  ACTION_COLORS,
  BUILTIN_ACTION_IDS,
  COMMAND_BUILTIN_ACTION_IDS,
  DEFAULT_BUILTIN_COLORS,
  type ActionColor,
  type BuiltinActionId,
  type BuiltinActionOverride,
  type CustomAction,
  type ServiceOverride,
} from "./types";

export type BuiltinCommandDefaults = Record<(typeof COMMAND_BUILTIN_ACTION_IDS)[number], string>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

export function parseActionColor(value: unknown): ActionColor | undefined {
  return ACTION_COLORS.find((color) => color === value);
}

function isCommandAction(actionId: BuiltinActionId): boolean {
  return COMMAND_BUILTIN_ACTION_IDS.some((commandActionId) => commandActionId === actionId);
}

export function parseBuiltinOverrides(
  value: unknown,
): Partial<Record<BuiltinActionId, BuiltinActionOverride>> {
  if (!isRecord(value)) {
    return {};
  }
  const builtins: Partial<Record<BuiltinActionId, BuiltinActionOverride>> = {};
  for (const actionId of BUILTIN_ACTION_IDS) {
    const entry = value[actionId];
    if (!isRecord(entry)) {
      continue;
    }
    const color = parseActionColor(entry.color);
    const command = isCommandAction(actionId) ? readTrimmedString(entry.command) : undefined;
    builtins[actionId] = { color, command };
  }
  return builtins;
}

export function parseCustomActions(value: unknown): CustomAction[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seenIds = new Set<string>();
  const actions: CustomAction[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }
    const label = readTrimmedString(entry.label);
    const command = readTrimmedString(entry.command);
    if (!label || !command) {
      continue;
    }
    let id = readTrimmedString(entry.id) ?? generateActionId();
    while (seenIds.has(id)) {
      id = generateActionId();
    }
    seenIds.add(id);
    actions.push({
      id,
      label,
      command,
      color: parseActionColor(entry.color) ?? "secondary",
    });
  }
  return actions;
}

export function parseServiceOverride(value: unknown): ServiceOverride | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return compactServiceOverride({
    name: readTrimmedString(value.name),
    builtins: parseBuiltinOverrides(value.builtins),
    customActions: parseCustomActions(value.customActions),
  });
}

export function parseServiceOverrides(value: unknown): Record<string, ServiceOverride> {
  if (!isRecord(value)) {
    return {};
  }
  const overrides: Record<string, ServiceOverride> = {};
  for (const [cwd, entry] of Object.entries(value)) {
    const override = parseServiceOverride(entry);
    if (override) {
      overrides[cwd] = override;
    }
  }
  return overrides;
}

/**
 * Drops anything equal to the detected default so the config only stores real customizations.
 */
export function compactServiceOverride(
  override: ServiceOverride,
  defaults?: { name?: string; commands?: BuiltinCommandDefaults },
): ServiceOverride | undefined {
  const name = override.name?.trim();
  const keepName = name && name !== defaults?.name ? name : undefined;

  const builtins: Partial<Record<BuiltinActionId, BuiltinActionOverride>> = {};
  for (const actionId of BUILTIN_ACTION_IDS) {
    const entry = override.builtins?.[actionId];
    if (!entry) {
      continue;
    }
    const color = entry.color && entry.color !== DEFAULT_BUILTIN_COLORS[actionId] ? entry.color : undefined;
    const command = compactCommand(actionId, entry.command, defaults?.commands);
    if (color || command) {
      builtins[actionId] = { ...(color ? { color } : {}), ...(command ? { command } : {}) };
    }
  }

  const customActions = override.customActions ?? [];
  const compacted: ServiceOverride = {
    ...(keepName ? { name: keepName } : {}),
    ...(Object.keys(builtins).length ? { builtins } : {}),
    ...(customActions.length ? { customActions } : {}),
  };
  return Object.keys(compacted).length ? compacted : undefined;
}

function compactCommand(
  actionId: BuiltinActionId,
  command: string | undefined,
  defaults: BuiltinCommandDefaults | undefined,
): string | undefined {
  if (actionId !== "start" && actionId !== "debug") {
    return undefined;
  }
  const trimmed = command?.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed === defaults?.[actionId] ? undefined : trimmed;
}

function generateActionId(): string {
  return `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
