// ClickHouse migration runner. Applies any `.sql` file in `migrations/`
// alphabetically; tracks applied filenames in `_schema_migrations`.
//
// Per DECISIONS.md (2026-05-14), Drizzle doesn't speak ClickHouse, so this is
// our hand-rolled minimum. Keep it small — features get added when we need
// them, not preemptively.

import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getClickHouseClient } from "./client.js";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "migrations");

interface MigrationFile {
  name: string;
  sql: string;
}

async function loadMigrations(): Promise<MigrationFile[]> {
  const files = await readdir(MIGRATIONS_DIR);
  const sqlFiles = files.filter((f) => f.endsWith(".sql")).sort();
  return Promise.all(
    sqlFiles.map(async (name) => ({
      name,
      sql: await readFile(join(MIGRATIONS_DIR, name), "utf8"),
    })),
  );
}

async function getAppliedNames(): Promise<Set<string>> {
  const client = getClickHouseClient();
  // Bootstrap: if the tracking table doesn't exist yet, nothing's been applied.
  const exists = await client.query({
    query: "EXISTS TABLE _schema_migrations",
    format: "JSONEachRow",
  });
  const rows = (await exists.json()) as Array<{ result: number }>;
  if (rows[0]?.result !== 1) return new Set();

  const result = await client.query({
    query: "SELECT name FROM _schema_migrations",
    format: "JSONEachRow",
  });
  const applied = (await result.json()) as Array<{ name: string }>;
  return new Set(applied.map((r) => r.name));
}

export interface MigrateResult {
  applied: string[];
  skipped: string[];
}

export async function migrate(): Promise<MigrateResult> {
  const client = getClickHouseClient();
  const migrations = await loadMigrations();
  const applied = await getAppliedNames();

  const result: MigrateResult = { applied: [], skipped: [] };
  for (const m of migrations) {
    if (applied.has(m.name)) {
      result.skipped.push(m.name);
      continue;
    }
    // Each migration file may contain a single DDL statement. Run it then
    // record. We intentionally don't wrap in a transaction — ClickHouse DDL
    // doesn't participate in transactions, and our DDLs are all idempotent
    // (CREATE TABLE IF NOT EXISTS) so a partial failure can be re-run.
    await client.command({ query: m.sql });
    await client.insert({
      table: "_schema_migrations",
      values: [{ name: m.name }],
      format: "JSONEachRow",
    });
    result.applied.push(m.name);
  }
  return result;
}
