import type { ProjectInfo } from "@devpanel/core/protocol";
import { byId } from "./dom";
import { shortPath } from "./format";
import { t } from "./i18n";

const HUE_COUNT = 4;

/** Stable colour field per project, by its position in the rail. */
export function projectHue(projects: ProjectInfo[], projectId: string | null): string {
  const index = projects.findIndex((project) => project.id === projectId);
  return String((Math.max(index, 0) % HUE_COUNT) + 1);
}

/** Desktop project switcher: one colour block per client project, with its active/total count. */
export class ProjectRail {
  private readonly list = byId<HTMLUListElement>("projectList");

  constructor(private readonly onSelect: (projectId: string) => void) {}

  /** Re-rendered on every status change, so focus is handed back to the same project. */
  render(projects: ProjectInfo[], activeId: string | null): void {
    const focused = document.activeElement instanceof HTMLElement && this.list.contains(document.activeElement)
      ? document.activeElement.dataset.projectId
      : undefined;
    this.list.textContent = "";
    for (const project of projects) {
      const active = project.id === activeId;
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "rail-item";
      button.dataset.projectId = project.id;
      button.title = project.root;
      button.dataset.hue = projectHue(projects, project.id);
      if (active) button.setAttribute("aria-current", "page");

      const block = document.createElement("span");
      block.className = "rail-block";
      block.setAttribute("aria-hidden", "true");
      const text = document.createElement("span");
      text.className = "rail-text";
      const name = document.createElement("span");
      name.className = "rail-name";
      name.textContent = project.name;
      const root = document.createElement("span");
      root.className = "rail-root";
      root.textContent = shortPath(project.root);
      text.append(name, root);
      button.append(block, text);

      if (project.serviceCount !== undefined) {
        const activeCount = project.activeCount ?? 0;
        const count = document.createElement("span");
        count.className = "rail-count";
        count.dataset.active = String(activeCount > 0);
        count.innerHTML = `<b aria-hidden="true">${activeCount}</b><span aria-hidden="true">/${project.serviceCount}</span><span class="visually-hidden">${t("rail.count", { active: activeCount, total: project.serviceCount })}</span>`;
        button.appendChild(count);
      }
      button.addEventListener("click", () => this.onSelect(project.id));
      item.appendChild(button);
      this.list.appendChild(item);
    }
    if (focused) this.list.querySelector<HTMLButtonElement>(`[data-project-id="${CSS.escape(focused)}"]`)?.focus();
  }
}
