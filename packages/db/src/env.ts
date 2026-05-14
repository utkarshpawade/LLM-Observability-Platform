// Centralized env access. Read once at module load so cli scripts and library
// code both go through the same parser. Throws loudly with a missing-vars list
// rather than letting a downstream client fail with a cryptic ECONNREFUSED.

import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url(),
  CLICKHOUSE_URL: z.string().url().default("http://localhost:8123"),
  CLICKHOUSE_DATABASE: z.string().min(1).default("lensight"),
  CLICKHOUSE_USERNAME: z.string().min(1).default("lensight"),
  CLICKHOUSE_PASSWORD: z.string().default(""),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
});

export type DbEnv = z.infer<typeof schema>;

let cached: DbEnv | null = null;

export function loadEnv(): DbEnv {
  if (cached !== null) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(
      `[@lensight/db] missing or invalid environment variables:\n${issues}\n\nCheck .env at the repo root (copy from .env.example).`,
    );
  }
  cached = parsed.data;
  return cached;
}
