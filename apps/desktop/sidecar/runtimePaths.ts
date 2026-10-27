import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * MCP clients may spawn the bridge with a minimal environment (no XDG_RUNTIME_DIR),
 * so fall back to systemd's per-user runtime dir to land on the same socket as the app.
 */
export function userRuntimeDir(): string | null {
  if (process.env.XDG_RUNTIME_DIR) {
    return process.env.XDG_RUNTIME_DIR;
  }
  const systemdDir = `/run/user/${os.userInfo().uid}`;
  return fs.existsSync(systemdDir) ? systemdDir : null;
}

export function sidecarSocketPath(): string {
  const runtimeDir = userRuntimeDir();
  const dir = runtimeDir
    ? path.join(runtimeDir, "devpanel")
    : path.join(os.tmpdir(), `devpanel-${os.userInfo().uid}`);
  return path.join(dir, "sidecar.sock");
}
