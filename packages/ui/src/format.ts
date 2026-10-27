import type { ServiceSnapshot } from "@devpanel/core/protocol";
import type { ResourceUsage, ServiceRuntimeState } from "@devpanel/core/types";

/** What the panel shows: `stopped` from the backend splits by how the last run ended. */
export type DisplayStatus = "running" | "debugging" | "stopped" | "crashed" | "exited";

export const STATUS_LABELS: Record<DisplayStatus, string> = {
  running: "Rodando",
  debugging: "Em debug",
  stopped: "Parado",
  crashed: "Caiu",
  exited: "Encerrado",
};

const LOCALE = "pt-BR";
const NBSP = "\u00a0";
const MEBIBYTE = 1024 * 1024;
const hourMinute = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" });
const clock = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const oneDecimal = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });

export function displayStatus(state: ServiceRuntimeState): DisplayStatus {
  if (state.status !== "stopped") return state.status;
  const exit = state.lastExit;
  if (!exit || exit.requested) return "stopped";
  return exit.code === 0 && !exit.signal ? "exited" : "crashed";
}

export function isActive(state: ServiceRuntimeState): boolean {
  return state.status !== "stopped";
}

/** "código 1 às 14:02" for runs that ended on their own; null otherwise. */
export function exitSummary(state: ServiceRuntimeState): string | null {
  const exit = state.lastExit;
  if (state.status !== "stopped" || !exit || exit.requested) return null;
  const reason = exit.signal
    ? `sinal ${exit.signal}`
    : exit.code === null
      ? "falha ao iniciar"
      : `código ${exit.code}`;
  return `${reason} às ${hourMinute.format(exit.at)}`;
}

export function formatClock(timestamp: number): string {
  return clock.format(timestamp);
}

export function formatCpu(cpuPercent: number): string {
  return `${(cpuPercent < 10 ? oneDecimal : whole).format(cpuPercent)}%`;
}

export function formatMemory(memoryBytes: number): string {
  const megabytes = memoryBytes / MEBIBYTE;
  return megabytes < 1024
    ? `${whole.format(megabytes)}${NBSP}MB`
    : `${oneDecimal.format(megabytes / 1024)}${NBSP}GB`;
}

export function formatUsage(usage: ResourceUsage): string {
  return `CPU ${formatCpu(usage.cpuPercent)} · RAM ${formatMemory(usage.memoryBytes)}`;
}

/** URL the service is reachable at: the one it announced, else the configured one while active. */
export function serviceUrl(service: ServiceSnapshot): string | null {
  if (!isActive(service.state)) return null;
  return service.state.url ?? service.appUrl;
}

export function portLabel(url: string | null): string {
  if (!url) return "";
  try {
    const { port, protocol } = new URL(url);
    return `:${port || (protocol === "https:" ? "443" : "80")}`;
  } catch {
    return "";
  }
}

/** Path of a service relative to the project root, for compact display. */
export function relativePath(path: string, root: string | null): string {
  if (!root) return path;
  const base = root.replace(/[\\/]+$/, "");
  if (path === base) return "./";
  return path.startsWith(`${base}/`) || path.startsWith(`${base}\\`) ? `${path.slice(base.length + 1)}/` : path;
}

/** Last two path segments, enough to tell projects apart in the rail. */
export function shortPath(path: string): string {
  return path.split(/[\\/]+/).filter(Boolean).slice(-2).join("/");
}

export function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
