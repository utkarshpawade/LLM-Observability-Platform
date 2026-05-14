# DECISIONS

One paragraph per non-obvious technical decision: date, decision, alternatives considered, rationale. Per brief §8.

---

## 2026-05-14 — Denormalize trace-level fields into every span row

**Decision:** `user_id`, `session_id`, `tags`, and `metadata` are stored on every span row in ClickHouse, not just the root span.

**Alternatives considered:** Store these fields only on the root span (where `parent_span_id IS NULL`); resolve via self-join when filtering. Saves storage but every dashboard query needs the join.

**Rationale:** ClickHouse is columnar with strong compression — repeating low-cardinality strings (`user_id`, `session_id`, tags) costs little after compression. Filtering traces by `user_id` or `tag` is one of the most common queries the trace list page will run; eating a join for every page load is a worse tradeoff than paying compressed storage once. Filtering also benefits from `user_id` being in the ORDER BY proximity (well, secondary — primary order key remains `(project_id, toStartOfHour(start_time), trace_id, span_id)`), so range scans are cheap. The brief's §5 explicitly recommended this; this entry records the choice for posterity.

**Revisit if:** storage cost becomes a real concern (unlikely on hobby-project scale), or we add high-cardinality metadata blobs that would balloon per-row size — at which point we'd split `metadata` off into a sidecar table while keeping `user_id`/`session_id`/`tags` denormalized.

---

## 2026-05-14 — Local dev infra is docker-compose; cloud services deferred to Phase 6

**Decision:** During Phase 1–5, Postgres + ClickHouse + Redis all run via `docker-compose.yml` at the repo root. Neon, Upstash, and ClickHouse Cloud are provisioned only when we deploy in Phase 6.

**Alternatives considered:** Provision Neon/Upstash/ClickHouse Cloud from day one to avoid environment drift between dev and prod.

**Rationale:** Free-tier connection latency from a Windows dev box to a remote Postgres is a real friction tax for the inner loop (migrations, seeds, fast tests). Local Docker is faster, offline-capable, and removes the risk of bumping into free-tier limits during load testing in Phase 6. Drift risk is small because both ends are the same major version of each engine; we'll smoke-test against the cloud stack as part of the Phase 6 deploy PR.

---

## 2026-05-14 — Auth seam: Clerk in prod, dev-user fallback for local/test

**Decision:** All of `apps/web` reads `getCurrentUser()` ([apps/web/src/lib/auth/current-user.ts](apps/web/src/lib/auth/current-user.ts)). It resolves one of two ways: real Clerk session when `CLERK_SECRET_KEY` + `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` are set, or the seeded `demo@lensight.local` user otherwise. `<ClerkProvider>` and the Clerk middleware are conditionally active on the same env check; the Clerk-specific module is loaded via dynamic `import()` so `@clerk/nextjs/server` never enters the dev-mode module graph.

**Alternatives considered:** Require Clerk keys to do any Phase 2 work. Or build a throwaway dev login.

**Rationale:** The brief (§3) picks Clerk, but Clerk needs an account + keys the agent can't provision — and blocking the entire trace-viewer phase on a credential is the wrong trade. The seam keeps local dev and tests zero-setup (no Clerk round-trip, no keys in CI) while making production auth a pure env-var drop: no code change to switch. The dev-user branch isn't throwaway — it's the fastest local loop and what tests run against. New `users.clerk_user_id` column (migration 0001) keys Clerk users to our rows.

**Revisit at:** whenever the user supplies Clerk keys — set both env vars and the app switches over. If we later want dev *and* Clerk side-by-side, the seam already supports it per-request.

---

## 2026-05-14 — Tailwind CSS v4 for styling

**Decision:** `apps/web` uses Tailwind CSS v4 (`@tailwindcss/postcss`, `@import "tailwindcss"` in globals.css, `@theme` for the design tokens). No `tailwind.config.js` — v4 is CSS-first.

**Alternatives considered:** CSS Modules, plain CSS-in-JS (what the Phase 1 placeholder used), a component library.

