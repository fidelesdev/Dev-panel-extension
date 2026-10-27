import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type { LogLine, ServiceSnapshot } from "@devpanel/core";
import { registerConfigTools } from "./configTools";
import { locateService, loadProjects, type LocatedService } from "./selectors";
import {
  client,
  delay,
  describeService,
  json,
  projectParam,
  safely,
  serviceParam,
  serviceRef,
  tailText,
  waitParam,
} from "./toolkit";

// stdout is the MCP stdio channel.
console.log = console.error;
console.info = console.error;

const POLL_INTERVAL_MS = 500;
const SETTLE_MS = 4_000;
const RECENT_LOG_LINES = 40;

const server = new McpServer(
  { name: "fdls-devpanel", title: "Fdls DevPanel", version: "0.2.0" },
  {
    instructions: [
      "Controls the local Node services managed by the Fdls DevPanel desktop app.",
      "Everything runs inside the app: whatever you start, debug, stop or edit here shows up live in the panel, and vice versa.",
      "Start with list_services (optionally filtered by project path, e.g. your workspace folder): it returns visible and hidden services.",
      "Use add_project when the user's repository is not listed yet.",
      "You can do anything the panel does: hide/show, add/remove manual services, rename, edit actions, edit the env file, use the terminal and check GitHub Actions.",
      "Services and projects accept an id, a name or a folder path.",
    ].join(" "),
  },
);

function formatLogs(
  lines: LogLine[],
  options: { limit: number; contains?: string; stream?: LogLine["stream"] },
): string {
  const needle = options.contains?.toLowerCase();
  const filtered = lines.filter(
    (line) =>
      (!options.stream || line.stream === options.stream) &&
      (!needle || line.text.toLowerCase().includes(needle)),
  );
  return filtered
    .slice(-options.limit)
    .map((line) => `${new Date(line.timestamp).toTimeString().slice(0, 8)} [${line.stream}] ${line.text}`)
    .join("\n");
}

async function respondsHttp(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1500), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

type ReadyOutcome = "ready" | "running" | "exited" | "timeout";

/** Polls the service until its URL answers (or it settles / exits / times out). */
async function waitForReady(
  located: LocatedService,
  timeoutSeconds: number,
): Promise<{ outcome: ReadyOutcome; service: ServiceSnapshot }> {
  const started = Date.now();
  const deadline = started + timeoutSeconds * 1000;
  const settleAt = started + Math.min(SETTLE_MS, timeoutSeconds * 1000);
  for (;;) {
    const service = await client.request("service.get", serviceRef(located));
    if (service.state.status === "stopped") {
      return { outcome: "exited", service };
    }
    // The configured URL may belong to another process (the dev server fell back to a free port),
    // so trust it only once the service had time to announce the URL it actually bound.
    const settled = Date.now() >= settleAt;
    const probeUrl = service.state.url ?? (settled ? service.appUrl : null);
    if (probeUrl ? await respondsHttp(probeUrl) : settled && !service.appUrl) {
      return { outcome: probeUrl ? "ready" : "running", service };
    }
    if (Date.now() >= deadline) {
      return { outcome: "timeout", service };
    }
    await delay(POLL_INTERVAL_MS);
  }
}

const OUTCOME_MESSAGES: Record<ReadyOutcome, string> = {
  ready: "Service is up and its URL responds.",
  running: "Service is running (no URL to probe; check recentLogs).",
  exited: "Service exited right after starting; see recentLogs.",
  timeout: "Service is still running but its URL did not respond yet; check recentLogs.",
};

async function reportAfterLaunch(located: LocatedService, waitSeconds: number | undefined) {
  const { outcome, service } = await waitForReady(located, waitSeconds ?? 15);
  return json(
    {
      outcome,
      message: OUTCOME_MESSAGES[outcome],
      service: describeService(located.project, service),
      recentLogs: formatLogs(service.logs, { limit: RECENT_LOG_LINES }),
    },
    outcome === "exited",
  );
}

server.registerTool(
  "list_projects",
  {
    title: "List DevPanel projects",
    description: "Projects (folders or .code-workspace files) open in the DevPanel app, with service counts.",
    annotations: { readOnlyHint: true },
  },
  () =>
    safely(async () => {
      const views = await loadProjects(client);
      return json(
        views.map(({ project, snapshot }) => ({
          id: project.id,
          name: project.name,
          root: project.root,
          services: snapshot.services.length,
          hidden: snapshot.hidden.length,
          active: snapshot.services.filter((service) => service.state.status !== "stopped").length,
        })),
      );
    }),
);

