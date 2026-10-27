import * as path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  ACTION_COLORS,
  BUILTIN_ACTION_IDS,
  type BuiltinActionId,
  type BuiltinActionOverride,
  type CustomAction,
  type ProjectInfo,
  type ServiceSnapshot,
} from "@devpanel/core";
import {
  expandPath,
  loadProjects,
  locateHiddenService,
  locateProject,
  locateService,
  type LocatedService,
} from "./selectors";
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
  text,
} from "./toolkit";

const TERMINAL_COLS = 120;
const TERMINAL_ROWS = 30;
const DEFAULT_JOB_LOG_LINES = 300;

const colorParam = z.enum(ACTION_COLORS);
const commandOverrideParam = z
  .string()
  .nullable()
  .optional()
  .describe("New command line; null restores the detected default; omit to keep. `${debugPort}` is replaced on debug.");

function describeActions(service: ServiceSnapshot) {
  const { actions } = service;
  return {
    start: { command: actions.startCommand ?? actions.defaultStartCommand, isDefault: actions.startCommand === null },
    debug: { command: actions.debugCommand ?? actions.defaultDebugCommand, isDefault: actions.debugCommand === null },
    colors: actions.colors,
    custom: actions.custom,
  };
}

async function currentService(located: LocatedService): Promise<ServiceSnapshot> {
  return client.request("service.get", serviceRef(located));
}

function matchesAction(action: { id?: string; label: string }, selector: string): boolean {
  return action.id === selector || action.label.toLowerCase() === selector.toLowerCase();
}

type CustomActionPatch = { id?: string; label: string; command?: string; color?: CustomAction["color"] };
/** New actions have no id yet; the backend generates it. */
type CustomActionDraft = Omit<CustomAction, "id"> & { id?: string };

/** Applies upserts (by id, else label) and removals without touching the other actions. */
function patchCustomActions(
  current: CustomActionDraft[],
  upserts: CustomActionPatch[],
  removals: string[],
): CustomActionDraft[] {
  for (const selector of removals) {
    if (!current.some((action) => matchesAction(action, selector))) {
      const labels = current.map((action) => action.label).join(", ");
      throw new Error(`Ação "${selector}" não existe. Ações: ${labels || "nenhuma"}`);
    }
  }
  const kept = current.filter((action) => !removals.some((selector) => matchesAction(action, selector)));
  for (const patch of upserts) {
    const existing = kept.find((action) => matchesAction(action, patch.id ?? patch.label));
    if (existing) {
      Object.assign(existing, {
        label: patch.id ? patch.label : existing.label,
        command: patch.command ?? existing.command,
        color: patch.color ?? existing.color,
      });
      continue;
    }
    if (!patch.command) {
      throw new Error(`A nova ação "${patch.label}" precisa de command`);
    }
    kept.push({ id: patch.id, label: patch.label, command: patch.command, color: patch.color ?? "secondary" });
  }
  return kept;
}

function builtinOverrides(
  service: ServiceSnapshot,
  colors: Partial<Record<BuiltinActionId, CustomAction["color"]>> | undefined,
  startCommand: string | null | undefined,
  debugCommand: string | null | undefined,
): Partial<Record<BuiltinActionId, BuiltinActionOverride>> {
  const { actions } = service;
  const resolve = (next: string | null | undefined, current: string | null) =>
    next === undefined ? (current ?? undefined) : (next ?? undefined);
  const builtins: Partial<Record<BuiltinActionId, BuiltinActionOverride>> = {};
  for (const actionId of BUILTIN_ACTION_IDS) {
    builtins[actionId] = { color: colors?.[actionId] ?? actions.colors[actionId] };
  }
  builtins.start = { ...builtins.start, command: resolve(startCommand, actions.startCommand) };
  builtins.debug = { ...builtins.debug, command: resolve(debugCommand, actions.debugCommand) };
  return builtins;
}

