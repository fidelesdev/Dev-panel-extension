import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import { promisify } from "node:util";
import type { ResourceUsage } from "./types";

const execFileAsync = promisify(execFile);

type ProcessSample = {
  pid: number;
  ppid: number;
  /** Cumulative CPU time in seconds, when the platform exposes it (Linux). */
  cpuSeconds?: number;
  /** Instant CPU usage of one core in percent, when only that is available (macOS `ps`). */
  cpuPercentOfCore?: number;
  memoryBytes: number;
};

type LinuxUnits = { ticksPerSecond: number; pageSize: number };

let linuxUnits: Promise<LinuxUnits> | undefined;

async function getconf(name: string, fallback: number): Promise<number> {
  try {
    const value = Number((await execFileAsync("getconf", [name])).stdout.trim());
    return Number.isFinite(value) && value > 0 ? value : fallback;
  } catch {
    return fallback;
  }
}

function readLinuxUnits(): Promise<LinuxUnits> {
  linuxUnits ??= Promise.all([getconf("CLK_TCK", 100), getconf("PAGESIZE", 4096)]).then(
    ([ticksPerSecond, pageSize]) => ({ ticksPerSecond, pageSize }),
  );
  return linuxUnits;
}

/** `/proc/<pid>/stat`: the command name may contain spaces, so fields are counted after the last `)`. */
async function readLinuxProcesses(): Promise<ProcessSample[]> {
  const { ticksPerSecond, pageSize } = await readLinuxUnits();
  const entries = await fs.readdir("/proc");
  const samples = await Promise.all(
    entries
      .filter((entry) => /^\d+$/.test(entry))
      .map(async (entry): Promise<ProcessSample | null> => {
        try {
          const stat = await fs.readFile(`/proc/${entry}/stat`, "utf8");
          const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
          return {
            pid: Number(entry),
            ppid: Number(fields[1]),
            cpuSeconds: (Number(fields[11]) + Number(fields[12])) / ticksPerSecond,
            memoryBytes: Number(fields[21]) * pageSize,
          };
        } catch {
          return null;
        }
      }),
  );
  return samples.filter((sample): sample is ProcessSample => sample !== null);
}

async function readPsProcesses(): Promise<ProcessSample[]> {
  const { stdout } = await execFileAsync("ps", ["-A", "-o", "pid=,ppid=,%cpu=,rss="]);
  return stdout
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((columns) => columns.length === 4 && columns.every(Number.isFinite))
    .map(([pid, ppid, cpuPercentOfCore, rssKb]) => ({ pid, ppid, cpuPercentOfCore, memoryBytes: rssKb * 1024 }));
}

function readProcesses(): Promise<ProcessSample[]> | null {
  if (process.platform === "linux") return readLinuxProcesses();
  if (process.platform === "darwin") return readPsProcesses();
  return null;
}

function treeOf(rootPid: number, childrenByParent: Map<number, ProcessSample[]>, byPid: Map<number, ProcessSample>) {
  const root = byPid.get(rootPid);
  if (!root) return [];
  const tree = [root];
  for (let index = 0; index < tree.length; index++) {
    tree.push(...(childrenByParent.get(tree[index].pid) ?? []));
  }
  return tree;
}

/**
 * CPU and RAM of whole process trees (`npm run dev` → node → workers), CPU as a share of the whole machine.
 * Keeps the previous CPU times so each sample reflects only the last interval.
 */
export class ResourceSampler {
  private previousCpu = new Map<number, number>();
  private previousAt = 0;

  /** `null` when the platform is not supported. */
  async sample(rootPids: Map<string, number>): Promise<Map<string, ResourceUsage> | null> {
    const reading = readProcesses();
    if (!reading) return null;
    const processes = await reading;
    const now = Date.now();
    const elapsedSeconds = this.previousAt ? (now - this.previousAt) / 1000 : 0;
    const cores = os.cpus().length || 1;

    const byPid = new Map(processes.map((sample) => [sample.pid, sample]));
    const childrenByParent = new Map<number, ProcessSample[]>();
    for (const sample of processes) {
      const siblings = childrenByParent.get(sample.ppid) ?? [];
      siblings.push(sample);
      childrenByParent.set(sample.ppid, siblings);
    }

    const usages = new Map<string, ResourceUsage>();
    const currentCpu = new Map<number, number>();
    for (const [serviceId, rootPid] of rootPids) {
      let coreSeconds = 0;
      let corePercent = 0;
      let memoryBytes = 0;
      for (const sample of treeOf(rootPid, childrenByParent, byPid)) {
        memoryBytes += sample.memoryBytes;
        corePercent += sample.cpuPercentOfCore ?? 0;
        if (sample.cpuSeconds !== undefined) {
          currentCpu.set(sample.pid, sample.cpuSeconds);
          // A process born during the interval spent all its CPU time inside it.
          coreSeconds += Math.max(0, sample.cpuSeconds - (this.previousCpu.get(sample.pid) ?? 0));
        }
      }
      const fromTimes = elapsedSeconds > 0 ? (coreSeconds / elapsedSeconds) * 100 : 0;
      usages.set(serviceId, {
        cpuPercent: Math.min(100, (fromTimes + corePercent) / cores),
        memoryBytes,
      });
    }
    this.previousCpu = currentCpu;
    this.previousAt = now;
    return usages;
  }
}
