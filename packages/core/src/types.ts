export type DebugMode = "inspect" | "inspect-brk";

export type ServiceKind = "next" | "nest" | "node";

export type NextDebugTarget = "server" | "client" | "full";

export type DebugBrowser = "chrome" | "msedge";

export type ServiceDebugConfig = {
  mode: DebugMode;
  port: number;
};

export const ACTION_COLORS = [
  "primary",
  "secondary",
  "blue",
  "green",
  "yellow",
  "orange",
  "red",
  "purple",
] as const;

export type ActionColor = (typeof ACTION_COLORS)[number];

export const BUILTIN_ACTION_IDS = ["start", "debug", "restart", "stop", "clear", "editEnv"] as const;

export type BuiltinActionId = (typeof BUILTIN_ACTION_IDS)[number];

export const COMMAND_BUILTIN_ACTION_IDS = ["start", "debug"] as const satisfies readonly BuiltinActionId[];

export const DEFAULT_BUILTIN_COLORS: Record<BuiltinActionId, ActionColor> = {
  start: "primary",
  debug: "primary",
  restart: "secondary",
  stop: "secondary",
  clear: "secondary",
  editEnv: "secondary",
};

export type BuiltinActionOverride = {
  color?: ActionColor;
  /** Only honored for `start` and `debug`. */
  command?: string;
};

export type CustomAction = {
  id: string;
  label: string;
  command: string;
  color: ActionColor;
};

export type ServiceOverride = {
  name?: string;
  builtins?: Partial<Record<BuiltinActionId, BuiltinActionOverride>>;
  customActions?: CustomAction[];
};

export type ServiceConfig = {
  id: string;
  name: string;
  /** Name from discovery, before any user override. */
  detectedName?: string;
  override?: ServiceOverride;
  cwd: string;
  command: string;
  args?: string[];
  envFile?: string;
  env?: Record<string, string>;
  debug?: ServiceDebugConfig;
  kind: ServiceKind;
  /** App URL for Next client/full-stack browser debug */
  appUrl?: string;
  source: "discovered" | "manual";
};

export type DebugOptions = {
  nextTarget?: NextDebugTarget;
  browser?: DebugBrowser;
};

export type ServiceStatus = "stopped" | "running" | "debugging";

/** How the last run of a stopped service ended. */
export type ServiceExit = {
  code: number | null;
  signal: string | null;
  /** Epoch milliseconds. */
  at: number;
  /** Stopped on request (panel, agent, restart) rather than exiting on its own. */
  requested: boolean;
};

export type ServiceRuntimeState = {
  status: ServiceStatus;
  pid?: number;
  debugPort?: number;
  /** URL the process announced in its output (e.g. Next/Vite `Local:`), which may differ from the configured one. */
  url?: string;
  /** Present while stopped after at least one run in this session. */
  lastExit?: ServiceExit;
};

/** Whole process tree of a running service. */
export type ResourceUsage = {
  /** Share of the whole machine (all cores), 0–100. */
  cpuPercent: number;
  memoryBytes: number;
};

export type LogLine = {
  serviceId: string;
  stream: "stdout" | "stderr" | "system";
  text: string;
  timestamp: number;
};

export type GithubJob = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
};

export type GithubActionsSnapshot = {
  available: boolean;
  loading?: boolean;
  error?: string;
  repo?: string;
  branch?: string;
  run?: {
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    url: string;
    event: string;
    updatedAt: string;
  };
  jobs: GithubJob[];
};
