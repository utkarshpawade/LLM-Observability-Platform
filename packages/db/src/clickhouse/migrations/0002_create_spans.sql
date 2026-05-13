-- Spans — one row per span. Hot-path fields (model, tokens, cost) are pulled
-- out of attributes JSON for fast filtering and aggregation; the rest stays as
-- JSON-encoded String columns.
--
-- ENGINE choice (brief §7 idempotency requirement):
--   ReplacingMergeTree(inserted_at) — when the SDK retries and we receive the
--   same span_id twice, the later insert wins. Dedup is eventually consistent
--   (happens during merges); queries that need exact dedup use `FINAL` or
--   GROUP BY span_id.
--
-- ORDER BY choice (brief §6 Phase 1):
--   (project_id, toStartOfHour(start_time), trace_id, span_id) — every common
--   query scopes by project + time range, then narrows to a trace or a list
--   of traces. The order key lets ClickHouse skip enormous ranges of data.
--
-- PARTITION BY toDate(start_time) — one partition per UTC day. Drop old data
-- by partition during retention enforcement (Phase 6).
--
-- Trace-level fields (user_id, session_id, tags, metadata) are denormalized
-- onto every span row. See DECISIONS.md (2026-05-14).

CREATE TABLE IF NOT EXISTS spans (
  trace_id        String,
  span_id         String,
  parent_span_id  Nullable(String),
  project_id      String,
  name            String,
  type            LowCardinality(String),
  start_time      DateTime64(3, 'UTC'),
  end_time        DateTime64(3, 'UTC'),
  duration_ms     Int64 MATERIALIZED dateDiff('millisecond', start_time, end_time),
  status          LowCardinality(String),
  error_message   Nullable(String),
  error_stack     Nullable(String),

  -- LLM hot-path columns (pulled out of attributes for indexable filtering).
  llm_model         Nullable(String),
  llm_provider      LowCardinality(Nullable(String)),
  prompt_tokens     Nullable(UInt32),
  completion_tokens Nullable(UInt32),
  cost_usd          Nullable(Float64),
  prompt_id         Nullable(String),
  prompt_version    Nullable(UInt32),

  -- Trace-level (denormalized).
  user_id     Nullable(String),
  session_id  Nullable(String),
  tags        Array(String) DEFAULT [],
  metadata    String DEFAULT '', -- JSON-encoded Record<string, unknown>

  -- Catch-all for non-hot-path attributes — type-specific bag of data.
  attributes  String DEFAULT '',

  inserted_at DateTime64(3, 'UTC') DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(inserted_at)
PARTITION BY toDate(start_time)
ORDER BY (project_id, toStartOfHour(start_time), trace_id, span_id)
SETTINGS index_granularity = 8192;
