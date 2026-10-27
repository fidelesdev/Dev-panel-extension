import type { ServiceSnapshot } from "@devpanel/core/protocol";
import type { ResourceUsage, ServiceRuntimeState } from "@devpanel/core/types";
import { currentLocale, t, type Locale } from "./i18n";

/** What the panel shows: `stopped` from the backend splits by how the last run ended. */
export type DisplayStatus = "running" | "debugging" | "stopped" | "crashed" | "exited";

export function statusLabel(status: DisplayStatus): string {
  return t(`status.${status}` as const);
}

const NBSP = "\u00a0";
const MEBIBYTE = 1024 * 1024;

type Formatters = {
  hourMinute: Intl.DateTimeFormat;
  clock: Intl.DateTimeFormat;
  oneDecimal: Intl.NumberFormat;
  whole: Intl.NumberFormat;
};

/** Built once per locale: every log line formats a timestamp. */
const formatterCache = new Map<Locale, Formatters>();

function formatters(): Formatters {
  const locale = currentLocale();
  let cached = formatterCache.get(locale);
  if (!cached) {
    cached = {
      hourMinute: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
      clock: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }),
      oneDecimal: new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
      whole: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
    };
    formatterCache.set(locale, cached);
  }
  return cached;
}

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
    ? t("exit.signal", { signal: exit.signal })
    : exit.code === null
      ? t("exit.failedToStart")
      : t("exit.code", { code: exit.code });
  return t("exit.at", { reason, time: formatters().hourMinute.format(exit.at) });
}

export function formatClock(timestamp: number): string {
  return formatters().clock.format(timestamp);
}

export function formatCpu(cpuPercent: number): string {
  const { oneDecimal, whole } = formatters();
  return `${(cpuPercent < 10 ? oneDecimal : whole).format(cpuPercent)}%`;
}

export function formatMemory(memoryBytes: number): string {
  const { oneDecimal, whole } = formatters();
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
