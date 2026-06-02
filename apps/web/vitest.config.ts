import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Two lanes, same as apps/worker:
//   - default (`pnpm test`): unit tests, no infra — runs in CI.
//   - `--mode integration` (`pnpm test:integration`): hits the live
//     docker-compose Postgres. Run locally / in a Phase 6 CI job.
export default defineConfig(({ mode }) => {
  const integration = mode === "integration";
  return {
    resolve: {
      alias: { "@": resolve(__dirname, "./src") },
    },
    test: {
      environment: "node",
      include: integration ? ["src/**/*.integration.test.ts"] : ["src/**/*.test.ts"],
      exclude: integration ? [] : ["src/**/*.integration.test.ts", "**/node_modules/**"],
      passWithNoTests: true,
      fileParallelism: !integration,
      testTimeout: integration ? 30_000 : 5_000,
    },
  };
});
