// POST /api/v1/traces — the ingestion endpoint.
//
// Contract (brief §6 Phase 1):
//   - Auth via Authorization: Bearer <api key>
//   - Body: { spans: InboundSpan[] } (1..INGEST_BATCH_MAX)
//   - 401 missing/invalid key
//   - 400 malformed body
//   - 413 batch too large (handled by zod max)
//   - 202 accepted; the worker writes to ClickHouse asynchronously
//
// Idempotency: the worker uses ReplacingMergeTree on span_id+inserted_at, so
// duplicate posts are deduplicated on merge. The endpoint itself is safe to
// retry — it just enqueues another job.

import { type NextRequest, NextResponse } from "next/server";
import { ingestBatchSchema, ingestJobSchema, INGEST_JOB_OPTIONS } from "@lensight/shared";
import { queue as dbQueue } from "@lensight/db";
import { authenticateApiKey } from "@/lib/auth";

// Force Node runtime — Postgres + BullMQ need Node APIs (net, crypto, etc.).
export const runtime = "nodejs";
// We never want this cached.
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await authenticateApiKey(req.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json({ error: auth.reason }, { status: auth.status });
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = ingestBatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "invalid_payload",
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 },
    );
  }

  const job = ingestJobSchema.parse({
    projectId: auth.projectId,
    receivedAt: new Date().toISOString(),
    spans: parsed.data.spans,
  });

  const q = dbQueue.getIngestQueue();
  await q.add("ingest", job, INGEST_JOB_OPTIONS);

  return NextResponse.json(
    { received: job.spans.length, project_id: job.projectId },
    { status: 202 },
  );
}

// Convenience: a GET on this path returns shape info so curl/swagger users get
// something useful instead of a generic 405.
export function GET(): NextResponse {
  return NextResponse.json(
    {
      method: "POST",
      auth: "Authorization: Bearer <api key>",
      body: '{"spans": InboundSpan[]}',
      max_batch: 500,
    },
    { status: 405, headers: { Allow: "POST" } },
  );
}
