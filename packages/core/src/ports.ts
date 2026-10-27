import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import type { ServiceConfig } from "./types";

const DEFAULT_BASE_PORT = 9229;

export async function resolveDebugPort(
  service: ServiceConfig,
  usedPorts: Set<number>,
): Promise<number> {
  let port = service.debug?.port ?? DEFAULT_BASE_PORT;
  while (usedPorts.has(port) || (await isPortOpen(port))) {
    port += 1;
  }
  return port;
}

export async function waitForDebugPort(port: number, timeoutMs = 90_000): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await isPortOpen(port)) {
      return;
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for debug port ${port}`);
}

export async function waitForHttpUrl(url: string, timeoutMs = 90_000): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await canReachHttp(url)) {
      return;
    }
    await delay(400);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

export function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function canReachHttp(url: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return Promise.resolve(false);
  }
  const lib = parsed.protocol === "https:" ? https : http;
  return new Promise((resolve) => {
    const request = lib.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: "GET",
        timeout: 2000,
      },
      (response) => {
        response.resume();
        resolve(true);
      },
    );
    request.on("error", () => resolve(false));
    request.on("timeout", () => {
      request.destroy();
      resolve(false);
    });
    request.end();
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
