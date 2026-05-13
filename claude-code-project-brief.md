# Project Brief: LLM Observability Platform ("Lensight")

> **For Claude Code:** This is the source-of-truth brief for the project. Read it fully before writing code. Refer back to it across sessions. When you finish a phase, update `PROGRESS.md` and propose the next phase before starting. Do not skip phases. Do not feature-creep beyond what's listed without checking with me first.

---

## 1. Mission

Build a production-quality LLM observability platform — think Langfuse-lite, but ours. Developers wrap their LLM calls with our SDK; we ingest traces (prompts, responses, latency, tokens, cost, tool calls, multi-agent spans), and surface them through a dashboard with analytics, a trace viewer, prompt versioning, and an eval harness for replaying inputs against new prompt versions.

The project doubles as a portfolio piece for SDE interviews. The bar is "this looks like infra a small startup would actually run," not "weekend hack." Specifically I want the project to demonstrate:

- High-throughput ingestion with batching and async writes
- Time-series-shaped analytics with proper percentile aggregations
- Trace propagation across async boundaries and multi-agent workflows
- Evals as a first-class concept (not bolted-on)
- Self-instrumentation — we dogfood our own SDK on a sample app
- Clean engineering: tests, CI, deployment, load-tested numbers in the README

---

## 2. Non-Goals

To keep scope honest:

- No team/org/RBAC system in v1 — single user per project, simple API key auth
- No billing/Stripe
- No SOC2 or compliance theater
- No mobile app
- No support for non-LLM observability (metrics/logs broadly) — LLM calls only
- No real-time streaming dashboard updates (polling/refresh is fine)

If something here becomes load-bearing later, we revisit.

---

## 3. Tech Stack (decided)

Don't relitigate these unless there's a concrete blocker. If you hit one, surface it explicitly and propose alternatives — don't silently swap.

- **Language:** TypeScript end-to-end
- **Web app:** Next.js (App Router) with server components where they fit, tRPC for typed client↔server calls
- **SDK:** TypeScript, published as a local workspace package first; npm publish only at end
- **Primary DB:** Postgres (via Neon or local Docker), accessed through Drizzle ORM
- **Trace store:** ClickHouse for traces and span events. Postgres for everything else (users, projects, prompts, datasets, eval runs)
- **Auth:** Clerk (skip rolling our own — not the point of the project)
- **Queue:** BullMQ on Redis, for async ingestion processing and eval runs
- **Charts:** Recharts (good enough, no need to reach for D3)
- **Deployment:** Fly.io for the app + worker, Neon for Postgres, ClickHouse Cloud (free tier) or self-hosted on Fly, Upstash for Redis
- **CI:** GitHub Actions — lint, typecheck, test, build on every PR
- **Observability of the observability:** OpenTelemetry traces exported to a free-tier collector (Axiom or Honeycomb free); Prometheus-style metrics scraped or pushed to Grafana Cloud free tier
- **Load testing:** k6
- **Package manager:** pnpm with workspaces

Repo layout (monorepo):

```
/apps
  /web         # Next.js dashboard + ingestion API routes
  /worker      # BullMQ workers for async processing + evals
  /demo        # Dogfood app: a small RAG or multi-agent demo that uses our SDK
/packages
  /sdk         # @lensight/sdk — the TS SDK
  /db          # Drizzle schemas + migrations + ClickHouse client
  /shared      # Shared types, zod schemas, utils
```

---

## 4. Core Concepts (data model)

Internalize these before writing schemas. Spans are the heart of the system; everything else hangs off them.

