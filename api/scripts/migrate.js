import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { Pool } from "pg";

const apiDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
config({ path: resolve(apiDirectory, ".env") });
config({ path: resolve(apiDirectory, "..", ".env.local") });

const migrationUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!migrationUrl) throw new Error("DATABASE_URL or DATABASE_URL_UNPOOLED must be set before running migrations");

const pool = new Pool({ connectionString: migrationUrl });
const migrationsDirectory = resolve(apiDirectory, "..", "database", "migrations");
try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      migration_name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const migrationNames = (await readdir(migrationsDirectory))
    .filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  for (const migrationName of migrationNames) {
    const alreadyApplied = await pool.query(
      "SELECT 1 FROM schema_migrations WHERE migration_name = $1",
      [migrationName],
    );
    if (alreadyApplied.rowCount) continue;
    const sql = await readFile(join(migrationsDirectory, migrationName), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (migration_name) VALUES ($1)", [migrationName]);
      await client.query("COMMIT");
      console.log(JSON.stringify({ level: "info", message: "migration_applied", migration: migrationName }));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
} catch (error) {
  console.error(JSON.stringify({
    level: "error",
    message: "database_migration_failed",
    error: error instanceof Error ? error.message : "unknown error",
  }));
  process.exitCode = 1;
} finally {
  await pool.end();
}
