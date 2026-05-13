import { defineConfig } from "drizzle-kit";

// Reads DATABASE_URL from the environment. Run from the repo root with the
// `.env` loaded (`pnpm db:generate` / `pnpm db:migrate:postgres`).
const url = process.env.DATABASE_URL;
if (url === undefined || url === "") {
  throw new Error(
    "[drizzle.config] DATABASE_URL not set. Did you copy .env.example to .env and load it (--env-file=.env)?",
  );
}

export default defineConfig({
  schema: "./src/postgres/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url },
  casing: "snake_case",
  strict: true,
  verbose: true,
});