- **Project** — a workspace owned by a user. Has API keys. Traces scoped to project.
- **Trace** — a single end-user request through an LLM-powered app. Has many spans. Has a trace_id (ULID). Carries metadata: user_id (the app's end user, not ours), session_id, tags, custom attributes.
- **Span** — a unit of work within a trace. Types: `llm`, `tool`, `retrieval`, `agent`, `function`. Has span_id, parent_span_id, start_time, end_time, status, attributes JSON, events array. Forms a tree per trace.
- **LLM span attributes** (required for `llm` type): model, provider, input_messages, output_message, prompt_tokens, completion_tokens, cost_usd, temperature, prompt_id (optional), prompt_version (optional).
- **Prompt** — a named, versioned template. Identified by `(project_id, name)`. Has many `PromptVersion` rows. Spans can reference `(prompt_id, version_number)`.
- **Dataset** — a labeled collection of trace inputs (or hand-written inputs) used for evals. Items reference original trace/span when applicable.
- **EvalRun** — replays a dataset against a target prompt version (or live function), produces scored results. Has `EvalResult` per item with scores from configured scorers.
- **Scorer** — an evaluator. Types: `llm-judge` (LLM-as-judge with a rubric prompt), `exact-match`, `contains`, `regex`, `custom-js` (sandbox-evaluated user function — defer to stretch). Returns a score in [0,1] plus optional reasoning.

ClickHouse stores: `spans` table (one row per span, columns for hot-path fields, JSON for the rest), `span_events` table. Postgres stores everything else.

---

## 5. Trace Schema (OTel-inspired, simplified)

The SDK builds spans like this; the ingestion endpoint accepts batches of them:

```ts
type Span = {
  trace_id: string;          // ULID, shared across all spans in a trace
  span_id: string;           // ULID
  parent_span_id?: string;   // null for root span
  project_id: string;        // resolved from API key server-side, not trusted from client
  name: string;              // human label, e.g. "chat.complete" or "retriever.search"
  type: 'llm' | 'tool' | 'retrieval' | 'agent' | 'function';
  start_time: string;        // ISO8601 with ms
  end_time: string;
  status: 'ok' | 'error';
  error?: { message: string; stack?: string };
  attributes: Record<string, unknown>;  // type-specific, see §4
  events: Array<{ time: string; name: string; attributes?: Record<string, unknown> }>;
  // trace-level (only set on root span, or denormalized into every span — pick one and document)
  user_id?: string;
  session_id?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
};
```

Decision to make in Phase 1 and document: do we denormalize trace-level fields into every span (faster filtering, more storage) or store on root span only (more joins). Recommend denormalize — ClickHouse is fine with it and dashboards will thank us.

---

## 6. Phased Plan

Eight weeks. Don't go ahead — each phase has a definition of done. If a phase ends early, that's fine; ask before starting the next so I can review.

### Phase 1 — Foundations (Week 1)

**Goal:** ingestion works end-to-end, even if ugly.

- Monorepo scaffold with pnpm workspaces, TS strict mode, ESLint, Prettier
- Drizzle schema for: `users`, `projects`, `api_keys` (hashed), `prompts`, `prompt_versions`
- ClickHouse schema for `spans` and `span_events` with sensible partitioning (by day) and ordering keys (project_id, toStartOfHour(start_time), trace_id)
- API route `POST /api/v1/traces` accepting batched spans, validating with zod, authing via API key header, enqueueing to BullMQ for async ClickHouse write
- Worker that consumes the queue and bulk-inserts to ClickHouse
- SDK package `@lensight/sdk` exporting:
  - `Lensight` client class with `init({ apiKey, baseUrl, flushIntervalMs, batchSize })`
  - `client.trace(name, fn)` / `client.span(name, type, fn)` — context-managed via AsyncLocalStorage so nested spans auto-link
  - `client.openai(openai)` and `client.anthropic(anthropic)` wrappers that auto-instrument SDK calls
  - Background flusher with batching, retries, and graceful shutdown
- Manual smoke test: a script in `/apps/demo` that emits a trace with 3 nested spans and confirms it lands in ClickHouse

**Definition of done:** I can run `pnpm dev`, run the demo script, and query ClickHouse to see the spans. CI is green. README has setup instructions.

### Phase 2 — Trace Viewer (Week 2)

**Goal:** the visual heart. This is what I'll show in interviews.

- Clerk auth wired into Next.js
- Project list page; create project flow; API key generation (show once, store hashed)
- Trace list page with filters: time range, status, user_id, tags, search by name. Server-side pagination via cursor (timestamp + trace_id).
- Trace detail page with:
  - Span tree on the left (collapsible, indented, color-coded by type, latency bars)
  - Span detail on the right when one is selected: full attributes (pretty-printed JSON with copy buttons), input/output messages rendered as a chat transcript for LLM spans, events timeline, errors highlighted
  - Total latency, total cost, total tokens at the top
- Full-text search across span input/output (ClickHouse has decent string ops; use them; no Elasticsearch)

**Definition of done:** I can click through a trace from the dogfood demo and the UI is good enough that I'd screenshot it for the README.

### Phase 3 — Analytics (Week 3)

**Goal:** dashboards that show percentiles, not averages.

- Pre-aggregation: ClickHouse materialized views rolling up to hourly and daily granularity (group by project, model, prompt_id+version)
- Project dashboard with charts:
  - Requests over time
  - Latency p50 / p95 / p99 over time (not averages — percentiles)
  - Token usage by model (stacked area)
  - Cost over time, breakdown by model
  - Error rate over time
- Cost calculation: pricing table in code for OpenAI, Anthropic, common open models; computed at ingestion time and stored on the span
- Per-user analytics page: top users by cost / by request count / by error rate

**Definition of done:** screenshots of the dashboard look like something Stripe or Vercel would ship. Percentiles are computed correctly (verify with a test against known data).

### Phase 4 — Prompts as First-Class Objects (Week 4)

**Goal:** prompts have versions, spans link to them, we can diff.

- Prompt CRUD in the UI. A prompt is `(name, content_template, variables_schema, metadata)`. Each save creates a new immutable `PromptVersion` with auto-incrementing version number.
- SDK API: `const prompt = await client.prompt.get('summarize-thread'); const messages = prompt.compile({ thread: '...' });` — returns compiled messages and stamps `prompt_id` + `prompt_version` onto the active span automatically
- Prompt detail page:
  - Version list with timestamps and author
  - Diff view between any two versions (use a JS diff library — `diff` or `diff-match-patch`)
  - Per-version stats: invocations, avg latency, p95 latency, total cost, error rate
- Prompt template syntax: simple `{{variable}}` mustache-style. No conditionals. We can extend later.

**Definition of done:** I can edit a prompt in the demo app, the new version is referenced in new traces, and the UI shows the diff between old and new with their respective performance stats.

### Phase 5 — Eval Harness (Week 5 — the differentiator)

**Goal:** the feature that makes this a platform, not a logger. Get this right.

- Dataset model: a `Dataset` has many `DatasetItem` (each with `input` JSON and optional `expected_output`). Items can be created from existing trace inputs (one-click "add to dataset" from trace viewer) or hand-authored in the UI.
- Scorer registry — built-in scorers: `exact-match`, `contains`, `regex`, `llm-judge`. `llm-judge` takes a rubric prompt and a model; outputs a 0-1 score with reasoning.
- `EvalRun` flow:
  - Pick a dataset, pick a target (a specific prompt version, OR a custom function in the demo app exposed via webhook), pick scorers
  - Worker iterates items, executes target, runs scorers, stores `EvalResult` rows
  - Progress UI: live progress bar (poll every 2s), results stream in
- Eval run detail page:
  - Aggregate scores per scorer
  - Per-item table: input, expected, actual, scores, scorer reasoning
  - Failures (low-scoring items) at the top
- A/B compare: pick two eval runs over the same dataset, side-by-side table with both outputs and both score sets per item. Headline: aggregate delta per scorer.

**Definition of done:** I can take 20 trace inputs from the demo app, run them against prompt v1 and prompt v2, and see the comparison view. Numbers add up. This is the screenshot that goes on the resume.

### Phase 6 — Production Polish (Week 6)

**Goal:** make it real.

- Deploy: app + worker on Fly, ClickHouse on Fly or Cloud, Neon, Upstash. Custom domain. HTTPS. Secrets in Fly secrets.
- Self-instrumentation: OTel SDK on the Next.js app + worker. Spans for every API route, every ClickHouse query, every BullMQ job. Export to Axiom or Honeycomb free tier.
- Prometheus-style metrics: requests/sec, queue depth, ingestion lag, ClickHouse write latency. Push to Grafana Cloud or expose `/metrics` for scraping.
- Load test with k6: sustained traffic to `/api/v1/traces` at increasing RPS until p95 degrades. Record the curve. Tune batch sizes, worker concurrency, and ClickHouse insert batching until we have a number worth bragging about.
- Rate limiting per API key (token bucket in Redis)
- Error tracking: Sentry on both app and worker
- Backup story for Postgres (Neon handles this; document it)

**Definition of done:** the README has a "Performance" section with a real number: "Sustained X traces/sec at p95 Y ms ingestion latency on a single Fly machine with Z CPU." Plus a screenshot of the Grafana dashboard.

### Phase 7 — Dogfooding (Week 7)

**Goal:** real traces from a real app, for the demo.

- Build a small multi-agent app in `/apps/demo`: take "research agent" — given a question, it spawns a planner LLM call, then parallel search+read tool calls, then a synthesizer LLM call. Total ~5-8 spans per request.
- Instrument it end-to-end with our SDK
- Run it against ~50 real queries, populate the dashboard with non-fake data
- Capture screenshots and a screen recording for the README

**Definition of done:** the dashboard has weeks of real data, and the trace viewer shows multi-agent traces that look impressive.

### Phase 8 — Stretch & Polish (Week 8)

Pick any 2-3 of these based on interest and time. Don't try to do all of them.

- **Alerting:** rules like "error rate > 5% for 10min" → webhook or email
- **OTLP compatibility:** accept OpenTelemetry-format traces at a second endpoint, so existing OTel users could swap us in
- **Trace replay:** "re-run this exact trace input against current prompt version" — one-click
- **Cost budgets:** per-project monthly budget with email warning at 80%
- **Public sharing:** a trace can be shared via signed URL for debugging with teammates
- **CLI:** `npx @lensight/cli login`, `lensight prompt push ./prompts/summarize.md`
- **Auto-eval on PR:** GitHub Action that runs a chosen eval suite when a PR touches `prompts/*.md`, comments results

**Definition of done:** README updated, demo video updated, resume bullets finalized (see §9).

---

## 7. Engineering Quality Bar

Non-negotiable across all phases:

- **TypeScript strict mode.** No `any` without a `// FIXME:` comment and a reason.
- **Zod at all boundaries.** API routes, SDK inputs, queue payloads, ClickHouse query results — all parsed through zod.
- **Tests:** unit tests for SDK (batching, retries, AsyncLocalStorage context), unit tests for cost calculation, unit tests for scorers, integration tests for ingestion → ClickHouse, integration tests for eval run lifecycle. Vitest. Aim for tests that would catch real regressions, not coverage-padding.
- **No N+1 queries.** Profile in dev. If a page makes more than 5 DB queries, restructure.
- **Migrations:** every schema change is a Drizzle migration committed to the repo. Never edit migrations after merge.
- **Commits:** conventional commits (`feat:`, `fix:`, `chore:`). Squash-merge PRs. Each phase = one PR (or a small stack), reviewable on its own.
- **README discipline:** the README updates as we go, not at the end. Architecture diagram by end of Phase 1 (Mermaid is fine). Screenshots by end of every phase that adds UI.
- **Secrets:** never committed. `.env.example` lists every required var.
- **Idempotency:** the ingestion endpoint accepts the same span_id twice without error and without double-counting (ClickHouse `ReplacingMergeTree` on span_id, or upsert logic in the worker).

---

## 8. How We Work Together

- **Ask before assuming.** If a requirement here is ambiguous, ask. Don't pattern-match to what feels normal.
- **One phase at a time.** Finish, summarize, get my sign-off, then start the next.
- **`PROGRESS.md`** at the repo root: append a short entry per session noting what shipped, what's pending, what's blocked. I'll read this between sessions.
- **Decision log.** When you make a non-obvious technical decision (e.g., "denormalize trace fields into every span"), write a one-paragraph entry in `DECISIONS.md` with date, decision, alternatives considered, rationale. This is gold for interview prep.
- **Don't over-explain in chat.** Show me the code or the design doc; I'll read it. Save chat for decisions and questions.
- **Push back.** If I ask for something that contradicts the brief or will hurt the project, tell me. Don't just comply.
- **Surface costs.** This project will hit free tiers; flag anything that risks blowing past them.

---

## 9. Resume Bullets (Target State)

Write these now, even if approximate, so we know what we're aiming for. Update with real numbers as we ship.

- Built **Lensight**, an LLM observability platform: TypeScript SDK + Next.js dashboard + ClickHouse trace store, instrumenting **\<N>** demo apps and ingesting **\<X> spans/sec at p95 \<Y>ms** under sustained load (k6)
- Designed a span-tree data model and trace viewer for visualizing multi-agent LLM workflows with parent-child spans, tool calls, and streaming token-level events
- Implemented prompt versioning with immutable history, semantic diff view, and per-version performance stats (latency p95, cost, error rate) across **\<N>** prompt versions
- Built an eval harness with **LLM-as-judge** scoring, dataset management, and side-by-side A/B comparison of prompt versions over labeled datasets — used to validate **\<N>** prompt changes before deploy
- Self-instrumented the platform with OpenTelemetry; sustained **\<Z> RPS** with **zero dropped traces** under load test; Grafana dashboards for ingestion lag, queue depth, and ClickHouse write latency
- Open-sourced the SDK as `@lensight/sdk`; dogfooded across a multi-agent research demo with end-to-end traces

---

## 10. First Move

When you start Phase 1, your first actions should be:

1. Read this brief end-to-end.
2. Ask me any clarifying questions (max 5; bundle them).
3. Propose a Phase 1 plan in `PROGRESS.md` with the exact deliverable list, your estimated PRs, and any risks you see.
4. Scaffold the monorepo. Open a PR titled `chore: phase 1 scaffold`. I'll review.

Don't write feature code in the same PR as scaffolding. Don't write tests for code that doesn't exist yet. Don't add libraries that aren't in §3 without flagging.

Let's build.
