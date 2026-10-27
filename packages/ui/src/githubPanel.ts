import type { GithubActionsSnapshot } from "@devpanel/core/types";
import { byId, errorMessage } from "./dom";

export type GithubTone = "neutral" | "ok" | "running" | "failed";
export type GithubStatus = { label: string; tone: GithubTone };

export type GithubPanelDeps = {
  refresh: (serviceId: string) => Promise<GithubActionsSnapshot>;
  loadJobLogs: (serviceId: string, runId: number, jobId: number) => Promise<string>;
  openUrl: (url: string) => void;
  onStatus: (serviceId: string) => void;
};

const PENDING_KEYS = new Set(["in_progress", "queued", "pending", "waiting", "requested"]);
const FAILED_KEYS = new Set(["failure", "cancelled", "timed_out", "startup_failure"]);
const CONCLUSION_LABELS: Record<string, string> = {
  success: "passou",
  failure: "falhou",
  cancelled: "cancelado",
  timed_out: "expirou",
  skipped: "pulado",
  in_progress: "rodando",
  queued: "na fila",
  pending: "pendente",
  waiting: "aguardando",
};

function conclusionKey(run: { status: string; conclusion: string | null }): string {
  return run.conclusion || run.status || "";
}

function labelFor(key: string): string {
  return CONCLUSION_LABELS[key] ?? key.replace(/_/g, " ");
}

function toneFor(key: string): GithubTone {
  if (key === "success") return "ok";
  if (FAILED_KEYS.has(key)) return "failed";
  return PENDING_KEYS.has(key) ? "running" : "neutral";
}

export function githubStatus(github: GithubActionsSnapshot | undefined): GithubStatus {
  if (!github || (github.loading && !github.run)) return { label: "…", tone: "neutral" };
  if (!github.run) return { label: "", tone: "neutral" };
  const key = conclusionKey(github.run);
  return { label: labelFor(key), tone: toneFor(key) };
}

/** GitHub Actions run of the current branch, rendered in the selected service's tab. */
export class GithubPanel {
  private readonly snapshots = new Map<string, GithubActionsSnapshot>();
  private serviceId: string | null = null;
  private selectedJobId: number | null = null;
  private visible = false;
  private readonly title = byId<HTMLParagraphElement>("githubTitle");
  private readonly jobs = byId<HTMLUListElement>("githubJobs");
  private readonly logs = byId<HTMLPreElement>("githubLogs");
  private readonly openButton = byId<HTMLButtonElement>("btnGithubOpen");

  constructor(private readonly deps: GithubPanelDeps) {
    byId<HTMLButtonElement>("btnGithubRefresh").addEventListener("click", () => {
      if (this.serviceId) void this.refresh(this.serviceId);
    });
    this.openButton.addEventListener("click", () => {
      const url = this.openButton.dataset.url;
      if (url) this.deps.openUrl(url);
    });
  }

  status(serviceId: string): GithubStatus {
    return githubStatus(this.snapshots.get(serviceId));
  }

  /** A loading snapshot that still carries the previous run keeps showing that run. */
  set(serviceId: string, github: GithubActionsSnapshot | undefined): void {
    if (!github) return;
    this.snapshots.set(serviceId, github.loading && github.run ? { ...github, loading: false } : github);
    this.deps.onStatus(serviceId);
    if (this.visible && this.serviceId === serviceId) this.render();
  }

  async refresh(serviceId: string): Promise<void> {
    const previous = this.snapshots.get(serviceId);
    this.snapshots.set(serviceId, previous?.run ? previous : { available: true, loading: true, jobs: [] });
    if (this.visible && this.serviceId === serviceId) this.render();
    try {
      this.set(serviceId, await this.deps.refresh(serviceId));
    } catch (error) {
      this.set(serviceId, { available: false, error: errorMessage(error), jobs: [] });
    }
  }

  servicesNeedingPoll(): string[] {
    return [...this.snapshots.entries()]
      .filter(([, github]) => githubStatus(github).tone === "running")
      .map(([serviceId]) => serviceId);
  }

  /** Called when the selection or the active tab changes. */
  show(serviceId: string, visible: boolean): void {
    if (this.serviceId !== serviceId) this.selectedJobId = null;
    this.serviceId = serviceId;
    this.visible = visible;
    if (!visible) return;
    const github = this.snapshots.get(serviceId);
    if (!github || (!github.run && !github.loading && !github.error)) void this.refresh(serviceId);
    this.render();
  }

  clear(): void {
    this.snapshots.clear();
    this.serviceId = null;
    this.selectedJobId = null;
  }

  private render(): void {
    const serviceId = this.serviceId;
    if (!serviceId) return;
    const github = this.snapshots.get(serviceId);
    const focusedJob =
      document.activeElement instanceof HTMLElement && this.jobs.contains(document.activeElement)
        ? document.activeElement.dataset.jobId
        : undefined;
    this.jobs.textContent = "";
    this.openButton.hidden = true;

    if (!github || (github.loading && !github.run)) {
      this.title.textContent = "Carregando o último workflow…";
      this.logs.textContent = "";
      return;
    }
    if (!github.run) {
      this.title.textContent = github.error
        ? `Não foi possível ler o GitHub Actions: ${github.error}`
        : "Nenhum workflow rodou nesta branch.";
      this.logs.textContent = github.error ? "Confira se o GitHub CLI está autenticado (gh auth login)." : "";
      return;
    }

    const run = github.run;
    this.title.textContent = [run.name, github.branch, labelFor(conclusionKey(run))].filter(Boolean).join(" · ");
    this.openButton.hidden = !run.url;
    this.openButton.dataset.url = run.url || "";

    if (this.selectedJobId === null && github.jobs[0]) this.selectJob(serviceId, run.id, github.jobs[0].id);
    for (const job of github.jobs) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "github-job";
      button.dataset.jobId = String(job.id);
      button.setAttribute("aria-current", String(job.id === this.selectedJobId));
      const name = document.createElement("span");
      name.className = "github-job-name";
      name.textContent = job.name;
      const status = document.createElement("span");
      status.className = "github-job-status";
      const key = conclusionKey(job);
      status.dataset.tone = toneFor(key);
      status.textContent = labelFor(key);
      button.append(name, status);
      button.addEventListener("click", () => {
        this.selectJob(serviceId, run.id, job.id);
        this.render();
      });
      item.appendChild(button);
      this.jobs.appendChild(item);
    }
    if (!github.jobs.length) this.logs.textContent = "Este run ainda não tem jobs.";
    if (focusedJob) this.jobs.querySelector<HTMLButtonElement>(`[data-job-id="${focusedJob}"]`)?.focus();
  }

  private selectJob(serviceId: string, runId: number, jobId: number): void {
    this.selectedJobId = jobId;
    this.logs.textContent = "Carregando logs…";
    void this.deps
      .loadJobLogs(serviceId, runId, jobId)
      .then((logs) => {
        if (this.serviceId === serviceId && this.selectedJobId === jobId) this.logs.textContent = logs || "(sem logs)";
      })
      .catch((error: unknown) => {
        if (this.serviceId === serviceId) this.logs.textContent = errorMessage(error);
      });
  }
}
