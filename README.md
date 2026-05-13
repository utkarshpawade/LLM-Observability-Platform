# Lensight

LLM observability platform — TypeScript SDK + Next.js dashboard + ClickHouse trace store, with prompt versioning and an eval harness. See [`claude-code-project-brief.md`](claude-code-project-brief.md) for the source-of-truth brief.

> **Status:** Phase 1 (Foundations) — scaffolding only. Ingestion endpoint, worker, and SDK land in subsequent Phase 1 PRs. Track progress in [`PROGRESS.md`](PROGRESS.md); non-obvious technical choices live in [`DECISIONS.md`](DECISIONS.md).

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
# 1. Activate pnpm via Corepack (one-time, uses the version pinned in package.json)
corepack enable
corepack prepare pnpm@9.12.3 --activate

# 2. Install workspace dependencies
pnpm install

# 3. Copy the env template and bring up the local infra
cp .env.example .env       # on Windows PowerShell: Copy-Item .env.example .env
pnpm docker:up             # postgres + clickhouse + redis (named volumes)

# 4. Smoke check — these should all be green on the scaffold commit
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
```

Stop infra when you're done: `pnpm docker:down`. Wipe volumes (start fresh): `pnpm docker:reset`.

---

## Useful scripts

| Command             | What it does                                                   |
| ------------------- | -------------------------------------------------------------- |
| `pnpm dev`          | Runs `dev` in every workspace in parallel (Next, worker, etc.) |
| `pnpm build`        | Builds every workspace                                         |
| `pnpm typecheck`    | `tsc --noEmit` across all workspaces                           |
| `pnpm lint`         | ESLint flat config across the repo                             |
| `pnpm format`       | Prettier write                                                 |
| `pnpm test`         | Vitest in every workspace                                      |
| `pnpm docker:up`    | Start Postgres, ClickHouse, Redis                              |
| `pnpm docker:down`  | Stop the local infra (preserves volumes)                       |
| `pnpm docker:reset` | Stop + delete volumes (fresh DB)                               |

---

## Phase 1 smoke test

_Lands in Phase 1 PR 6 — this section gets a real walkthrough + screenshot once the SDK and ingestion endpoint exist._

The plan: `pnpm db:seed` provisions a default project and API key (written into `apps/demo/.env.local`), then `pnpm --filter @lensight/demo run smoke` emits a trace with 3 nested spans through `@lensight/sdk`, which flushes them to `POST /api/v1/traces` on `apps/web`, which enqueues to BullMQ; the worker bulk-inserts to ClickHouse. A `pnpm clickhouse:peek` one-liner shows the rows.

---

## Performance

_Filled in at the end of Phase 6 (Production Polish) with real k6 numbers per brief §6._

---

## Project docs

- [`claude-code-project-brief.md`](claude-code-project-brief.md) — source-of-truth brief (read first)
- [`PROGRESS.md`](PROGRESS.md) — running phase log
- [`DECISIONS.md`](DECISIONS.md) — technical decision log
