import { createClient, type ClickHouseClient } from "@clickhouse/client";
import { loadEnv } from "../env.js";

let cached: ClickHouseClient | null = null;

export function getClickHouseClient(): ClickHouseClient {
  if (cached !== null) return cached;
  const env = loadEnv();
  cached = createClient({
    url: env.CLICKHOUSE_URL,
    database: env.CLICKHOUSE_DATABASE,
    username: env.CLICKHOUSE_USERNAME,
    password: env.CLICKHOUSE_PASSWORD,
    // Async inserts let the server batch incoming rows when the worker fires
    // rapid bulk inserts under load; safe for our use case because we own the
    // dedup story (ReplacingMergeTree on span_id + inserted_at).
    clickhouse_settings: {
      async_insert: 1,
      wait_for_async_insert: 1,
    },
    // Generous timeouts — the worker should never give up mid-batch on a
    // healthy ClickHouse, and ingestion latency dominates the budget anyway.
    request_timeout: 30_000,
  });
  return cached;
}

export async function disconnectClickHouse(): Promise<void> {
  if (cached === null) return;
  await cached.close();
  cached = null;
}
