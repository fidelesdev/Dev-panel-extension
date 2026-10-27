import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const WORKSPACE_FILE_EXTENSION = ".code-workspace";

const workspaceSchema = z.object({
  folders: z.array(z.object({ path: z.string().optional(), uri: z.string().optional() })),
});

export function isWorkspaceFile(filePath: string): boolean {
  return filePath.toLowerCase().endsWith(WORKSPACE_FILE_EXTENSION);
}

/** `.code-workspace` files are JSONC: drop comments and trailing commas outside strings. */
function stripJsonc(source: string): string {
  let output = "";
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '"') {
      const start = index;
      index += 1;
      while (index < source.length && source[index] !== '"') {
        index += source[index] === "\\" ? 2 : 1;
      }
      index += 1;
      output += source.slice(start, index);
    } else if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") index += 1;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end === -1 ? source.length : end + 2;
    } else {
      output += char;
      index += 1;
    }
  }
  return output.replace(/,(\s*[}\]])/g, "$1");
}

/** Absolute folder paths of a VS Code / Cursor multi-root workspace, in file order. */
export async function readWorkspaceRoots(workspaceFile: string): Promise<string[]> {
  const raw = await fs.readFile(workspaceFile, "utf8");
  const { folders } = workspaceSchema.parse(JSON.parse(stripJsonc(raw)));
  const baseDir = path.dirname(workspaceFile);
  const roots = folders
    .map((folder) => {
      if (folder.path) return path.resolve(baseDir, folder.path);
      if (folder.uri?.startsWith("file://")) return fileURLToPath(folder.uri);
      return null;
    })
    .filter((root): root is string => Boolean(root));
  const unique = [...new Set(roots)];
  if (!unique.length) {
    throw new Error(`Nenhuma pasta local em ${path.basename(workspaceFile)}`);
  }
  return unique;
}
