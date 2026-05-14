# PROGRESS

Running log of what shipped, what's pending, what's blocked. Append per session — newest entries at the bottom of each phase.

---

## Phase 1 — Foundations

**Goal (from brief §6):** ingestion works end-to-end. `pnpm dev` + demo script + ClickHouse query confirms spans landed. CI green. README has setup instructions.

### Plan

PR stack for Phase 1 (each independently reviewable):

1. **`chore: phase 1 scaffold`** — this PR. Monorepo skeleton only, no feature code.
   - pnpm workspaces, TS strict, ESLint flat config, Prettier
   - `apps/{web,worker,demo}` + `packages/{sdk,db,shared}` with placeholder entries
   - `docker-compose.yml` for Postgres + ClickHouse + Redis (local dev)
   - `.env.example`, `.gitignore`, `.gitattributes` (LF), `.nvmrc`
   - GitHub Actions CI workflow (lint + typecheck + test + build)
   - `README.md` skeleton with setup instructions
   - `PROGRESS.md` (this file), `DECISIONS.md`
   - **DoD:** `pnpm install && pnpm typecheck && pnpm lint && pnpm build` all green. `docker compose up` brings up the three services. No business logic yet.

2. **`feat(db): postgres + clickhouse schemas`**
   - Drizzle schema: `users`, `projects`, `api_keys` (hashed: bcrypt or argon2, key prefix stored plaintext for lookup), `prompts`, `prompt_versions`
   - Drizzle migration generation script + first migration
   - ClickHouse DDL: `spans` (ReplacingMergeTree on span_id, ORDER BY (project_id, toStartOfHour(start_time), trace_id, span_id), PARTITION BY toDate(start_time)) + `span_events`
   - ClickHouse client wrapper in `packages/db`
   - `pnpm db:seed` script: creates user, project, API key; prints key once; writes to `apps/demo/.env.local`
   - Unit test: cost-calculation helper (Phase 1 includes basic pricing table for OpenAI + Anthropic)
   - **DoD:** `pnpm db:migrate` and `pnpm db:seed` succeed against the docker-compose stack.

3. **`feat(api): ingestion endpoint`**
   - `apps/web` Next.js App Router shell (no Clerk yet — that's Phase 2)
   - `POST /api/v1/traces` route: zod-validate batched spans, auth via `Authorization: Bearer <key>` header (constant-time compare against hashed key), enqueue to BullMQ with `{ projectId, spans }` payload
   - Idempotency: dedupe is the worker's job via ReplacingMergeTree, but the endpoint is also safe to retry (returns 202 on enqueue)
   - Integration test: post a batch, assert it enqueues
   - **DoD:** `curl -X POST /api/v1/traces` with valid key returns 202; invalid key returns 401.

4. **`feat(worker): clickhouse bulk inserter`**
   - `apps/worker` BullMQ consumer
   - Bulk-inserts spans into ClickHouse using `@clickhouse/client` JSONEachRow with insert batching (collect up to N spans or T ms, whichever first)
   - Graceful shutdown (drain queue → finish in-flight inserts → exit)
   - Integration test: enqueue a job, assert spans land in ClickHouse
   - **DoD:** spans posted to the API show up in ClickHouse within a few seconds.

5. **`feat(sdk): @lensight/sdk client`**
   - `packages/sdk`: `Lensight` class with `init({ apiKey, baseUrl, flushIntervalMs, batchSize })`
   - `client.trace(name, fn)` and `client.span(name, type, fn)` using AsyncLocalStorage for parent/child linking
   - `client.openai(openai)` and `client.anthropic(anthropic)` proxy wrappers that capture input messages, output message, token usage, model, latency
   - Background flusher: batches in memory, flushes on interval or batch size, retries with exponential backoff (3 attempts), `await client.shutdown()` flushes remaining
   - Unit tests: batching threshold, retry behavior, AsyncLocalStorage propagation across `await`, shutdown drains
   - **DoD:** unit tests pass. SDK is consumed via workspace protocol — no publish yet.

6. **`feat(demo): phase 1 smoke test`**
   - `apps/demo` script: emit a trace with 3 nested spans (1 root agent + 2 child llm/tool spans), call `client.shutdown()`, exit
   - Uses the API key from `.env.local` produced by `db:seed`
   - Manual verification step in README: `pnpm --filter demo run smoke && pnpm clickhouse:peek` (a one-liner that selects last 10 spans)
   - **DoD:** the spans appear in ClickHouse. README updated with "Phase 1 smoke test" section + screenshot or terminal capture.

### Risks / open questions for Phase 1

- **ClickHouse Windows quirks.** The host is Windows; Docker Desktop should handle this fine but watch for path/volume issues. Mitigation: keep volumes named, avoid bind mounts where possible.
- **Drizzle migration story for ClickHouse.** Drizzle doesn't speak ClickHouse — we'll keep ClickHouse DDL as plain SQL migration files in `packages/db/clickhouse/migrations/*.sql` applied by a small runner. Documented in DECISIONS once implemented.
- **Cost free-tier risk.** Phase 1 is entirely local Docker — no cloud spend. Flag will come in Phase 6.
- **No git remote yet.** CI workflow is committed but won't execute until pushed. User will provide the GitHub remote when ready.

### Session log

- **2026-05-14:** Brief read end-to-end. Clarifying Qs answered (docker-compose local, seed script for API key, `git init` no remote, denormalize trace fields). Plan drafted above. Beginning PR 1 (scaffold).
- **2026-05-14:** PR 1 (`chore: phase 1 scaffold`) merged at `d35093b`. Sanity checks all green (typecheck, lint, format, test, build). User switched the working mode to "do everything yourself; don't ask every time" — saved to memory; will pause only at end-of-phase gates from here on.
- **2026-05-14:** PR 2 (`feat(db): postgres + clickhouse schemas`) — landed. Adds:
  - `@lensight/shared`: zod schemas for `Span`, `IngestBatch`, LLM-span attributes; pricing table for OpenAI + Anthropic with prefix/alias resolution; `calculateCost()`. **10/10 unit tests pass.**
  - `@lensight/db`: Drizzle schemas for `users`, `projects`, `api_keys`, `prompts`, `prompt_versions`; ULID primary keys (ulidx); `api-keys.ts` helpers (SHA-256 hashing, decision recorded); ClickHouse client wrapper; raw-SQL migration runner.
  - ClickHouse DDL: `spans` (ReplacingMergeTree on span_id + inserted_at, partitioned by day, ordered by `(project_id, toStartOfHour(start_time), trace_id, span_id)`), `span_events`, `_schema_migrations`.
  - Root scripts: `db:generate`, `db:migrate`, `db:seed`, `clickhouse:peek` — all routed through `dotenv-cli` so they pick up `.env` automatically.
  - **End-to-end verified:** `docker compose up` → `pnpm db:migrate` → `pnpm db:seed` creates user/project/API key and writes `apps/demo/.env.local`. 5 Postgres tables + 3 ClickHouse tables observed.
  - Hiccup logged for posterity: ClickHouse Alpine image's default `wget`-based healthcheck fails on Docker Desktop / WSL2 (the server binds external interfaces but not the container's `localhost` when IPv6 is disabled). Switched the healthcheck to `clickhouse-client --query=SELECT 1`. From the host, the HTTP interface works fine.
  - New decision in DECISIONS.md: SHA-256 for API key hashing (not bcrypt/argon2) — keys are high-entropy random tokens, slow hashes only hurt latency without buying security.
