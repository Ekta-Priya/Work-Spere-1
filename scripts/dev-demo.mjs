import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const apiDirectory = join(workspaceRoot, "api");
const webDirectory = join(workspaceRoot, "web");
const processes = [];
let stopping = false;

function startNode(name, directory, entry, args, env = {}) {
  const child = spawn(process.execPath, [entry, ...args], {
    cwd: directory,
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
  processes.push({ name, child });
  child.once("error", (error) => {
    console.error(`${name} failed to start: ${error.message}`);
    shutdown(1);
  });
  child.once("exit", (code, signal) => {
    if (!stopping) {
      console.error(`${name} exited${signal ? ` after ${signal}` : ` with code ${code}`}. Stopping demo services.`);
      shutdown(code ?? 1);
    }
  });
}

function shutdown(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const { child } of processes) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  setTimeout(() => process.exit(exitCode), 300).unref();
}

process.once("SIGINT", () => shutdown(0));
process.once("SIGTERM", () => shutdown(0));

const apiCli = join(apiDirectory, "node_modules", "tsx", "dist", "cli.mjs");
const webCli = join(webDirectory, "node_modules", "next", "dist", "bin", "next");
const demoEnv = {
  NODE_ENV: "development",
  WORKSPHERE_DEMO_MODE: "true",
  ACCESS_TOKEN_SECRET: process.env.ACCESS_TOKEN_SECRET || randomBytes(32).toString("base64url"),
  APP_ORIGIN: process.env.APP_ORIGIN || "http://localhost:3000",
};

console.log("Starting WorkSphere demo (in-memory data; it resets when stopped).");
console.log("Web: http://localhost:3000 | API: http://localhost:4000");
startNode("API", apiDirectory, apiCli, ["watch", "src/server.ts"], { ...demoEnv, PORT: "4000" });
startNode("Web", webDirectory, webCli, ["dev"], {
  ...demoEnv,
  NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000",
});