**Rationale:** §3 of the brief decided the stack but left CSS open. Phase 2's definition of done is "good enough that I'd screenshot it for the README" — that needs a real styling system, not inline styles. Tailwind is the de facto Next.js choice, keeps styling colocated with markup, and v4's `@theme` gives us a small set of named design tokens (the dark surfaces, the per-span-type accent colors) without a config file. This fills a gap §3 left open rather than swapping a decided choice.

---

## 2026-05-14 — Workspace packages export TS source directly (until publish)

**Decision:** `@lensight/shared` and `@lensight/db` set `main`/`types`/`exports` to point at `./src/*.ts` rather than `./dist/*.js`. Consumers (`apps/web`, `apps/worker`, `apps/demo`, scripts) import the TS source directly.

**Alternatives considered:** Keep dist-based exports and run `pnpm -r build` (or a `pretypecheck` hook) before anything consumes a package. Or add a `"source"`/`"development"` export condition resolved only by dev tooling.

**Rationale:** With dist-based exports, every edit to a shared package is invisible to downstream packages until you rebuild — which bit us immediately (added `queue.ts` to `@lensight/shared`, `@lensight/db` couldn't see it). Every consumer in this repo uses a TS-aware resolver: Next via `transpilePackages`, the worker/demo/scripts via `tsx`, tests via Vitest, and `tsc` for typechecking. None of them need pre-built JS. Pointing at source removes the rebuild step entirely and makes "go to definition" land on real code. The one cost: Next's webpack needs a `resolve.extensionAlias` so it follows the `.js`-suffixed imports inside the TS sources (the imports keep `.js` so the packages stay Node-ESM-correct if we ever do ship dist).

**Revisit at:** Phase 8, when we publish `@lensight/sdk` to npm. Published packages must ship compiled `dist/` with dist-based exports; we'll add a `publishConfig` override or a build step at that point. `@lensight/sdk` itself keeps dist-based exports even now, since it's the one package explicitly destined for npm.

---

## 2026-05-14 — API key hashing: SHA-256, no bcrypt/argon2

**Decision:** API keys are stored as `SHA-256(key)` hex. We do **not** use bcrypt or argon2. The schema also stores a `key_prefix` (first 16 chars) for UI display, never for lookup.

**Alternatives considered:** argon2id (the modern slow-hash standard), bcrypt (legacy slow-hash).

**Rationale:** Slow hashes exist to defeat dictionary attacks against low-entropy passwords. Our API keys are 32 random bytes (≈256 bits of entropy) — there is no dictionary that helps an attacker who has the database. Using argon2 would just add ~100ms of CPU per request to verify, which directly trades against ingestion latency, our primary SLO. SHA-256 is fast, deterministic, and lets us look up by an exact hash match on a unique index — which means there's no timing-attack surface in our code at all (the DB index does the equality check). When (if) we add user passwords in the future we will absolutely use argon2 — but those are a different threat model.

**Implementation:** see [packages/db/src/postgres/api-keys.ts](packages/db/src/postgres/api-keys.ts). Key format: `lensight_sk_<32 random bytes base64url>`.

---

## 2026-05-14 — Drizzle for Postgres only; ClickHouse DDL as raw SQL migrations

**Decision:** Drizzle ORM owns the Postgres schema and migrations. ClickHouse DDL lives as numbered `.sql` files in `packages/db/clickhouse/migrations/` applied by a small Node runner.

**Alternatives considered:** A third-party ClickHouse migration tool (e.g. `golang-migrate`, `clickhouse-migrator`). Or stuffing ClickHouse DDL into Drizzle journal files (it doesn't support this — Drizzle's ClickHouse driver is read-only at time of writing).

**Rationale:** Adding another tool/binary for ~5 ClickHouse migrations across the project is overkill. A 50-line Node runner that tracks applied migrations in a `_schema_migrations` ClickHouse table is small, testable, and avoids a non-TS dependency in the toolchain.

**Revisit if:** we end up with 20+ ClickHouse migrations or need branching/squashing semantics.
