import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import { loadEnv } from "../env.js";
import * as schema from "./schema.js";

export type Db = PostgresJsDatabase<typeof schema>;

let cached: { db: Db; sql: Sql } | null = null;

export function getDb(): Db {
  return getClient().db;
}

export function getClient(): { db: Db; sql: Sql } {
  if (cached !== null) return cached;
  const env = loadEnv();
  // max=10 is plenty for the scale we expect in Phase 1; we'll revisit when the
  // worker concurrency goes up.
  const sql = postgres(env.DATABASE_URL, { max: 10, prepare: false });
  const db = drizzle(sql, { schema });
  cached = { db, sql };
  return cached;
}

export async function disconnect(): Promise<void> {
  if (cached === null) return;
  await cached.sql.end({ timeout: 5 });
  cached = null;
}
