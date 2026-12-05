import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const apiDirectory = fileURLToPath(new URL("../", import.meta.url));
const tsxCli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
const child = spawn(
  process.execPath,
  [tsxCli, "watch", "src/server.ts"],
  {
    cwd: apiDirectory,
    env: {
      ...process.env,
      WORKSPHERE_DEMO_MODE: "true",
      ACCESS_TOKEN_SECRET: process.env.ACCESS_TOKEN_SECRET || "local-demo-secret-change-before-use-123456789",
      APP_ORIGIN: process.env.APP_ORIGIN || "http://localhost:3000",
      NODE_ENV: "development",
    },
    stdio: "inherit",
  },
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => child.kill(signal));
}

child.once("error", (error) => {
  console.error("Could not start the demo API:", error.message);
  process.exitCode = 1;
});

child.once("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exitCode = code ?? 1;
});
