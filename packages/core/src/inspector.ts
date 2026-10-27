import * as http from "node:http";
import type { InspectorInfo } from "./protocol";

type InspectorTarget = {
  devtoolsFrontendUrl?: unknown;
  devtoolsFrontendUrlCompat?: unknown;
};

const INSPECTOR_WAIT_MS = 5000;
const INSPECTOR_POLL_MS = 250;

/**
 * Reads the Node inspector target list to build a Chrome DevTools URL for the port.
 * Right after a debug launch the inspector is not listening yet, so it polls briefly.
 */
export async function fetchInspectorInfo(port: number, timeoutMs = INSPECTOR_WAIT_MS): Promise<InspectorInfo> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const devtoolsUrl = await readDevtoolsUrl(port);
    if (devtoolsUrl || Date.now() >= deadline) {
      return { port, devtoolsUrl };
    }
    await new Promise((resolve) => setTimeout(resolve, INSPECTOR_POLL_MS));
  }
}

async function readDevtoolsUrl(port: number): Promise<string | null> {
  const targets = await getJson(`http://127.0.0.1:${port}/json/list`).catch(() => []);
  const first: InspectorTarget | undefined = Array.isArray(targets) ? targets[0] : undefined;
  const url = first?.devtoolsFrontendUrl ?? first?.devtoolsFrontendUrlCompat;
  return typeof url === "string" ? url : null;
}

function getJson(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { timeout: 2000 }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
      });
      response.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on("timeout", () => request.destroy(new Error("Inspector request timed out")));
    request.on("error", reject);
  });
}
