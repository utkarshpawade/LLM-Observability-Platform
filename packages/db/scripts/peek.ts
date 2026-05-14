// Quick visibility helper — prints the last 10 spans in ClickHouse so you can
// verify the smoke test landed data. Used by `pnpm clickhouse:peek`.

import { disconnectClickHouse, getClickHouseClient } from "../src/clickhouse/client.js";

interface Row {
  project_id: string;
  trace_id: string;
  span_id: string;
  name: string;
  type: string;
  status: string;
  duration_ms: number | string;
  start_time: string;
  llm_model: string | null;
  cost_usd: number | null;
}

async function main(): Promise<void> {
  const client = getClickHouseClient();
  const result = await client.query({
    // FINAL collapses ReplacingMergeTree duplicates so the peek shows logical
    // rows, not whatever happens to be physically stored pre-merge.
    query: `
      SELECT project_id, trace_id, span_id, name, type, status,
             duration_ms, start_time, llm_model, cost_usd
      FROM spans FINAL
      ORDER BY start_time DESC, span_id
      LIMIT 10
    `,
    format: "JSONEachRow",
  });
  const rows = (await result.json()) as Row[];
  if (rows.length === 0) {
    console.log("(no spans yet — run the demo smoke test first)");
  } else {
    console.table(rows);
  }
  await disconnectClickHouse();
}

main().catch((err: unknown) => {
  console.error("[peek] failed:", err);
  process.exit(1);
});
