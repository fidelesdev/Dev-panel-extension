import { z } from "zod";
import type {
  ActionColor,
  BuiltinActionId,
  CustomAction,
  GithubActionsSnapshot,
  LogLine,
  NextDebugTarget,
  ResourceUsage,
  ServiceConfig,
  ServiceRuntimeState,
} from "./types";

export type ProjectInfo = {
  id: string;
  name: string;
  root: string;
  /** Visible services in the project. */
  serviceCount?: number;
  /** Services currently running or debugging. */
  activeCount?: number;
};

export type HiddenServiceInfo = {
  cwd: string;
  name: string;
};

export type ServiceActionsSnapshot = {
  colors: Record<BuiltinActionId, ActionColor>;
  startCommand: string | null;
  debugCommand: string | null;
  defaultStartCommand: string;
  defaultDebugCommand: string;
  custom: CustomAction[];
};

export type ServiceSnapshot = {
  id: string;
  name: string;
  detectedName: string;
  cwd: string;
  commandLabel: string;
  actions: ServiceActionsSnapshot;
  state: ServiceRuntimeState;
  envFile: string | null;
  logs: LogLine[];
  kind: ServiceConfig["kind"];
  appUrl: string | null;
  source: ServiceConfig["source"];
  github?: GithubActionsSnapshot;
  /** Latest CPU/RAM sample while running (absent when stopped or unsupported). */
  usage?: ResourceUsage;
};

export type ProjectSnapshot = {
  projectId: string;
  services: ServiceSnapshot[];
  hidden: HiddenServiceInfo[];
};

export type Capabilities = {
  /** Desktop shows a project sidebar; the extension has a single implicit project. */
  multiProject: boolean;
  nextDebugTargets: NextDebugTarget[];
  /** `native` opens the env file in the host editor; `embedded` uses the panel modal. */
  envEditor: "native" | "embedded";
  devTools: boolean;
  /** Host can register its MCP server in AI agents (`mcp.*` methods). */
  mcpInstaller?: boolean;
};

export const MCP_CLIENT_IDS = ["cursor", "claudeCode", "claudeDesktop"] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];

/** `outdated`: registered, but pointing at another executable or arguments. */
export type McpInstallStatus = "installed" | "missing" | "outdated";

export type McpClientInfo = {
  id: McpClientId;
  label: string;
  configPath: string;
  status: McpInstallStatus;
  /** Config could not be read (e.g. invalid JSON); status is unknown. */
  error?: string;
};

export type McpOverview = {
  serverName: string;
  command: string;
  args: string[];
  /** Only agents detected on this machine. */
  clients: McpClientInfo[];
};

export type InspectorInfo = {
  port: number;
  devtoolsUrl: string | null;
};

const projectRef = z.object({ projectId: z.string().min(1) });
const serviceRef = projectRef.extend({ serviceId: z.string().min(1) });
const terminalSize = { cols: z.number().int().positive(), rows: z.number().int().positive() };

export const requestSchemas = {
  "app.capabilities": z.object({}),
  "projects.list": z.object({}),
  "projects.add": z.object({ root: z.string().min(1) }),
  "projects.remove": projectRef,
  "projects.reorder": z.object({ projectIds: z.array(z.string()) }),
  "project.snapshot": projectRef,
  "project.addManual": projectRef.extend({ cwd: z.string().min(1) }),
  "project.unhide": projectRef.extend({ cwd: z.string().min(1) }),
  "service.get": serviceRef,
  "service.start": serviceRef,
  "service.stop": serviceRef,
  "service.restart": serviceRef,
  "service.debug": serviceRef.extend({
    nextTarget: z.enum(["server", "client", "full"]).optional(),
    browser: z.enum(["chrome", "msedge"]).optional(),
  }),
  "service.clearLogs": serviceRef,
  "service.hide": serviceRef,
  "service.removeManual": serviceRef,
  "service.rename": serviceRef.extend({ name: z.string() }),
  "service.saveActions": serviceRef.extend({ builtins: z.unknown(), customActions: z.unknown() }),
  "service.runCustomAction": serviceRef.extend({ actionId: z.string().min(1) }),
  "service.openEnv": serviceRef,
  "env.read": serviceRef,
  "env.write": serviceRef.extend({ content: z.string() }),
  "debug.inspector": serviceRef,
  "terminal.attach": serviceRef.extend(terminalSize),
  "terminal.read": serviceRef,
  "terminal.input": serviceRef.extend({ data: z.string() }),
  "terminal.resize": serviceRef.extend(terminalSize),
  "terminal.detach": serviceRef,
  "github.refresh": serviceRef,
  "github.jobLogs": serviceRef.extend({ runId: z.number(), jobId: z.number() }),
  "host.pickFolder": z.object({}),
  "host.openUrl": z.object({ url: z.string().url() }),
  "host.clipboardWrite": z.object({ text: z.string() }),
  "host.clipboardRead": z.object({}),
  "mcp.overview": z.object({}),
  "mcp.install": z.object({ client: z.enum(MCP_CLIENT_IDS) }),
  "mcp.uninstall": z.object({ client: z.enum(MCP_CLIENT_IDS) }),
} as const;

