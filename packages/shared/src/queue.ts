// Shared queue contracts. Both the API (producer) and the worker (consumer)
// validate payloads against these zod schemas, so the wire format is
// guaranteed and re-runnable jobs survive a queue clear without surprise.

import { z } from "zod";
import { inboundSpanSchema } from "./span.js";

export const INGEST_QUEUE_NAME = "lensight.ingest" as const;
export type IngestQueueName = typeof INGEST_QUEUE_NAME;

// Job payload pushed by the API after a successful batch ingestion. project_id
// is server-side resolved from the API key (the client cannot influence it).
// We also stamp a received_at so the worker can compute ingestion lag for the
// /metrics endpoint in Phase 6.
export const ingestJobSchema = z.object({
  projectId: z.string().min(1),
  receivedAt: z.string().datetime({ offset: true }),
  spans: z.array(inboundSpanSchema).min(1),
});
export type IngestJob = z.infer<typeof ingestJobSchema>;

// Per-job BullMQ options we want consistent across producers. attempts=5 with
// exponential backoff is enough to ride out a brief ClickHouse hiccup;
// removeOnComplete keeps Redis from filling up with done jobs.
export const INGEST_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: "exponential" as const, delay: 1000 },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
} as const;
