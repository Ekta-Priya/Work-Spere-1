import { cp, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const webDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..", "web");
const standaloneDirectory = join(webDirectory, ".next", "standalone");
const staticDirectory = join(webDirectory, ".next", "static");
const standaloneStaticDirectory = join(standaloneDirectory, ".next", "static");
const publicDirectory = join(webDirectory, "public");

await mkdir(dirname(standaloneStaticDirectory), { recursive: true });
await cp(staticDirectory, standaloneStaticDirectory, { recursive: true });
if (existsSync(publicDirectory)) {
  await cp(publicDirectory, join(standaloneDirectory, "public"), { recursive: true });
}
