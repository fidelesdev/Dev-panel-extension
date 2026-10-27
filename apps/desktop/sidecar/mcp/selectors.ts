import * as os from "node:os";
import * as path from "node:path";
import type { HiddenServiceInfo, ProjectInfo, ProjectSnapshot, ServiceSnapshot } from "@devpanel/core";
import type { SidecarClient } from "./sidecarClient";

export type ProjectView = { project: ProjectInfo; snapshot: ProjectSnapshot };
export type LocatedService = { project: ProjectInfo; service: ServiceSnapshot };
export type LocatedHiddenService = { project: ProjectInfo; hidden: HiddenServiceInfo };

function isPathLike(value: string): boolean {
  return value.startsWith("/") || value.startsWith("~") || value.startsWith(".");
}

export function expandPath(value: string): string {
  const expanded = value.startsWith("~") ? path.join(os.homedir(), value.slice(1)) : value;
  return path.resolve(expanded);
}

function isWithin(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** A project matches by id, name, its root, or any path that contains / is inside one of its services. */
function projectMatches({ project, snapshot }: ProjectView, selector: string): boolean {
  if (project.id === selector || project.name.toLowerCase() === selector.toLowerCase()) {
    return true;
  }
  if (!isPathLike(selector)) {
    return false;
  }
  const target = expandPath(selector);
  return (
    target === project.root ||
    isWithin(project.root, target) ||
    snapshot.services.some((service) => isWithin(target, service.cwd) || isWithin(service.cwd, target))
  );
}

export async function loadProjects(client: SidecarClient, selector?: string): Promise<ProjectView[]> {
  const projects = await client.request("projects.list", {});
  const views = await Promise.all(
    projects.map(async (project) => ({
      project,
      snapshot: await client.request("project.snapshot", { projectId: project.id }),
    })),
  );
  if (!selector) {
    return views;
  }
  const matched = views.filter((view) => projectMatches(view, selector));
  if (!matched.length) {
    const available = views.map((view) => `${view.project.name} (${view.project.root})`).join(", ");
    throw new Error(
      `Projeto "${selector}" não encontrado. Projetos no DevPanel: ${available || "nenhum (use add_project)"}`,
    );
  }
  return matched;
}

/** Finds one service by id, name or folder; ids win over names to avoid false ambiguity. */
export async function locateService(
  client: SidecarClient,
  serviceSelector: string,
  projectSelector?: string,
): Promise<LocatedService> {
  const views = await loadProjects(client, projectSelector);
  const all = views.flatMap(({ project, snapshot }) =>
    snapshot.services.map((service) => ({ project, service })),
  );
  const lowered = serviceSelector.toLowerCase();
  const target = isPathLike(serviceSelector) ? expandPath(serviceSelector) : null;

  const byId = all.filter(({ service }) => service.id === serviceSelector);
  const matches = byId.length
    ? byId
    : all.filter(
        ({ service }) =>
          service.name.toLowerCase() === lowered ||
          service.detectedName.toLowerCase() === lowered ||
          (target !== null && path.resolve(service.cwd) === target),
      );

  if (matches.length === 1) {
    return matches[0];
  }
  const label = ({ project, service }: LocatedService) => `${project.name}/${service.name}`;
  if (!matches.length) {
    throw new Error(
      `Serviço "${serviceSelector}" não encontrado. Disponíveis: ${all.map(label).join(", ") || "nenhum"}`,
    );
  }
  throw new Error(
    `"${serviceSelector}" é ambíguo (${matches.map(label).join(", ")}). Informe o parâmetro project.`,
  );
}

/** Exactly one project, e.g. for actions that change the project itself. */
export async function locateProject(client: SidecarClient, selector: string): Promise<ProjectView> {
  const views = await loadProjects(client, selector);
  if (views.length === 1) {
    return views[0];
  }
  const names = views.map((view) => view.project.name).join(", ");
  throw new Error(`"${selector}" corresponde a vários projetos (${names}). Use o id ou o nome exato.`);
}

/** Finds a hidden service by name or folder (hidden services have no id). */
export async function locateHiddenService(
  client: SidecarClient,
  serviceSelector: string,
  projectSelector?: string,
): Promise<LocatedHiddenService> {
  const views = await loadProjects(client, projectSelector);
  const all = views.flatMap(({ project, snapshot }) => snapshot.hidden.map((hidden) => ({ project, hidden })));
  const lowered = serviceSelector.toLowerCase();
  const target = isPathLike(serviceSelector) ? expandPath(serviceSelector) : null;
  const matches = all.filter(
    ({ hidden }) =>
      hidden.name.toLowerCase() === lowered || (target !== null && path.resolve(hidden.cwd) === target),
  );
  if (matches.length === 1) {
    return matches[0];
  }
  const label = ({ project, hidden }: LocatedHiddenService) => `${project.name}/${hidden.name}`;
  if (!matches.length) {
    throw new Error(
      `Serviço oculto "${serviceSelector}" não encontrado. Ocultos: ${all.map(label).join(", ") || "nenhum"}`,
    );
  }
  throw new Error(
    `"${serviceSelector}" é ambíguo (${matches.map(label).join(", ")}). Informe o parâmetro project.`,
  );
}
