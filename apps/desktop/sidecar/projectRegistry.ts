import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import { WORKSPACE_FILE_EXTENSION, type ProjectInfo } from "@devpanel/core";

const registrySchema = z.object({
  projects: z.array(z.object({ root: z.string().min(1) })),
});

function configDir(): string {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "devpanel");
}

/** `root` is a folder or a `.code-workspace` file. */
export function projectInfoFromRoot(root: string): ProjectInfo {
  const normalized = path.resolve(root);
  return {
    id: createHash("sha1").update(normalized).digest("hex").slice(0, 12),
    name: path.basename(normalized, WORKSPACE_FILE_EXTENSION) || normalized,
    root: normalized,
  };
}

/** Ordered list of project roots opened in the desktop app. */
export class ProjectRegistry {
  constructor(private readonly filePath = path.join(configDir(), "desktop.json")) {}

  async load(): Promise<string[]> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch {
      return [];
    }
    try {
      const parsed = registrySchema.parse(JSON.parse(raw));
      return parsed.projects.map((project) => project.root);
    } catch (error) {
      console.error(`[devpanel] ignoring invalid ${this.filePath}:`, error);
      return [];
    }
  }

  async save(roots: string[]): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const content = `${JSON.stringify({ projects: roots.map((root) => ({ root })) }, null, 2)}\n`;
    const temporary = `${this.filePath}.tmp`;
    await fs.writeFile(temporary, content, "utf8");
    await fs.rename(temporary, this.filePath);
  }
}