export function registerConfigTools(server: McpServer): void {
  server.registerTool(
    "get_service",
    {
      title: "Get service details",
      description:
        "Full configuration of a service as the panel shows it: start/debug commands (effective and whether default), " +
        "button colors, custom actions with their commands, env file, source (discovered/manual) and live status.",
      inputSchema: { service: serviceParam, project: projectParam },
      annotations: { readOnlyHint: true },
    },
    ({ service, project }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        const current = await currentService(located);
        return json({
          ...describeService(located.project, current),
          detectedName: current.detectedName,
          kind: current.kind,
          configuredUrl: current.appUrl,
          actions: describeActions(current),
        });
      }),
  );

  server.registerTool(
    "hide_service",
    {
      title: "Hide service",
      description:
        "Hides a detected service from the panel (stops it first if running), like the panel's hide button. " +
        "Manually added services are removed with remove_service instead.",
      inputSchema: { service: serviceParam, project: projectParam },
      annotations: { idempotentHint: true },
    },
    ({ service, project }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        if (located.service.source === "manual") {
          throw new Error(`${located.service.name} foi adicionado manualmente; use remove_service`);
        }
        await client.request("service.hide", serviceRef(located));
        return json({ hidden: located.service.name, project: located.project.name, cwd: located.service.cwd });
      }),
  );

  server.registerTool(
    "show_service",
    {
      title: "Show hidden service",
      description: "Makes a hidden service visible again in the panel. Accepts the hidden service's name or folder.",
      inputSchema: {
        service: z.string().describe("Hidden service name or folder path (see list_services → hidden)"),
        project: projectParam,
      },
      annotations: { idempotentHint: true },
    },
    ({ service, project }) =>
      safely(async () => {
        const { project: info, hidden } = await locateHiddenService(client, service, project);
        await client.request("project.unhide", { projectId: info.id, cwd: hidden.cwd });
        const snapshot = await client.request("project.snapshot", { projectId: info.id });
        const shown = snapshot.services.find((candidate) => path.resolve(candidate.cwd) === path.resolve(hidden.cwd));
        return json({ shown: shown ? describeService(info, shown) : hidden.name });
      }),
  );

  server.registerTool(
    "add_service",
    {
      title: "Add folder as service",
      description:
        "Adds a folder with a package.json (and at least one script) as a manual service, like the panel's \"Adicionar pasta…\". " +
        "If the folder was hidden, it is shown again.",
      inputSchema: {
        path: z.string().describe("Absolute path of the service folder"),
        project: projectParam,
      },
    },
    ({ path: folder, project }) =>
      safely(async () => {
        const cwd = expandPath(folder);
        const { project: info } = await locateProject(client, project ?? cwd);
        await client.request("project.addManual", { projectId: info.id, cwd });
        const snapshot = await client.request("project.snapshot", { projectId: info.id });
        const added = snapshot.services.find((candidate) => path.resolve(candidate.cwd) === cwd);
        return json({ added: added ? describeService(info, added) : cwd });
      }),
  );

  server.registerTool(
    "remove_service",
    {
      title: "Remove manual service",
      description:
        "Removes a manually added service from the panel (stops it first). Detected services are hidden with hide_service instead. " +
        "No files are deleted.",
      inputSchema: { service: serviceParam, project: projectParam },
      annotations: { destructiveHint: true },
    },
    ({ service, project }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        if (located.service.source !== "manual") {
          throw new Error(`${located.service.name} foi detectado automaticamente; use hide_service`);
        }
        await client.request("service.removeManual", serviceRef(located));
        return json({ removed: located.service.name, project: located.project.name });
      }),
  );

  server.registerTool(
    "rename_service",
    {
      title: "Rename service",
      description: "Changes the service title shown in the panel. An empty name restores the detected name.",
      inputSchema: { service: serviceParam, project: projectParam, name: z.string().describe("New title") },
      annotations: { idempotentHint: true },
    },
    ({ service, project, name }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        await client.request("service.rename", { ...serviceRef(located), name });
        return json({ service: describeService(located.project, await currentService(located)) });
      }),
  );

  server.registerTool(
    "update_service_actions",
    {
      title: "Update service actions",
      description:
        "Edits the service actions like the panel's \"Configurar ações\" modal. Only the fields you pass change: " +
        "start/debug command lines, built-in button colors, and custom actions (upsert by id or label, or remove).",
      inputSchema: {
        service: serviceParam,
        project: projectParam,
        startCommand: commandOverrideParam,
        debugCommand: commandOverrideParam,
        colors: z.partialRecord(z.enum(BUILTIN_ACTION_IDS), colorParam).optional().describe("Built-in button colors"),
        upsertCustomActions: z
          .array(
            z.object({
              id: z.string().optional().describe("Existing action id; pass it to rename an action (otherwise matches by label)"),
              label: z.string().min(1),
              command: z.string().min(1).optional().describe("Required for new actions"),
              color: colorParam.optional(),
            }),
          )
          .optional(),
        removeCustomActions: z.array(z.string()).optional().describe("Custom action ids or labels to remove"),
      },
    },
    ({ service, project, startCommand, debugCommand, colors, upsertCustomActions, removeCustomActions }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        const current = await currentService(located);
        const customActions = patchCustomActions(
          current.actions.custom.map((action) => ({ ...action })),
          upsertCustomActions ?? [],
          removeCustomActions ?? [],
        );
        await client.request("service.saveActions", {
          ...serviceRef(located),
          builtins: builtinOverrides(current, colors, startCommand, debugCommand),
          customActions,
        });
        return json({ service: current.name, actions: describeActions(await currentService(located)) });
      }),
  );

  server.registerTool(
    "read_env",
    {
      title: "Read env file",
      description: "Reads the service env file (the one edited by the panel's env editor). It may contain secrets.",
      inputSchema: { service: serviceParam, project: projectParam },
      annotations: { readOnlyHint: true },
    },
    ({ service, project }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        const env = await client.request("env.read", serviceRef(located));
        return text(`# ${env.path}\n${env.content}`);
      }),
  );

  server.registerTool(
    "write_env",
    {
      title: "Write env file",
      description:
        "Replaces the whole content of the service env file, like saving the panel's env editor. " +
        "Read it first with read_env and keep the lines you are not changing. Restart the service to apply.",
      inputSchema: { service: serviceParam, project: projectParam, content: z.string().describe("Full new file content") },
      annotations: { destructiveHint: true },
    },
    ({ service, project, content }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        await client.request("env.write", { ...serviceRef(located), content });
        const env = await client.request("env.read", serviceRef(located));
        return json({ written: env.path, note: "Reinicie o serviço (restart_service) para aplicar." });
      }),
  );

  server.registerTool(
    "write_terminal",
    {
      title: "Type into service terminal",
      description:
        "Types into the service's interactive terminal (the panel's Terminal tab, opened in the service folder) and returns its tail. " +
        "Use \\u0003 for Ctrl+C.",
      inputSchema: {
        service: serviceParam,
        project: projectParam,
        input: z.string().describe("Text to type"),
        pressEnter: z.boolean().optional().describe("Send Enter after the input (default true)"),
        waitSeconds: z.number().int().min(0).max(120).optional().describe("Seconds before reading output (default 2)"),
      },
    },
    ({ service, project, input, pressEnter, waitSeconds }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        const ref = serviceRef(located);
        // Attaching resizes an open terminal, so only open one when the panel has none.
        if ((await client.request("terminal.read", ref)).scrollback === null) {
          await client.request("terminal.attach", { ...ref, cols: TERMINAL_COLS, rows: TERMINAL_ROWS });
        }
        await client.request("terminal.input", { ...ref, data: pressEnter === false ? input : `${input}\r` });
        await delay((waitSeconds ?? 2) * 1000);
        const { scrollback } = await client.request("terminal.read", ref);
        return text(tailText(scrollback ?? "", 80));
      }),
  );

  server.registerTool(
    "github_actions",
    {
      title: "GitHub Actions status",
      description: "Latest GitHub Actions run of the service's repository and branch, with its jobs (the panel's GH badge).",
      inputSchema: { service: serviceParam, project: projectParam },
      annotations: { readOnlyHint: true },
    },
    ({ service, project }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        return json(await client.request("github.refresh", serviceRef(located)));
      }),
  );

  server.registerTool(
    "github_job_logs",
    {
      title: "GitHub Actions job logs",
      description: "Logs of one job from the latest run (see github_actions for job ids).",
      inputSchema: {
        service: serviceParam,
        project: projectParam,
        jobId: z.number().int().describe("Job id from github_actions"),
        runId: z.number().int().optional().describe("Run id (defaults to the latest run)"),
        lines: z.number().int().min(1).max(5000).optional().describe(`Tail size (default ${DEFAULT_JOB_LOG_LINES})`),
      },
      annotations: { readOnlyHint: true },
    },
    ({ service, project, jobId, runId, lines }) =>
      safely(async () => {
        const located = await locateService(client, service, project);
        const ref = serviceRef(located);
        const resolvedRunId = runId ?? (await client.request("github.refresh", ref)).run?.id;
        if (!resolvedRunId) {
          throw new Error("Nenhuma execução de GitHub Actions encontrada para este serviço");
        }
        const logs = await client.request("github.jobLogs", { ...ref, runId: resolvedRunId, jobId });
        return text(tailText(logs, lines ?? DEFAULT_JOB_LOG_LINES));
      }),
  );

  server.registerTool(
    "remove_project",
    {
      title: "Remove project",
      description: "Removes a project from the panel sidebar (stops its services). No files are deleted.",
      inputSchema: { project: z.string().describe("Project id, name or folder path") },
      annotations: { destructiveHint: true },
    },
    ({ project }) =>
      safely(async () => {
        const { project: info } = await locateProject(client, project);
        await client.request("projects.remove", { projectId: info.id });
        return json({ removed: info.name, root: info.root });
      }),
  );

  server.registerTool(
    "reorder_projects",
    {
      title: "Reorder projects",
      description: "Sets the sidebar order. Projects not listed keep their relative order after the listed ones.",
      inputSchema: { projects: z.array(z.string()).min(1).describe("Project ids, names or paths in the desired order") },
      annotations: { idempotentHint: true },
    },
    ({ projects }) =>
      safely(async () => {
        const ordered: ProjectInfo[] = [];
        for (const selector of projects) {
          ordered.push((await locateProject(client, selector)).project);
        }
        const rest = (await loadProjects(client)).map((view) => view.project);
        const ids = [...new Set([...ordered, ...rest].map((info) => info.id))];
        await client.request("projects.reorder", { projectIds: ids });
        const names = new Map(rest.map((info) => [info.id, info.name]));
        return json({ order: ids.map((id) => names.get(id) ?? id) });
      }),
  );
}
