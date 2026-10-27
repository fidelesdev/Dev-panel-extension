import * as fs from "node:fs/promises";
import type * as net from "node:net";
import * as readline from "node:readline";
import { z } from "zod";
import {
  isWorkspaceFile,
  PanelBackend,
  ProjectOrchestrator,
  readWorkspaceRoots,
  type EventEnvelope,
  type ProjectInfo,
  type ProjectRoots,
  type ResponseEnvelope,
} from "@devpanel/core";
import { McpInstaller } from "./mcpInstaller";
import { ProjectRegistry, projectInfoFromRoot } from "./projectRegistry";
import { sidecarSocketPath } from "./runtimePaths";
import { listenOnSocket } from "./socketServer";

// stdout carries the protocol (one JSON envelope per line); diagnostics go to stderr.
console.log = console.error;
console.info = console.error;

const requestSchema = z.object({
  kind: z.literal("request"),
  id: z.number(),
  method: z.string(),
  params: z.unknown(),
});
/** Only the desktop shell (stdin) may shut the sidecar down; socket clients just send requests. */
const stdinSchema = z.discriminatedUnion("kind", [requestSchema, z.object({ kind: z.literal("shutdown") })]);

type Request = z.infer<typeof requestSchema>;

const registry = new ProjectRegistry();

const APP_EXE_FLAG = "--app-exe=";
/** The desktop shell passes its own launcher (the AppImage file when packaged). */
const appExe = process.argv.find((arg) => arg.startsWith(APP_EXE_FLAG))?.slice(APP_EXE_FLAG.length);
const mcpInstaller = appExe ? new McpInstaller(appExe) : null;

function requireMcpInstaller(): McpInstaller {
  if (!mcpInstaller) throw new Error("Caminho do executável do DevPanel desconhecido");
  return mcpInstaller;
}

const backend = new PanelBackend({
  capabilities: {
    multiProject: true,
    nextDebugTargets: ["server"],
    envEditor: "embedded",
    devTools: true,
    mcpInstaller: Boolean(mcpInstaller),
  },
  emit: (event) => send({ kind: "event", ...event }),
  handlers: {
    "projects.add": async ({ root }) => {
      const project = await openProject(root);
      await persistProjects();
      return project;
    },
    "projects.remove": async ({ projectId }) => {
      await backend.removeProject(projectId);
      await persistProjects();
    },
    "projects.reorder": async ({ projectIds }) => {
      backend.reorderProjects(projectIds);
      await persistProjects();
    },
    "mcp.overview": () => requireMcpInstaller().overview(),
    "mcp.install": ({ client }) => requireMcpInstaller().install(client),
    "mcp.uninstall": ({ client }) => requireMcpInstaller().uninstall(client),
  },
});

function send(envelope: ResponseEnvelope | EventEnvelope): void {
  process.stdout.write(`${JSON.stringify(envelope)}\n`);
}

function errorMessage(error: unknown): string {
  if (error instanceof z.ZodError) {
    return z.prettifyError(error);
  }
  return error instanceof Error ? error.message : String(error);
}

async function openProject(root: string): Promise<ProjectInfo> {
  const info = projectInfoFromRoot(root);
  const existing = backend.listProjects().find((project) => project.id === info.id);
  if (existing) {
    return existing;
  }
  const orchestrator = new ProjectOrchestrator(await resolveProjectRoots(info.root));
  backend.addProject(info, orchestrator);
  await orchestrator.reload();
  return info;
}

async function resolveProjectRoots(root: string): Promise<ProjectRoots> {
  const stat = await fs.stat(root).catch(() => null);
  if (stat?.isDirectory()) {
    return { roots: [root], multiRoot: false };
  }
  if (stat?.isFile() && isWorkspaceFile(root)) {
    return { roots: await readWorkspaceRoots(root), multiRoot: true };
  }
  throw new Error(`Selecione uma pasta ou um arquivo .code-workspace: ${root}`);
}

async function persistProjects(): Promise<void> {
  const projects = backend.listProjects();
  await registry.save(projects.map((project) => project.root));
  send({ kind: "event", event: "projects.changed", payload: { projects } });
}

async function respond(request: Request, reply: (envelope: ResponseEnvelope) => void): Promise<void> {
  try {
    const result = await backend.handle(request.method, request.params);
    reply({ kind: "response", id: request.id, ok: true, result });
  } catch (error) {
    reply({ kind: "response", id: request.id, ok: false, error: errorMessage(error) });
  }
}

function parseLine<T>(schema: z.ZodType<T>, line: string): T | null {
  if (!line.trim()) {
    return null;
  }
  try {
    return schema.parse(JSON.parse(line));
  } catch (error) {
    console.error("[devpanel] invalid inbound message:", errorMessage(error));
    return null;
  }
}

async function handleStdinLine(line: string): Promise<void> {
  const message = parseLine(stdinSchema, line);
  if (message?.kind === "shutdown") {
    await shutdown();
  } else if (message) {
    await respond(message, send);
  }
}

function handleSocketLine(line: string, reply: (envelope: ResponseEnvelope) => void): void {
  const request = parseLine(requestSchema, line);
  if (request) {
    void respond(request, reply);
  }
}

let socketServer: net.Server | undefined;
let shuttingDown: Promise<void> | undefined;

function shutdown(): Promise<void> {
  socketServer?.close();
  shuttingDown ??= backend
    .dispose()
    .catch((error: unknown) => console.error("[devpanel] shutdown failed:", error))
    .finally(() => process.exit(0));
  return shuttingDown;
}

async function main(): Promise<void> {
  for (const root of await registry.load()) {
    await openProject(root).catch((error: unknown) =>
      console.error(`[devpanel] skipping project ${root}:`, errorMessage(error)),
    );
  }

  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line) => void handleStdinLine(line));
  // The desktop shell closing stdin means it is gone; never leave services orphaned.
  input.on("close", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
  process.on("uncaughtException", (error) => console.error("[devpanel] uncaught:", error));
  process.on("unhandledRejection", (error) => console.error("[devpanel] unhandled:", error));

  // Agents (MCP bridge) drive the same backend, so the panel reflects whatever they start.
  socketServer = await listenOnSocket(sidecarSocketPath(), handleSocketLine).catch(
    (error: unknown) => {
      console.error("[devpanel] MCP socket unavailable:", errorMessage(error));
      return undefined;
    },
  );
}

void main();
