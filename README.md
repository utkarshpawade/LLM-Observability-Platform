# Lensight

LLM observability platform — TypeScript SDK + Next.js dashboard + ClickHouse trace store, with prompt versioning and an eval harness. See [`claude-code-project-brief.md`](claude-code-project-brief.md) for the source-of-truth brief.

> **Status:** Phase 1 (Foundations) complete — ingestion works end-to-end (SDK → ingestion API → BullMQ → worker → ClickHouse). Track progress in [`PROGRESS.md`](PROGRESS.md); non-obvious technical choices live in [`DECISIONS.md`](DECISIONS.md).

---

## Architecture

```mermaid
flowchart LR
    subgraph App["User's LLM app"]
        SDK["@lensight/sdk<br/>(AsyncLocalStorage<br/>+ batching flusher)"]
    end

    subgraph Lensight["Lensight platform"]
        API["apps/web<br/>POST /api/v1/traces<br/>(Next.js, zod, API key auth)"]
        Q["Redis<br/>(BullMQ queue)"]
        W["apps/worker<br/>(bulk inserter)"]
        CH[("ClickHouse<br/>spans, span_events")]
        PG[("Postgres<br/>users, projects, prompts,<br/>datasets, eval runs")]
        DASH["apps/web<br/>dashboard + trace viewer<br/>(Phase 2+)"]
    end

    SDK -- "HTTPS, batched JSON" --> API
    API -- "enqueue {projectId, spans}" --> Q
    Q --> W
    W -- "JSONEachRow bulk insert" --> CH
    API <--> PG
    DASH <--> PG
    DASH -- "aggregations" --> CH
```

---

## Monorepo layout

```
apps/
  web/      Next.js dashboard + ingestion API (App Router)
  worker/   BullMQ consumer that bulk-inserts spans into ClickHouse
  demo/     Dogfood app — Phase 1 smoke test, Phase 7 multi-agent demo
packages/
  sdk/      @lensight/sdk — TypeScript SDK
  db/       Drizzle (Postgres) + ClickHouse client + migrations
  shared/   Zod schemas + shared types used across workspaces
```

---

## Prerequisites

- **Node.js 22+** (see `.nvmrc`)
- **Corepack** (bundled with Node 22; enables pnpm without polluting global npm)
- **Docker Desktop** (Postgres + ClickHouse + Redis run in containers locally)
- **Git**

---

## First-time setup

From a terminal in the repo root:

```sh
# 1. Get pnpm 9.12.3. Corepack is the clean route:
corepack enable
corepack prepare pnpm@9.12.3 --activate
#    If Corepack can't write its shims (e.g. Node installed under Program Files
#    on Windows without admin), fall back to: npm install -g pnpm@9.12.3

# 2. Install workspace dependencies
pnpm install

# 3. Copy the env template and bring up the local infra
cp .env.example .env       # on Windows PowerShell: Copy-Item .env.example .env
pnpm docker:up             # postgres + clickhouse + redis (named volumes)

# 4. Apply migrations and seed a project + API key
pnpm db:migrate            # Drizzle (Postgres) + raw-SQL (ClickHouse)
pnpm db:seed               # creates a demo project + API key → apps/demo/.env.local

# 5. Smoke check — all green
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
```

Stop infra when you're done: `pnpm docker:down`. Wipe volumes (start fresh): `pnpm docker:reset`.

---

## Useful scripts

| Command                 | What it does                                                        |
| ----------------------- | ------------------------------------------------------------------- |
| `pnpm dev`              | Runs `dev` in every workspace in parallel (Next dev + worker watch) |
| `pnpm build`            | Builds every workspace that has a build step                        |
| `pnpm typecheck`        | `tsc --noEmit` across all workspaces                                |
| `pnpm lint`             | ESLint flat config across the repo                                  |
| `pnpm format`           | Prettier write                                                      |
| `pnpm test`             | Vitest unit tests in every workspace (no infra needed)              |
| `pnpm test:integration` | Integration tests against the live docker-compose stack             |
| `pnpm db:migrate`       | Apply Postgres (Drizzle) + ClickHouse (raw SQL) migrations          |
| `pnpm db:generate`      | Regenerate the Drizzle migration after a schema change              |
| `pnpm db:seed`          | Create a demo project + API key, write `apps/demo/.env.local`       |
| `pnpm clickhouse:peek`  | Print the last 10 spans in ClickHouse                               |
| `pnpm docker:up`        | Start Postgres, ClickHouse, Redis                                   |
| `pnpm docker:down`      | Stop the local infra (preserves volumes)                            |
| `pnpm docker:reset`     | Stop + delete volumes (fresh DB)                                    |

---

## Phase 1 smoke test

End-to-end proof that ingestion works: the demo app emits a trace through
`@lensight/sdk`, it flushes to the ingestion API, gets enqueued to BullMQ, the
worker bulk-inserts it into ClickHouse.

After the [first-time setup](#first-time-setup) above (docker up, migrate, seed):

```sh
# 1. Start the web app (ingestion API) and the worker. Leave this running.
pnpm dev

# 2. In a second terminal, emit a 3-span trace through the SDK:
pnpm --filter @lensight/demo run smoke

# 3. See the spans land in ClickHouse:
pnpm clickhouse:peek
```

The demo emits this trace:

```
research.request        (agent, root)
  ├─ retriever.search   (retrieval)   + a "index-hit" event
  └─ synthesize.answer  (llm)         model gpt-4o, 42/88 tokens
```

`clickhouse:peek` shows all three spans with `parent_span_id` linking them,
`duration_ms` computed by ClickHouse, and `cost_usd` computed at ingestion from
the pricing table (`synthesize.answer` → `$0.000985`). Trace-level fields
(`user_id`, `tags`) are denormalized onto every span.

---

## Performance

_Filled in at the end of Phase 6 (Production Polish) with real k6 numbers per brief §6._

---

## Project docs

- [`claude-code-project-brief.md`](claude-code-project-brief.md) — source-of-truth brief (read first)
- [`PROGRESS.md`](PROGRESS.md) — running phase log
- [`DECISIONS.md`](DECISIONS.md) — technical decision log
