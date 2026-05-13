-- Span events — the timeline of named events recorded within a span (e.g. an
-- LLM streaming first-token, a retry, a tool selection). One row per event.
--
-- Same engine and partitioning choices as spans, with `event_index` in the
-- order key so events from the same span sort by occurrence.

CREATE TABLE IF NOT EXISTS span_events (
  trace_id     String,
  span_id      String,
  project_id   String,
  event_index  UInt16,
  time         DateTime64(3, 'UTC'),
  name         String,
  attributes   String DEFAULT '', -- JSON-encoded Record<string, unknown>
  inserted_at  DateTime64(3, 'UTC') DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(inserted_at)
PARTITION BY toDate(time)
ORDER BY (project_id, toStartOfHour(time), trace_id, span_id, event_index)
SETTINGS index_granularity = 8192;
