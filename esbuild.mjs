import * as esbuild from "esbuild";

const watch = process.argv.includes("--watch");

const extensionBuild = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  outfile: "dist/extension.js",
  external: ["vscode", "node-pty"],
  format: "cjs",
  platform: "node",
  target: "node18",
  sourcemap: true,
  minify: false,
};

const webviewBuild = {
  entryPoints: { webview: "packages/ui/src/vscodeEntry.ts" },
  bundle: true,
  outdir: "dist/ui",
  format: "iife",
  platform: "browser",
  target: "es2022",
  tsconfig: "packages/ui/tsconfig.json",
  sourcemap: true,
  minify: !watch,
};

const contexts = await Promise.all([esbuild.context(extensionBuild), esbuild.context(webviewBuild)]);

if (watch) {
  await Promise.all(contexts.map((context) => context.watch()));
  console.log("watching...");
} else {
  await Promise.all(contexts.map((context) => context.rebuild()));
  await Promise.all(contexts.map((context) => context.dispose()));
  console.log("build complete");
}
