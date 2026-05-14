// Integration test: ingestion -> ClickHouse (brief §7).
//
// Runs only under `--mode integration` (see vitest.config.ts). Requires the
// docker-compose stack up and CLICKHOUSE_* env vars set — run via:
//   pnpm test:integration         (from repo root, loads .env via dotenv-cli)
//
// It exercises processIngestJob() directly: builds an IngestJob, processes it,
// then queries ClickHouse to assert the rows landed with the expected shape.

import { afterAll, describe, expect, it } from "vitest";
import { clickhouse } from "@lensight/db";
import type { IngestJob } from "@lensight/shared";
import { processIngestJob } from "./process-job.js";

// Unique per run so repeated runs don't read each other's rows.
const runId = `it-${Date.now()}`;
const traceId = `01JITRACE${runId
  .replace(/[^0-9A-Za-z]/g, "")
  .slice(-17)
  .toUpperCase()
  .padStart(17, "0")}`;
const rootSpanId = `01JISPANROOT${runId
  .replace(/[^0-9A-Za-z]/g, "")
  .slice(-14)
  .toUpperCase()
  .padStart(14, "0")}`;
const llmSpanId = `01JISPANLLM0${runId
  .replace(/[^0-9A-Za-z]/g, "")
  .slice(-14)
  .toUpperCase()
  .padStart(14, "0")}`;

const now = Date.now();
const iso = (offsetMs: number): string => new Date(now + offsetMs).toISOString();

const job: IngestJob = {
  projectId: `proj_${runId}`,
  receivedAt: iso(0),
  spans: [
    {
      trace_id: traceId,
      span_id: rootSpanId,
      name: "agent.run",
      type: "agent",
      start_time: iso(0),
      end_time: iso(500),
      status: "ok",
      attributes: { goal: "integration test" },
      events: [{ time: iso(10), name: "planning-started" }],
      user_id: "it-user",
      tags: ["integration"],
    },
    {
      trace_id: traceId,
      span_id: llmSpanId,
      parent_span_id: rootSpanId,
      name: "chat.complete",
      type: "llm",
      start_time: iso(50),
      end_time: iso(400),
      status: "ok",
      attributes: {
        model: "gpt-4o",
        provider: "openai",
        input_messages: [{ role: "user", content: "hi" }],
        output_message: { role: "assistant", content: "hello" },
        prompt_tokens: 1000,
        completion_tokens: 500,
      },
      events: [],
    },
  ],
};

afterAll(async () => {
  await clickhouse.disconnectClickHouse();
});

describe("ingestion -> ClickHouse", () => {
  it("processes a job and the spans land in ClickHouse with the right shape", async () => {
    const result = await processIngestJob(job);
    expect(result).toEqual({ spans: 2, events: 1 });

    const client = clickhouse.getClickHouseClient();

    // ReplacingMergeTree dedups on merge, not on read — FINAL forces it so a
    // re-run of this test doesn't see two copies.
    const spansResult = await client.query({
      query: `
        SELECT span_id, type, name, project_id, user_id, tags,
               llm_model, prompt_tokens, completion_tokens, cost_usd, duration_ms
        FROM spans FINAL
        WHERE trace_id = {traceId:String}
        ORDER BY start_time
      `,
      query_params: { traceId },
      format: "JSONEachRow",
    });
    const spans = (await spansResult.json()) as Array<Record<string, unknown>>;
    expect(spans).toHaveLength(2);

    const root = spans[0];
    expect(root?.type).toBe("agent");
    expect(root?.name).toBe("agent.run");
    expect(root?.user_id).toBe("it-user");
    expect(root?.tags).toEqual(["integration"]);
    // duration_ms is MATERIALIZED — ClickHouse computed it from start/end.
    expect(Number(root?.duration_ms)).toBe(500);

    const llm = spans[1];
    expect(llm?.type).toBe("llm");
    expect(llm?.llm_model).toBe("gpt-4o");
    expect(Number(llm?.prompt_tokens)).toBe(1000);
    expect(Number(llm?.completion_tokens)).toBe(500);
    // gpt-4o: 1000*2.5/1e6 + 500*10/1e6 = 0.0075
    expect(Number(llm?.cost_usd)).toBeCloseTo(0.0075, 6);

    const eventsResult = await client.query({
      query: `
        SELECT span_id, event_index, name
        FROM span_events FINAL
        WHERE trace_id = {traceId:String}
      `,
      query_params: { traceId },
      format: "JSONEachRow",
    });
    const events = (await eventsResult.json()) as Array<Record<string, unknown>>;
    expect(events).toHaveLength(1);
    expect(events[0]?.name).toBe("planning-started");
    expect(events[0]?.span_id).toBe(rootSpanId);
  });

  it("re-processing the same job is idempotent (ReplacingMergeTree on span_id)", async () => {
    await processIngestJob(job);
    const client = clickhouse.getClickHouseClient();
    const result = await client.query({
      query: `SELECT count() AS c FROM spans FINAL WHERE trace_id = {traceId:String}`,
      query_params: { traceId },
      format: "JSONEachRow",
    });
    const rows = (await result.json()) as Array<{ c: string }>;
    // FINAL collapses the duplicate inserts back to 2 logical rows.
    expect(Number(rows[0]?.c)).toBe(2);
  });
});
