// Drizzle schema for everything Postgres-resident.
// ClickHouse stores spans/span_events; Postgres stores everything else.
//
// Conventions:
// - IDs are ULIDs (Crockford base32, 26 chars) generated app-side via ulidx
//   so they sort by time and stay opaque to URLs without needing UUID v7.
// - timestamp columns are TIMESTAMPTZ; we never store naive timestamps.
// - cascade deletes are applied where there is no plausible orphan use case.

import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { ulid } from "ulidx";

const ulidPk = () => text("id").primaryKey().$defaultFn(ulid);

export const users = pgTable("users", {
  id: ulidPk(),
  email: text("email").notNull().unique(),
  name: text("name"),
  // Set when the user came in through Clerk; null for the dev-mode seeded user.
  // The auth seam (apps/web/src/lib/auth) keys Clerk users by this.
  clerkUserId: text("clerk_user_id").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const projects = pgTable(
  "projects",
  {
    id: ulidPk(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    ownerIdx: index("projects_owner_idx").on(t.ownerUserId),
  }),
);

// API keys: full key is shown to the user exactly once at creation. We store
// only SHA-256(key) for verification (lookups are exact-match on the hash, so
// no timing-attack surface in JS). key_prefix is for UI display only, so the
// user recognizes their key in the list. See DECISIONS.md (2026-05-14, "API
// key hashing strategy").
export const apiKeys = pgTable(
  "api_keys",
  {
    id: ulidPk(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => ({
    projectIdx: index("api_keys_project_idx").on(t.projectId),
    hashUnique: uniqueIndex("api_keys_hash_unique").on(t.keyHash),
  }),
);

export const prompts = pgTable(
  "prompts",
  {
    id: ulidPk(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // Optional zod-ish schema describing the variables this prompt expects.
    // Phase 4 wires the SDK to validate against this; Phase 1 just stores it.
    variablesSchema: jsonb("variables_schema").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    projectNameUnique: uniqueIndex("prompts_project_name_unique").on(t.projectId, t.name),
  }),
);

export const promptVersions = pgTable(
  "prompt_versions",
  {
    id: ulidPk(),
    promptId: text("prompt_id")
      .notNull()
      .references(() => prompts.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    contentTemplate: text("content_template").notNull(),
    authorUserId: text("author_user_id").references(() => users.id, { onDelete: "set null" }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    promptVersionUnique: uniqueIndex("prompt_versions_prompt_version_unique").on(
      t.promptId,
      t.versionNumber,
    ),
  }),
);

// Type exports — downstream consumers get fully-typed rows.
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;
export type Prompt = typeof prompts.$inferSelect;
export type NewPrompt = typeof prompts.$inferInsert;
export type PromptVersion = typeof promptVersions.$inferSelect;
export type NewPromptVersion = typeof promptVersions.$inferInsert;