- **2026-05-14:** PR 3 (`feat(api): ingestion endpoint`) — landed. Adds:
  - `apps/web` `POST /api/v1/traces`: bearer-token auth → zod-validate batch → enqueue `{ projectId, receivedAt, spans }` to BullMQ → 202. `projectId` is resolved server-side from the API key, never trusted from the client.
  - `lib/auth.ts`: `authenticateApiKey()` — SHA-256 the token, look up on the unique hash index, reject revoked keys, fire-and-forget `last_used_at` bump.
  - `@lensight/shared` `queue.ts`: `INGEST_QUEUE_NAME`, `ingestJobSchema`, `INGEST_JOB_OPTIONS` — the producer/consumer contract.
  - `@lensight/db` `src/queue`: BullMQ + ioredis helpers (`getIngestQueue`, `createIngestWorker`, `getRedisConnection`).
  - **18 tests pass** (8 new route tests + 10 pricing).
  - **End-to-end verified** against the running stack: 401 (no auth), 401 (bad token), 400 (malformed), 202 (valid span); job confirmed in `bull:lensight.ingest:wait`.
  - Decision shift: workspace packages (`@lensight/shared`, `@lensight/db`) now export TS source directly (`main`/`exports` → `./src/*.ts`) so consumers always see latest source without a rebuild. `next.config.mjs` gains a webpack `extensionAlias` so Next resolves the `.js`-suffixed imports inside those TS sources. Will record in DECISIONS.md.
  - Windows hiccups logged: `${PORT:-3000}` bash-expansion in the `start` script doesn't work cross-platform (hardcoded `3000`); Next reads `.env` from the *app* dir, not repo root (added `apps/web/.env.local`, gitignored); `localhost` → IPv6 on Windows while Docker forwards IPv4, so `.env.local` uses `127.0.0.1`.

---

## Phase 2 — Trace Viewer

_Not started. Awaiting Phase 1 sign-off per brief §8._

---

## Phase 3 — Analytics

_Not started._

---

## Phase 4 — Prompts as First-Class Objects

_Not started._

---

## Phase 5 — Eval Harness

_Not started._

---

## Phase 6 — Production Polish

_Not started._

---

## Phase 7 — Dogfooding

_Not started._

---

## Phase 8 — Stretch & Polish

_Not started._
