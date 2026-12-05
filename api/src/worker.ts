import "./load-env.js";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const providerUrl = process.env.EMAIL_PROVIDER_URL;
const providerToken = process.env.EMAIL_PROVIDER_TOKEN;
const maxAttempts = 5;
const leaseSeconds = 120;
let stopping = false;

export function retryDelayMs(attempt: number): number {
  const base = 1000 * 2 ** Math.max(0, attempt - 1);
  return Math.min(base, 60 * 60 * 1000);
}

interface OutboxJob {
  id: string;
  idempotency_key: string;
  event_type: string;
  payload: Record<string, unknown>;
  attempts: number;
}

async function claimJob(): Promise<OutboxJob | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT id, idempotency_key, event_type, payload, attempts
       FROM notification_outbox
       WHERE delivered_at IS NULL AND failed_at IS NULL AND available_at <= now()
       ORDER BY available_at, created_at
       FOR UPDATE SKIP LOCKED LIMIT 1`,
    );
    if (!result.rowCount) {
      await client.query("COMMIT");
      return null;
    }
    const job = result.rows[0] as OutboxJob;
    await client.query(
      `UPDATE notification_outbox
       SET attempts = attempts + 1, available_at = now() + ($2 * interval '1 second')
       WHERE id = $1`,
      [job.id, leaseSeconds],
    );
    await client.query("COMMIT");
    return { ...job, attempts: Number(job.attempts) + 1 };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function markDelivered(job: OutboxJob): Promise<void> {
  await pool.query(
    `UPDATE notification_outbox SET delivered_at = now(), last_error = NULL
     WHERE id = $1 AND delivered_at IS NULL`,
    [job.id],
  );
}

async function recordFailure(job: OutboxJob, error: unknown): Promise<void> {
  const rawMessage = error instanceof Error ? error.message : "delivery_failed";
  const message = /^[a-z0-9_]+$/.test(rawMessage) ? rawMessage : "delivery_failed";
  if (job.attempts >= maxAttempts) {
    await pool.query(
      `UPDATE notification_outbox SET failed_at = now(), last_error = $2
       WHERE id = $1 AND delivered_at IS NULL`,
      [job.id, message],
    );
  } else {
    await pool.query(
      `UPDATE notification_outbox SET available_at = now() + ($2 * interval '1 millisecond'), last_error = $3
       WHERE id = $1 AND delivered_at IS NULL`,
      [job.id, retryDelayMs(job.attempts), message],
    );
  }
  console.error(JSON.stringify({
    level: "error",
    message: "notification_delivery_failed",
    eventType: job.event_type,
    attempts: job.attempts,
    terminal: job.attempts >= maxAttempts,
    error: message,
  }));
}

async function deliver(job: OutboxJob): Promise<void> {
  if (!providerUrl || !providerToken) {
    throw new Error("email_provider_not_configured");
  }
  const url = new URL(providerUrl);
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error("email_provider_requires_https");
  }
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${providerToken}`,
      "Content-Type": "application/json",
      "Idempotency-Key": job.idempotency_key,
    },
    body: JSON.stringify({ eventType: job.event_type, payload: job.payload }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`email_provider_http_${response.status}`);
}

async function processOne(): Promise<boolean> {
  const job = await claimJob();
  if (!job) return false;
  try {
    await deliver(job);
    await markDelivered(job);
    console.log(JSON.stringify({ level: "info", message: "notification_delivered", eventType: job.event_type, attempts: job.attempts }));
  } catch (error) {
    await recordFailure(job, error);
  }
  return true;
}

async function run(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be configured for the notification worker");
  if (!providerUrl || !providerToken) {
    console.warn(JSON.stringify({
      level: "warn",
      message: "email_provider_unconfigured",
      detail: "Outbox jobs will be retried and moved to dead-letter state after the configured attempt limit.",
    }));
  }
  while (!stopping) {
    try {
      if (!(await processOne())) await sleep(1000);
    } catch (error) {
      console.error(JSON.stringify({
        level: "error",
        message: "notification_worker_iteration_failed",
        error: error instanceof Error ? error.message : "unknown error",
      }));
      await sleep(2000);
    }
  }
}

async function shutdown(signal: string): Promise<void> {
  stopping = true;
  console.log(JSON.stringify({ level: "info", message: "notification_worker_shutdown", signal }));
  await pool.end();
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void run().catch((error: unknown) => {
    console.error(JSON.stringify({ level: "error", message: "notification_worker_start_failed", error: error instanceof Error ? error.message : "unknown error" }));
    process.exitCode = 1;
  });
}
