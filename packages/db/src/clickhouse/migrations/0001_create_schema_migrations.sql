-- Tracks which ClickHouse migrations have been applied. The runner reads from
-- this table to decide what to skip. Manual rollbacks require deleting the
-- row + the affected objects by hand — that's an intentional friction point.

CREATE TABLE IF NOT EXISTS _schema_migrations (
  name String,
  applied_at DateTime64(3, 'UTC') DEFAULT now64(3)
) ENGINE = MergeTree()
ORDER BY name;
