import { readdir, rm } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const generatedPaths = [
  "api/dist",
  "api/coverage",
  "web/.next",
  "web/out",
  "web/coverage",
  "python/.pytest_cache",
  "python/src/worksphere_analytics.egg-info",
];

async function removePythonCaches(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return;
    throw error;
  }

  for (const entry of entries) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory() && entry.name === "__pycache__") {
      await rm(entryPath, { recursive: true, force: true });
    } else if (entry.isDirectory() && entry.name !== ".venv") {
      await removePythonCaches(entryPath);
    }
  }
}

for (const path of generatedPaths) {
  const resolvedPath = resolve(workspaceRoot, path);
  const relativePath = relative(workspaceRoot, resolvedPath);
  if (!relativePath || relativePath.startsWith(`..${sep}`) || relativePath === "..") {
    throw new Error(`Refusing to clean path outside the workspace: ${path}`);
  }
  await rm(resolvedPath, { recursive: true, force: true });
}

await removePythonCaches(resolve(workspaceRoot, "python"));
console.log("Removed generated build, coverage, test-cache, and Python bytecode artifacts.");
