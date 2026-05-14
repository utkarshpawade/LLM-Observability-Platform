// Lensight worker — consumes the BullMQ ingest queue and bulk-inserts spans
// into ClickHouse (brief §6 Phase 1).

import { clickhouse, queue as dbQueue } from "@lensight/db";
import { processIngestJob } from "./process-job.js";

const worker = dbQueue.createIngestWorker(async (job) => processIngestJob(job.data));

worker.on("completed", (job, result: { spans: number; events: number }) => {
  console.warn(`[worker] job ${job.id ?? "?"} ok — ${result.spans} spans, ${result.events} events`);
});

worker.on("failed", (job, err) => {
  console.error(`[worker] job ${job?.id ?? "?"} failed:`, err);
});

worker.on("error", (err) => {
  console.error("[worker] worker error:", err);
});

console.warn("[worker] listening on the ingest queue…");

// Graceful shutdown: worker.close() stops accepting new jobs and waits for
// in-flight ones to finish before resolving (brief §6 — graceful shutdown).
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.warn(`[worker] ${signal} received — draining in-flight jobs…`);
  try {
    await worker.close();
    await dbQueue.disconnectQueue();
    await clickhouse.disconnectClickHouse();
    console.warn("[worker] shutdown complete");
    process.exit(0);
  } catch (err) {
    console.error("[worker] error during shutdown:", err);
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
