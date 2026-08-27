import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";

const watch = process.argv.includes("--watch");

function copyXtermAssets() {
  const outDir = path.join("media", "vendor", "xterm");
  fs.mkdirSync(outDir, { recursive: true });
  const copies = [
    ["node_modules/@xterm/xterm/css/xterm.css", "xterm.css"],
    ["node_modules/@xterm/xterm/lib/xterm.js", "xterm.js"],
    ["node_modules/@xterm/addon-fit/lib/addon-fit.js", "addon-fit.js"],
  ];
  for (const [from, name] of copies) {
    fs.copyFileSync(from, path.join(outDir, name));
  }
}

const context = await esbuild.context({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  outfile: "dist/extension.js",
  external: ["vscode", "node-pty"],
  format: "cjs",
  platform: "node",
  target: "node18",
  sourcemap: true,
  minify: false,
});

copyXtermAssets();

if (watch) {
  await context.watch();
  console.log("watching...");
} else {
  await context.rebuild();
  await context.dispose();
  console.log("build complete");
}
