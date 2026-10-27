import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { stripAnsi, type ProjectInfo, type ServiceSnapshot } from "@devpanel/core";
import type { LocatedService } from "./selectors";
import { SidecarClient } from "./sidecarClient";

export const client = new SidecarClient();

export const projectParam = z
  .string()
  .optional()
  .describe("Project id, name or folder path (e.g. the current workspace). Optional when unambiguous.");
export const serviceParam = z.string().describe("Service id, name or folder path");
export const waitParam = z
  .number()
  .int()
  .min(0)
  .max(120)
  .optional()
  .describe("Seconds to wait for the service to become ready (default 15)");

export const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function json(value: unknown, isError = false): CallToolResult {
  return { isError, content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

export function text(value: string): CallToolResult {
  return { content: [{ type: "text", text: value }] };
}

export async function safely(run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: errorMessage(error) }] };
  }
}

export function serviceRef({ project, service }: LocatedService) {
  return { projectId: project.id, serviceId: service.id };
}

export function describeService(project: ProjectInfo, service: ServiceSnapshot) {
  return {
    project: project.name,
    projectId: project.id,
    service: service.name,
    serviceId: service.id,
    status: service.state.status,
    pid: service.state.pid ?? null,
    lastExit: service.state.lastExit ?? null,
    debugPort: service.state.debugPort ?? null,
    url: service.state.url ?? service.appUrl,
    cpuPercent: service.usage ? Math.round(service.usage.cpuPercent * 10) / 10 : null,
    memoryMB: service.usage ? Math.round(service.usage.memoryBytes / (1024 * 1024)) : null,
    cwd: service.cwd,
    command: service.commandLabel,
    envFile: service.envFile,
    source: service.source,
    customActions: service.actions.custom.map(({ id, label }) => ({ id, label })),
  };
}

export function tailText(value: string, lines: number): string {
  return stripAnsi(value).replace(/\r/g, "").split("\n").slice(-lines).join("\n");
}
