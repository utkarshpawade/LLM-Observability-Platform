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
  - Windows hiccups logged: `${PORT:-3000}` bash-expansion in the `start` script doesn't work cross-platform (hardcoded `3000`); Next reads `.env` from the _app_ dir, not repo root (added `apps/web/.env.local`, gitignored); `localhost` → IPv6 on Windows while Docker forwards IPv4, so `.env.local` uses `127.0.0.1`.
- **2026-05-14:** PR 4 (`feat(worker): clickhouse bulk inserter`) — landed. Adds:
  - `apps/worker`: BullMQ consumer (`createIngestWorker`) → `processIngestJob` → bulk-insert `spans` + `span_events` into ClickHouse. Graceful shutdown on SIGINT/SIGTERM (drains in-flight jobs).
  - `transform.ts`: `InboundSpan` → ClickHouse row mapping. Extracts hot-path LLM columns (model/provider/tokens/cost) from the attributes bag for `llm` spans; computes `cost_usd` via the pricing table when the SDK didn't supply it; degrades gracefully on malformed LLM attributes (null hot-path columns, raw JSON still stored). ISO → ClickHouse DateTime64 normalization.
  - `process-job.ts`: the processor, extracted so the integration test can call it directly.
  - **14 worker tests** — 12 unit (transform), 2 integration (`*.integration.test.ts`, run via `pnpm test:integration` against the live stack; verifies the `duration_ms` MATERIALIZED column, computed cost, and ReplacingMergeTree idempotency with `FINAL`).
  - Test lanes: default `pnpm test` is unit-only (no infra, CI-safe); `pnpm test:integration` (dotenv-cli + `vitest --mode integration`) hits docker-compose. A Phase 6 CI job will run integration with service containers.
  - **Full chain verified end-to-end:** the job enqueued by the PR 3 curl test was drained by the worker — `[worker] job 1 ok — 1 spans, 0 events`, Redis wait queue → 0, span `manual.test` visible in ClickHouse with `duration_ms: 53`.
  - Scope note: per-job bulk insert for Phase 1 (each job is already an SDK-batched set of spans; `@clickhouse/client` is configured with `async_insert` so ClickHouse batches server-side too). App-level cross-job micro-batching deferred to Phase 6 tuning — the brief puts batch-size tuning in Phase 6, not Phase 1.
  - `apps/worker` + `apps/demo` drop their `build` script: they run via `tsx` (which handles the source-pointing workspace deps), so there's no separate build artifact. `typecheck` still covers them; `pnpm build` builds the one real artifact (`apps/web`).
- **2026-05-14:** PR 6 (`feat(demo): phase 1 smoke test`) — landed. Adds:
  - `apps/demo`: a smoke test that emits one trace with 3 spans through `@lensight/sdk` — `research.request` (agent, root) → `retriever.search` (retrieval, + an event) + `synthesize.answer` (llm, gpt-4o, 42/88 tokens) — then `client.shutdown()` flushes and exits.
  - **Full Phase 1 chain verified end-to-end:** `pnpm --filter @lensight/demo run smoke` → SDK flush → `POST /api/v1/traces` → BullMQ → worker (`job 2 ok — 3 spans, 1 events`) → ClickHouse. `clickhouse:peek` shows all 3 spans: `parent_span_id` linking the tree, `duration_ms` materialized by ClickHouse, `cost_usd: 0.000985` computed at ingestion, `user_id`/`tags` denormalized onto every span, the `index-hit` event in `span_events`.
  - Env-loading fixes: `tsx` doesn't forward `--env-file*` flags → switched worker + demo to `node --env-file-if-exists=… --import tsx`. The demo loads only `apps/demo/.env.local` (the repo `.env` has an empty `LENSIGHT_API_KEY=` that would clobber the seeded one — later `--env-file` wins). Root `dev` wraps `dotenv -e .env` so the worker gets infra env under `pnpm dev`.
  - `clickhouse:peek` now queries with `FINAL` so it shows logical rows, not pre-merge duplicates.
  - README: real "Phase 1 smoke test" walkthrough, updated scripts table, Corepack-fallback note.

### Phase 1 — DONE

All six PRs landed (`d35093b` → `6c3d07b` → `a875962` → `d408fa3` → `c407d35` → PR 6). Definition of done met: ingestion works end-to-end, the demo script lands spans in ClickHouse, **59 unit tests** + **2 integration tests** pass, `typecheck`/`lint`/`format:check`/`build` all green. README has setup instructions + architecture diagram. **Awaiting sign-off before Phase 2** (brief §8).

Not done / deliberately deferred (none block the Phase 1 DoD):

- CI hasn't actually run — no git remote yet. The workflow is committed and ready; it'll fire on first push.
- App-level cross-job insert micro-batching — Phase 6 tuning per the brief.
- Streaming-response instrumentation in the SDK wrappers — non-streaming path only for now.
- `@lensight/sdk` still exports TS source like the other workspace packages; the npm-publish build flip is a Phase 8 task.

---

## Phase 2 — Trace Viewer

**Goal (brief §6):** the visual heart — auth, project/API-key management, a trace list with filters + cursor pagination, and a trace detail viewer good enough to screenshot for the README.

### Plan

PR stack:

1. **`feat(web): tRPC + auth seam`** — foundation.
   - tRPC server + client (`@trpc/server`, `@trpc/client`, `@trpc/react-query`, React Query), base router + context (current user + db handles).
   - Auth seam: `getCurrentUser()` — uses Clerk when `CLERK_SECRET_KEY` is set, else a dev-mode fallback resolving to the seeded user. Clerk middleware + `<ClerkProvider>` activate only when configured. This unblocks the whole phase without Clerk credentials; dropping in `CLERK_*` env vars switches it to real auth. Decision recorded in DECISIONS.md.
   - Clerk user → Postgres `users` sync on first request.
   - Tailwind for styling (the brief leaves CSS open; Tailwind is the standard Next.js choice and the phase needs screenshot-quality UI — flagged in DECISIONS.md).
   - App shell: nav, layout.
2. **`feat(projects): project + API key management`** — project list, create-project flow, API key generation (shown once, stored hashed), key list with revoke.
3. **`feat(traces): trace list`** — trace list page, filters (time range, status, user_id, tags, name search), cursor pagination (timestamp + trace_id). ClickHouse query layer in `@lensight/db`.
4. **`feat(traces): trace detail viewer`** — span tree (collapsible, indented, color-coded by type, latency bars) + span detail panel (pretty JSON + copy, chat-transcript render for llm spans, events timeline, error highlighting) + trace totals (latency / cost / tokens).
5. **`feat(traces): full-text search`** — search across span input/output via ClickHouse string ops.

### Risks / notes

- **Clerk needs credentials.** Built behind the auth seam so the phase isn't blocked; the dev fallback uses the seeded user. The user provides `CLERK_PUBLISHABLE_KEY` + `CLERK_SECRET_KEY` whenever they want real auth — no code change needed.
- **UI verification.** The agent can start the dev server, hit pages, check rendered HTML and the build, but cannot visually confirm pixel-level styling — that'll be called out in the phase summary.

### Session log

- **2026-05-14:** Phase 1 signed off. Phase 2 plan drafted. Beginning PR 1 (tRPC + auth seam).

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
