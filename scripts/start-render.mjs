import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const apiDirectory = join(workspaceRoot, "api");
const webDirectory = join(workspaceRoot, "web");
const apiEntry = join(apiDirectory, "dist", "src", "server.js");
const nextServer = join(webDirectory, ".next", "standalone", "server.js");
const apiPort = process.env.API_PORT?.trim() || "4000";
const apiHost = process.env.API_HOST?.trim() || "127.0.0.1";
const webPort = process.env.PORT?.trim() || "3000";
const children = [];
let stopping = false;

function start(name, entry, args, cwd, env = {}) {
  const child = spawn(process.execPath, [entry, ...args], {
    cwd,
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
  children.push({ name, child });
  child.once("error", (error) => {
    console.error(`${name} failed to start: ${error.message}`);
    void shutdown(1);
  });
  child.once("close", (code, signal) => {
    if (!stopping) {
      console.error(`${name} exited${signal ? ` after ${signal}` : ` with code ${code}`}. Stopping Render service.`);
      void shutdown(code ?? 1);
    }
  });
}

async function shutdown(exitCode) {
  if (stopping) return;
  stopping = true;
  const active = children.filter(({ child }) => child.exitCode === null && child.signalCode === null);
  if (active.length === 0) {
    process.exitCode = exitCode;
    return;
  }

  const timeout = setTimeout(() => {
    for (const { child } of active) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
    process.exitCode = exitCode || 1;
  }, 10000);

  await Promise.all(active.map(({ child }) => new Promise((resolveExit) => {
    child.once("close", resolveExit);
    child.kill("SIGTERM");
  })));
  clearTimeout(timeout);
  process.exitCode = exitCode;
}

process.once("SIGINT", () => void shutdown(0));
process.once("SIGTERM", () => void shutdown(0));

start("API", apiEntry, [], apiDirectory, {
  API_HOST: apiHost,
  API_PORT: apiPort,
});
start("Web", nextServer, [], join(webDirectory, ".next", "standalone"), {
  HOSTNAME: "0.0.0.0",
  PORT: webPort,
});
