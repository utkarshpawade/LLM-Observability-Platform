// Lensight worker — placeholder. The BullMQ consumer and ClickHouse bulk-inserter
// land in Phase 1 PR 4 (`feat(worker): clickhouse bulk inserter`).
//
// For now this exists only so `pnpm build` and `pnpm typecheck` have something to chew on.

function main(): void {
  console.warn("[worker] scaffold placeholder — no consumers registered yet. See PROGRESS.md.");
}

main();
