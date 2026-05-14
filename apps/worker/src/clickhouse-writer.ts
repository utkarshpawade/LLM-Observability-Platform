// Bulk-insert helpers for the worker. Each call is a single ClickHouse INSERT
// of many rows (JSONEachRow). The client is configured with async_insert, so
// ClickHouse additionally batches concurrent inserts server-side — that's our
// Phase 1 batching story. App-level cross-job micro-batching is a Phase 6
// tuning concern (see PROGRESS.md).

import { clickhouse } from "@lensight/db";
import type { SpanEventRow, SpanRow } from "./transform.js";

export async function writeSpans(rows: SpanRow[]): Promise<void> {
  if (rows.length === 0) return;
  const client = clickhouse.getClickHouseClient();
  await client.insert({ table: "spans", values: rows, format: "JSONEachRow" });
}

export async function writeSpanEvents(rows: SpanEventRow[]): Promise<void> {
  if (rows.length === 0) return;
  const client = clickhouse.getClickHouseClient();
  await client.insert({ table: "span_events", values: rows, format: "JSONEachRow" });
}
