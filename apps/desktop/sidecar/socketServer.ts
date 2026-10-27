import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import * as readline from "node:readline";

type LineHandler = (line: string, reply: (envelope: unknown) => void) => void;

function isSocketAlive(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.connect(socketPath);
    probe.once("connect", () => {
      probe.destroy();
      resolve(true);
    });
    probe.once("error", () => resolve(false));
  });
}

/** JSON-lines server on a user-only Unix socket; each line is answered on the same connection. */
export async function listenOnSocket(socketPath: string, onLine: LineHandler): Promise<net.Server> {
  const dir = path.dirname(socketPath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700);
  if (await isSocketAlive(socketPath)) {
    throw new Error(`Another DevPanel is already listening on ${socketPath}`);
  }
  await fs.rm(socketPath, { force: true });

  const server = net.createServer((socket) => {
    const reply = (envelope: unknown) => {
      if (!socket.destroyed) {
        socket.write(`${JSON.stringify(envelope)}\n`);
      }
    };
    readline
      .createInterface({ input: socket, crlfDelay: Infinity })
      .on("line", (line) => onLine(line, reply));
    socket.on("error", () => socket.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
  await fs.chmod(socketPath, 0o600);
  return server;
}