server.registerTool(
  "add_project",
  {
    title: "Add project to DevPanel",
    description:
      "Registers a folder or a .code-workspace file as a DevPanel project (it appears in the panel sidebar) and returns its services.",
    inputSchema: { path: z.string().describe("Absolute path of the folder or .code-workspace file") },
  },
  ({ path }) =>
    safely(async () => {
      const project = await client.request("projects.add", { root: path });
      const snapshot = await client.request("project.snapshot", { projectId: project.id });
      return json({
        project,
        services: snapshot.services.map((service) => describeService(project, service)),
      });
    }),
);

server.registerTool(
  "list_services",
  {
    title: "List services",
    description:
      "Services of the DevPanel projects in two lists: `visible` (shown in the panel, with live status, pid, debug port, URL, " +
      "command and custom actions) and `hidden` (hidden by the user; bring one back with show_service).",
    inputSchema: { project: projectParam },
    annotations: { readOnlyHint: true },
  },
  ({ project }) =>
    safely(async () => {
      const views = await loadProjects(client, project);
      return json({
        visible: views.flatMap((view) =>
          view.snapshot.services.map((service) => describeService(view.project, service)),
        ),
        hidden: views.flatMap((view) =>
          view.snapshot.hidden.map((hidden) => ({
            project: view.project.name,
            projectId: view.project.id,
            service: hidden.name,
            cwd: hidden.cwd,
          })),
        ),
      });
    }),
);

server.registerTool(
  "start_service",
  {
    title: "Start service",
    description:
      "Starts a service exactly like the panel's Start button and waits until it is ready. Returns status and recent logs.",
    inputSchema: { service: serviceParam, project: projectParam, waitSeconds: waitParam },
  },
  ({ service, project, waitSeconds }) =>
    safely(async () => {
      const located = await locateService(client, service, project);
      if (located.service.state.status !== "stopped") {
        return json({
          outcome: "already-running",
          message: `Service is already ${located.service.state.status}. Use restart_service to restart it.`,
          service: describeService(located.project, located.service),
        });
      }
      await client.request("service.start", serviceRef(located));
      return reportAfterLaunch(located, waitSeconds);
    }),
);

server.registerTool(
  "stop_service",
  {
    title: "Stop service",
    description: "Stops a running or debugging service (kills its whole process tree).",
    inputSchema: { service: serviceParam, project: projectParam },
    annotations: { destructiveHint: true, idempotentHint: true },
  },
  ({ service, project }) =>
    safely(async () => {
      const located = await locateService(client, service, project);
      await client.request("service.stop", serviceRef(located));
      const current = await client.request("service.get", serviceRef(located));
      return json({ service: describeService(located.project, current) });
    }),
);

server.registerTool(
  "restart_service",
  {
    title: "Restart service",
    description:
      "Restarts a service (keeps debug mode if it was debugging) and waits until it is ready. Starts it if stopped.",
    inputSchema: { service: serviceParam, project: projectParam, waitSeconds: waitParam },
    annotations: { destructiveHint: true },
  },
  ({ service, project, waitSeconds }) =>
    safely(async () => {
      const located = await locateService(client, service, project);
      await client.request("service.restart", serviceRef(located));
      return reportAfterLaunch(located, waitSeconds);
    }),
);

server.registerTool(
  "debug_service",
  {
    title: "Debug service",
    description:
      "Runs the service with the Node inspector (same as the panel's Debug button), stopping it first if it was running. " +
      "Returns the inspector port, the DevTools URL and a VS Code/Cursor attach configuration.",
    inputSchema: { service: serviceParam, project: projectParam, waitSeconds: waitParam },
  },
  ({ service, project, waitSeconds }) =>
    safely(async () => {
      const located = await locateService(client, service, project);
      const ref = serviceRef(located);
      if (located.service.state.status === "running") {
        await client.request("service.stop", ref);
      }
      if (located.service.state.status !== "debugging") {
        await client.request("service.debug", ref);
      }
      const { outcome, service: current } = await waitForReady(located, waitSeconds ?? 15);
      const inspector =
        current.state.status === "debugging"
          ? await client.request("debug.inspector", ref).catch(() => null)
          : null;
      const debugPort = current.state.debugPort ?? null;
      return json(
        {
          outcome,
          message: OUTCOME_MESSAGES[outcome],
          service: describeService(located.project, current),
          debugPort,
          devtoolsUrl: inspector?.devtoolsUrl ?? null,
          attachConfiguration: debugPort
            ? {
                type: "node",
                request: "attach",
                name: `Attach ${current.name}`,
                address: "127.0.0.1",
                port: debugPort,
                restart: true,
                skipFiles: ["<node_internals>/**"],
              }
            : null,
          recentLogs: formatLogs(current.logs, { limit: RECENT_LOG_LINES }),
        },
        outcome === "exited",
      );
    }),
);

