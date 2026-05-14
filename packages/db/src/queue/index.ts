// BullMQ producer + worker connection helpers. The web app (producer) and the
// worker (consumer) both call into here so they share one place for queue
// names, options, and Redis connection setup.
//
// Why this lives in @lensight/db rather than its own package: BullMQ is
// infrastructure, like Postgres and ClickHouse. Per the brief §3 layout we
// keep the package count to three.

import { Queue, Worker, type Processor, type QueueOptions, type WorkerOptions } from "bullmq";
import { Redis } from "ioredis";
import { INGEST_QUEUE_NAME, type IngestJob } from "@lensight/shared";
import { loadEnv } from "../env.js";

let cachedConnection: Redis | null = null;
let cachedQueue: Queue<IngestJob> | null = null;

/**
 * Shared ioredis connection. BullMQ requires `maxRetriesPerRequest: null` on
 * the connection used by Workers; we apply it on the producer too for
 * consistency.
 */
export function getRedisConnection(): Redis {
  if (cachedConnection !== null) return cachedConnection;
  const env = loadEnv();
  const connection = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });
  cachedConnection = connection;
  return connection;
}

/** Producer-side handle to the ingest queue. */
export function getIngestQueue(): Queue<IngestJob> {
  if (cachedQueue !== null) return cachedQueue;
  const options: QueueOptions = { connection: getRedisConnection() };
  cachedQueue = new Queue<IngestJob>(INGEST_QUEUE_NAME, options);
  return cachedQueue;
}

/** Consumer-side helper for the worker app. Caller owns the Worker lifecycle. */
export function createIngestWorker(
  processor: Processor<IngestJob>,
  overrides: Partial<WorkerOptions> = {},
): Worker<IngestJob> {
  return new Worker<IngestJob>(INGEST_QUEUE_NAME, processor, {
    connection: getRedisConnection(),
    // 4 concurrent jobs is a safe Phase 1 default — we'll tune in Phase 6 once
    // the load test gives us real numbers.
    concurrency: 4,
    ...overrides,
  });
}

export async function disconnectQueue(): Promise<void> {
  if (cachedQueue !== null) {
    await cachedQueue.close();
    cachedQueue = null;
  }
  if (cachedConnection !== null) {
    cachedConnection.disconnect();
    cachedConnection = null;
  }
}

export { INGEST_QUEUE_NAME } from "@lensight/shared";
export type { IngestJob } from "@lensight/shared";
