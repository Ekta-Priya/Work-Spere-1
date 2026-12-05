import "../src/load-env.js";
import bcrypt from "bcryptjs";
import { Pool } from "pg";

if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEVELOPMENT_SEED !== "true") {
  throw new Error("Development seed is disabled; set ALLOW_DEVELOPMENT_SEED=true outside production");
}
const email = process.env.SEED_OWNER_EMAIL?.trim().toLowerCase();
const password = process.env.SEED_OWNER_PASSWORD;
if (!email || !password || password.length < 12) {
  throw new Error("Set SEED_OWNER_EMAIL and a SEED_OWNER_PASSWORD of at least 12 characters");
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set before seeding");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query("SELECT id FROM users WHERE email = $1", [email]);
    if (existing.rowCount) {
      throw new Error("Seed owner email already exists; refusing to overwrite user data");
    }
    const user = await client.query(
      "INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id",
      [email, await bcrypt.hash(password, 12), "WorkSphere Demo Owner"],
    );
    const organization = await client.query(
      "INSERT INTO organizations (name, slug) VALUES ('Demo Workspace', 'demo-workspace') RETURNING id",
    );
    const organizationId = organization.rows[0].id as string;
    await client.query(
      "INSERT INTO organization_memberships (organization_id, user_id, role) VALUES ($1, $2, 'owner')",
      [organizationId, user.rows[0].id],
    );
    const project = await client.query(
      "INSERT INTO projects (organization_id, name, description, created_by) VALUES ($1, 'Launch planning', 'Synthetic local development project', $2) RETURNING id",
      [organizationId, user.rows[0].id],
    );
    await client.query(
      "INSERT INTO tasks (organization_id, project_id, title, created_by) VALUES ($1, $2, 'Review the release checklist', $3)",
      [organizationId, project.rows[0].id, user.rows[0].id],
    );
    await client.query("COMMIT");
    console.log("Created a synthetic local development organization, owner, project, and task.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
