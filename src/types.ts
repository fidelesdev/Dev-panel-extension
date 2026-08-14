export type DebugMode = "inspect" | "inspect-brk";

export type ServiceKind = "next" | "nest" | "node";

export type NextDebugTarget = "server" | "client" | "full";

export type DebugBrowser = "chrome" | "msedge";

export type ServiceDebugConfig = {
  mode: DebugMode;
  port: number;
};

export type ServiceConfig = {
  id: string;
  name: string;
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

export type ServiceRuntimeState = {
  status: ServiceStatus;
  pid?: number;
  debugPort?: number;
};
