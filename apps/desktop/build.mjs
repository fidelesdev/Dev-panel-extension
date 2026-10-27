import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const desktopDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(desktopDir, "../..");
const tauriDir = path.join(desktopDir, "src-tauri");
const distDir = path.join(desktopDir, "dist");
const sidecarDir = path.join(tauriDir, "resources", "sidecar");
const release = process.argv.includes("--release");

const NODE_PTY_RUNTIME_FILES = ["package.json", "lib", path.join("build", "Release", "pty.node")];

async function buildWeb() {
  await esbuild.build({
    entryPoints: { main: path.join(desktopDir, "web", "main.ts") },
    bundle: true,
    outdir: distDir,
    format: "iife",
    platform: "browser",
    target: "es2022",
    tsconfig: path.join(desktopDir, "web", "tsconfig.json"),
    sourcemap: !release,
    minify: release,
  });
  await fs.copyFile(path.join(desktopDir, "web", "index.html"), path.join(distDir, "index.html"));
}

async function buildSidecar() {
  await esbuild.build({
    entryPoints: {
      sidecar: path.join(desktopDir, "sidecar", "main.ts"),
      mcp: path.join(desktopDir, "sidecar", "mcp", "main.ts"),
    },
    bundle: true,
    outdir: sidecarDir,
    format: "cjs",
    platform: "node",
    target: "node22",
    external: ["node-pty"],
    tsconfig: path.join(desktopDir, "sidecar", "tsconfig.json"),
    sourcemap: !release,
  });

  const ptySource = path.join(repoRoot, "node_modules", "node-pty");
  const ptyTarget = path.join(sidecarDir, "node_modules", "node-pty");
  const isRuntimeFile = (source) => !/(\.map|\.test\.js)$/.test(source);
  for (const entry of NODE_PTY_RUNTIME_FILES) {
    await fs.cp(path.join(ptySource, entry), path.join(ptyTarget, entry), {
      recursive: true,
      filter: isRuntimeFile,
    });
  }
}

/** Tauri expects external binaries suffixed with the Rust target triple. */
async function copyNodeRuntime() {
  const rustInfo = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  const triple = rustInfo.match(/^host:\s*(\S+)/m)?.[1];
  if (!triple) {
    throw new Error("Could not detect the Rust target triple (rustc -vV)");
  }
  const target = path.join(tauriDir, "binaries", `devpanel-node-${triple}`);
  const stampFile = `${target}.source`;
  const stamp = `${process.execPath}@${process.version}`;
  const currentStamp = await fs.readFile(stampFile, "utf8").catch(() => "");
  if (currentStamp === stamp) {
    return;
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(process.execPath, target);
  await fs.chmod(target, 0o755);
  try {
    execFileSync("strip", ["--strip-debug", target]);
  } catch {
    console.warn("strip not available; bundling unstripped node binary");
  }
  await fs.writeFile(stampFile, stamp, "utf8");
}

await Promise.all([
  fs.rm(distDir, { recursive: true, force: true }),
  fs.rm(sidecarDir, { recursive: true, force: true }),
]);
await Promise.all([buildWeb(), buildSidecar(), copyNodeRuntime()]);
console.log(`desktop assets built (${release ? "release" : "dev"})`);
