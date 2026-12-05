import "./load-env.js";
import { createServer } from "node:http";
import { createApp } from "./app.js";
import { assertAuthConfiguration } from "./crypto.js";
import { MemoryStore } from "./memory-store.js";
import { PostgresStore } from "./postgres-store.js";

assertAuthConfiguration();
const demoMode = process.env.WORKSPHERE_DEMO_MODE === "true";
if (demoMode && process.env.NODE_ENV === "production") {
  throw new Error("WORKSPHERE_DEMO_MODE cannot be enabled in production");
}
if (!process.env.DATABASE_URL && !demoMode) {
  throw new Error("DATABASE_URL must be configured before starting the API");
}

const port = Number(process.env.API_PORT ?? process.env.PORT ?? 4000);
const host = process.env.API_HOST ?? "0.0.0.0";
const store = demoMode ? new MemoryStore() : new PostgresStore();
const server = createServer(createApp(store));
server.listen(port, host, () => {
  console.log(JSON.stringify({ level: "info", message: "api_started", host, port, storage: demoMode ? "memory_demo" : "postgres" }));
});

async function shutdown(signal: string): Promise<void> {
  console.log(JSON.stringify({ level: "info", message: "api_shutdown", signal }));
  server.close(async () => {
    if (store instanceof PostgresStore) await store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
