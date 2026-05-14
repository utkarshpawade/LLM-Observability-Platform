import { defineConfig } from "vitest/config";

// Two test lanes:
//   - default (`pnpm test`): pure unit tests, no infra needed — runs in CI.
//   - `--mode integration` (`pnpm test:integration`): hits the live
//     docker-compose stack (ClickHouse + Redis). Run locally / in a Phase 6
//     CI job with service containers.
export default defineConfig(({ mode }) => {
  const integration = mode === "integration";
  return {
    test: {
      environment: "node",
      include: integration ? ["src/**/*.integration.test.ts"] : ["src/**/*.test.ts"],
      exclude: integration ? [] : ["src/**/*.integration.test.ts", "**/node_modules/**"],
      passWithNoTests: true,
      // Integration tests touch a shared DB — don't run files in parallel.
      fileParallelism: !integration,
      testTimeout: integration ? 30_000 : 5_000,
    },
  };
});
