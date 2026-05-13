// Apply ClickHouse migrations. See packages/db/src/clickhouse/runner.ts for
// the strategy. Run from repo root via:
//   pnpm db:migrate:clickhouse
// or
//   pnpm db:migrate

import { disconnectClickHouse, migrate } from "../src/clickhouse/index.js";

async function main(): Promise<void> {
  console.log("[migrate:clickhouse] applying SQL migrations…");
  const result = await migrate();
  for (const name of result.applied) console.log(`  + ${name}`);
  for (const name of result.skipped) console.log(`  · ${name} (already applied)`);
  console.log(
    `[migrate:clickhouse] ✓ ${result.applied.length} applied, ${result.skipped.length} skipped`,
  );
  await disconnectClickHouse();
}

main().catch((err: unknown) => {
  console.error("[migrate:clickhouse] failed:", err);
  process.exit(1);
});