server.registerTool(
  "read_logs",
  {
    title: "Read service logs",
    description:
      "Recent output captured by DevPanel for a service (last 2000 lines kept), optionally filtered by text or stream.",
    inputSchema: {
      service: serviceParam,
      project: projectParam,
      lines: z.number().int().min(1).max(2000).optional().describe("How many lines to return (default 200)"),
      contains: z.string().optional().describe("Case-insensitive text filter"),
      stream: z.enum(["stdout", "stderr", "system"]).optional(),
    },
    annotations: { readOnlyHint: true },
  },
  ({ service, project, lines, contains, stream }) =>
    safely(async () => {
      const located = await locateService(client, service, project);
      const current = await client.request("service.get", serviceRef(located));
      const text = formatLogs(current.logs, { limit: lines ?? 200, contains, stream });
      return {
        content: [
          {
            type: "text",
            text: `${current.name} [${current.state.status}]\n${text || "(no matching log lines)"}`,
          },
        ],
      };
    }),
);

server.registerTool(
  "clear_logs",
  {
    title: "Clear service logs",
    description: "Clears the captured log buffer of a service (also clears it in the panel).",
    inputSchema: { service: serviceParam, project: projectParam },
    annotations: { destructiveHint: true, idempotentHint: true },
  },
  ({ service, project }) =>
    safely(async () => {
      const located = await locateService(client, service, project);
      await client.request("service.clearLogs", serviceRef(located));
      return json({ cleared: true, service: located.service.name });
    }),
);

server.registerTool(
  "run_custom_action",
  {
    title: "Run custom action",
    description:
      "Runs one of the service's custom actions (configured in the panel) in the service terminal, then returns the terminal tail.",
    inputSchema: {
      service: serviceParam,
      project: projectParam,
      action: z.string().describe("Custom action id or label"),
      waitSeconds: z.number().int().min(0).max(120).optional().describe("Seconds before reading output (default 3)"),
    },
  },
  ({ service, project, action, waitSeconds }) =>
    safely(async () => {
      const located = await locateService(client, service, project);
      const lowered = action.toLowerCase();
      const custom = located.service.actions.custom.find(
        (candidate) => candidate.id === action || candidate.label.toLowerCase() === lowered,
      );
      if (!custom) {
        const available = located.service.actions.custom.map((candidate) => candidate.label).join(", ");
        throw new Error(`Ação "${action}" não existe em ${located.service.name}. Ações: ${available || "nenhuma"}`);
      }
      await client.request("service.runCustomAction", { ...serviceRef(located), actionId: custom.id });
      await delay((waitSeconds ?? 3) * 1000);
      const { scrollback } = await client.request("terminal.read", serviceRef(located));
      return json({ action: custom.label, command: custom.command, terminal: tailText(scrollback ?? "", 80) });
    }),
);

server.registerTool(
  "read_terminal",
  {
    title: "Read service terminal",
    description: "Tail of the service's interactive terminal (where custom actions run). Empty if no terminal is open.",
    inputSchema: {
      service: serviceParam,
      project: projectParam,
      lines: z.number().int().min(1).max(2000).optional().describe("How many lines to return (default 100)"),
    },
    annotations: { readOnlyHint: true },
  },
  ({ service, project, lines }) =>
    safely(async () => {
      const located = await locateService(client, service, project);
      const { scrollback } = await client.request("terminal.read", serviceRef(located));
      return {
        content: [
          { type: "text", text: scrollback === null ? "(no terminal open)" : tailText(scrollback, lines ?? 100) },
        ],
      };
    }),
);

registerConfigTools(server);

function exitCleanly(): void {
  client.close();
  process.exit(0);
}

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  transport.onclose = () => client.close();
  // MCP clients end stdio servers with SIGTERM; that is a normal shutdown, not a failure.
  process.on("SIGTERM", exitCleanly);
  process.on("SIGINT", exitCleanly);
  await server.connect(transport);
}

main().catch((error: unknown) => {
  console.error("[devpanel-mcp] fatal:", error);
  process.exit(1);
});
