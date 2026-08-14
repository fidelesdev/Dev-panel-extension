import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type GithubJob = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
};

export type GithubActionsSnapshot = {
  available: boolean;
  loading?: boolean;
  error?: string;
  repo?: string;
  branch?: string;
  run?: {
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    url: string;
    event: string;
    updatedAt: string;
  };
  jobs: GithubJob[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: 8_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return stdout.trim();
}

async function runGh(cwd: string, args: string[], maxBuffer = 8 * 1024 * 1024): Promise<string> {
  const { stdout } = await execFileAsync("gh", args, {
    cwd,
    timeout: 45_000,
    maxBuffer,
  });
  return stdout.trim();
}

export async function findGitRoot(startDir: string): Promise<string | undefined> {
  let current = path.resolve(startDir);
  while (true) {
    try {
      const stats = await fs.stat(path.join(current, ".git"));
      if (stats.isDirectory() || stats.isFile()) {
        return current;
      }
    } catch {
      // keep walking
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

function parseGithubRepo(remoteUrl: string): string | undefined {
  const sshMatch = remoteUrl.match(/git@github\.com:([^/]+\/[^/]+?)(?:\.git)?$/);
  if (sshMatch) {
    return sshMatch[1];
  }
  const httpsMatch = remoteUrl.match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/);
  if (httpsMatch) {
    return httpsMatch[1];
  }
  return undefined;
}

export async function loadGithubActions(serviceCwd: string): Promise<GithubActionsSnapshot> {
  const gitRoot = await findGitRoot(serviceCwd);
  if (!gitRoot) {
    return { available: false, jobs: [], error: "Pasta não é um repositório git" };
  }

  let remote: string;
  let branch: string;
  try {
    remote = await runGit(gitRoot, ["remote", "get-url", "origin"]);
    branch = await runGit(gitRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  } catch {
    return { available: false, jobs: [], error: "Não foi possível ler remote/branch" };
  }

  const repo = parseGithubRepo(remote);
  if (!repo) {
    return {
      available: false,
      jobs: [],
      error: "Remote origin não é GitHub",
    };
  }

  if (branch === "HEAD") {
    return { available: true, repo, branch, jobs: [], error: "HEAD detached — sem branch para Actions" };
  }

  try {
    const listRaw = await runGh(gitRoot, [
      "run",
      "list",
      "--repo",
      repo,
      "--branch",
      branch,
      "--limit",
      "1",
      "--json",
      "databaseId,name,displayTitle,status,conclusion,url,event,updatedAt,workflowName",
    ]);
    const listed: unknown = JSON.parse(listRaw);
    if (!Array.isArray(listed) || listed.length === 0) {
      return { available: true, repo, branch, jobs: [], error: "Nenhum workflow nesta branch" };
    }

    const runRecord = listed[0];
    if (!isRecord(runRecord) || typeof runRecord.databaseId !== "number") {
      return { available: true, repo, branch, jobs: [], error: "Resposta inválida do gh" };
    }

    const runId = runRecord.databaseId;
    const jobsRaw = await runGh(gitRoot, [
      "run",
      "view",
      String(runId),
      "--repo",
      repo,
      "--json",
      "jobs",
    ]);
    const jobsParsed: unknown = JSON.parse(jobsRaw);
    const jobs: GithubJob[] = [];
    if (isRecord(jobsParsed) && Array.isArray(jobsParsed.jobs)) {
      for (const job of jobsParsed.jobs) {
        if (!isRecord(job) || typeof job.databaseId !== "number" || typeof job.name !== "string") {
          continue;
        }
        jobs.push({
          id: job.databaseId,
          name: job.name,
          status: typeof job.status === "string" ? job.status : "unknown",
          conclusion: typeof job.conclusion === "string" ? job.conclusion : null,
        });
      }
    }

    return {
      available: true,
      repo,
      branch,
      run: {
        id: runId,
        name:
          (typeof runRecord.displayTitle === "string" && runRecord.displayTitle) ||
          (typeof runRecord.workflowName === "string" && runRecord.workflowName) ||
          (typeof runRecord.name === "string" && runRecord.name) ||
          `run ${runId}`,
        status: typeof runRecord.status === "string" ? runRecord.status : "unknown",
        conclusion: typeof runRecord.conclusion === "string" ? runRecord.conclusion : null,
        url: typeof runRecord.url === "string" ? runRecord.url : `https://github.com/${repo}/actions/runs/${runId}`,
        event: typeof runRecord.event === "string" ? runRecord.event : "",
        updatedAt: typeof runRecord.updatedAt === "string" ? runRecord.updatedAt : "",
      },
      jobs,
    };
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (text.includes("gh") && (text.includes("ENOENT") || text.includes("not found"))) {
      return {
        available: false,
        repo,
        branch,
        jobs: [],
        error: "Instale o GitHub CLI (gh) e rode gh auth login",
      };
    }
    return {
      available: true,
      repo,
      branch,
      jobs: [],
      error: text.split("\n")[0] ?? text,
    };
  }
}

export async function loadGithubJobLogs(
  serviceCwd: string,
  runId: number,
  jobId: number,
): Promise<string> {
  const gitRoot = await findGitRoot(serviceCwd);
  if (!gitRoot) {
    throw new Error("Pasta não é um repositório git");
  }
  const remote = await runGit(gitRoot, ["remote", "get-url", "origin"]);
  const repo = parseGithubRepo(remote);
  if (!repo) {
    throw new Error("Remote origin não é GitHub");
  }

  const logs = await runGh(
    gitRoot,
    ["run", "view", String(runId), "--repo", repo, "--job", String(jobId), "--log"],
    16 * 1024 * 1024,
  );
  return logs.slice(-80_000);
}