export type Method = keyof typeof requestSchemas;

export type MethodParams<M extends Method> = z.infer<(typeof requestSchemas)[M]>;

export type MethodResults = {
  "app.capabilities": Capabilities;
  "projects.list": ProjectInfo[];
  "projects.add": ProjectInfo;
  "projects.remove": void;
  "projects.reorder": void;
  "project.snapshot": ProjectSnapshot;
  "project.addManual": void;
  "project.unhide": void;
  "service.get": ServiceSnapshot;
  "service.start": void;
  "service.stop": void;
  "service.restart": void;
  "service.debug": void;
  "service.clearLogs": void;
  "service.hide": void;
  "service.removeManual": void;
  "service.rename": void;
  "service.saveActions": void;
  "service.runCustomAction": void;
  "service.openEnv": void;
  "env.read": { path: string; content: string };
  "env.write": void;
  "debug.inspector": InspectorInfo;
  "terminal.attach": { scrollback: string };
  "terminal.read": { scrollback: string | null };
  "terminal.input": void;
  "terminal.resize": void;
  "terminal.detach": void;
  "github.refresh": GithubActionsSnapshot;
  "github.jobLogs": string;
  "host.pickFolder": string | null;
  "host.openUrl": void;
  "host.clipboardWrite": void;
  "host.clipboardRead": string;
  "mcp.overview": McpOverview;
  "mcp.install": McpClientInfo;
  "mcp.uninstall": McpClientInfo;
};

export type MethodResult<M extends Method> = MethodResults[M];

export type MethodHandler<M extends Method> = (
  params: MethodParams<M>,
) => Promise<MethodResult<M>> | MethodResult<M>;

export type MethodHandlers = { [M in Method]?: MethodHandler<M> };

type ServicePayload = { projectId: string; serviceId: string };

export type PanelEventMap = {
  "projects.changed": { projects: ProjectInfo[] };
  "project.snapshot": ProjectSnapshot;
  "service.updated": { projectId: string; service: ServiceSnapshot };
  "service.state": ServicePayload & { state: ServiceRuntimeState };
  "service.logs": ServicePayload & { lines: LogLine[] };
  "service.logsCleared": ServicePayload;
  "service.usage": ServicePayload & { usage: ResourceUsage };
  "terminal.data": ServicePayload & { data: string };
  "terminal.exit": ServicePayload & { exitCode: number };
  "github.updated": ServicePayload & { github: GithubActionsSnapshot };
};

export type PanelEventName = keyof PanelEventMap;

export type PanelEvent = {
  [E in PanelEventName]: { event: E; payload: PanelEventMap[E] };
}[PanelEventName];

export type RequestEnvelope = { kind: "request"; id: number; method: string; params: unknown };

export type ResponseEnvelope =
  | { kind: "response"; id: number; ok: true; result: unknown }
  | { kind: "response"; id: number; ok: false; error: string };

export type EventEnvelope = { kind: "event" } & PanelEvent;

export function isMethod(value: string): value is Method {
  return Object.prototype.hasOwnProperty.call(requestSchemas, value);
}

export function parseParams<M extends Method>(method: M, rawParams: unknown): MethodParams<M> {
  // TS cannot correlate a generic key with the schema table; the schema itself is the guarantee.
  return requestSchemas[method].parse(rawParams ?? {}) as MethodParams<M>;
}
