// Apply Drizzle migrations to Postgres. Run from repo root via:
//   pnpm db:migrate:postgres
// or
//   pnpm db:migrate
//
// Requires .env at the repo root with DATABASE_URL. We invoke this script with
// Node's --env-file=.env flag from the root package.json.

import { migrate } from "drizzle-orm/postgres-js/migrator";
import { disconnect, getClient } from "../src/postgres/client.js";

async function main(): Promise<void> {
  const { db } = getClient();
  console.log("[migrate:postgres] applying drizzle migrations…");
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("[migrate:postgres] ✓ up to date");
  await disconnect();
}

main().catch((err: unknown) => {
  console.error("[migrate:postgres] failed:", err);
  process.exit(1);
});
