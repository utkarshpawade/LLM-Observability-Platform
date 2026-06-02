// Integration test for the projects + api-keys routers — focused on the thing
// that actually matters: ownership isolation. One user must never see, touch,
// or revoke another user's projects or keys.
//
// Runs under `--mode integration` against the live Postgres. Builds tRPC
// callers directly with hand-made contexts (no HTTP, no auth seam).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { postgres } from "@lensight/db";
import { appRouter } from "./_app.js";
import type { Context } from "../context.js";

const { getClient, users } = postgres;
const { db, sql } = getClient();

const runId = Date.now();
const userAEmail = `it-a-${runId}@lensight.test`;
const userBEmail = `it-b-${runId}@lensight.test`;

let userAId: string;
let userBId: string;

function callerFor(userId: string, email: string) {
  const ctx: Context = { user: { id: userId, email, name: null }, db };
  return appRouter.createCaller(ctx);
}

beforeAll(async () => {
  const [a] = await db
    .insert(users)
    .values({ email: userAEmail, name: "IT User A" })
    .returning({ id: users.id });
  const [b] = await db
    .insert(users)
    .values({ email: userBEmail, name: "IT User B" })
    .returning({ id: users.id });
  if (a === undefined || b === undefined) throw new Error("failed to seed test users");
  userAId = a.id;
  userBId = b.id;
});

afterAll(async () => {
  // Cascades clean up projects + api_keys.
  await db.delete(users).where(eq(users.email, userAEmail));
  await db.delete(users).where(eq(users.email, userBEmail));
  await sql.end({ timeout: 5 });
});

describe("projects router — ownership isolation", () => {
  it("create + list returns only the caller's own projects", async () => {
    const a = callerFor(userAId, userAEmail);
    const b = callerFor(userBId, userBEmail);

    const projA = await a.projects.create({ name: `A project ${runId}` });
    await b.projects.create({ name: `B project ${runId}` });

    const aList = await a.projects.list();
    const bList = await b.projects.list();
    expect(aList.some((p) => p.id === projA.id)).toBe(true);
    expect(bList.some((p) => p.id === projA.id)).toBe(false);
  });

  it("get() throws NOT_FOUND for another user's project", async () => {
    const a = callerFor(userAId, userAEmail);
    const b = callerFor(userBId, userBEmail);
    const projA = await a.projects.create({ name: `A private ${runId}` });

    await expect(a.projects.get({ id: projA.id })).resolves.toMatchObject({ id: projA.id });
    await expect(b.projects.get({ id: projA.id })).rejects.toThrow(/not found/i);
  });
});

describe("api-keys router — ownership isolation", () => {
  it("create returns a one-time plaintext key; list never exposes the hash", async () => {
    const a = callerFor(userAId, userAEmail);
    const proj = await a.projects.create({ name: `A keys ${runId}` });

    const created = await a.apiKeys.create({ projectId: proj.id, name: "ci" });
    expect(created.key.startsWith("lensight_sk_")).toBe(true);
    expect(created.keyPrefix).toBe(created.key.slice(0, 16));

    const list = await a.apiKeys.list({ projectId: proj.id });
    expect(list).toHaveLength(1);
    // The list projection must not leak the hash or the secret.
    expect(Object.keys(list[0] ?? {})).not.toContain("keyHash");
    expect(JSON.stringify(list)).not.toContain(created.key);
  });

  it("another user cannot list, create, or revoke keys on a project they don't own", async () => {
    const a = callerFor(userAId, userAEmail);
    const b = callerFor(userBId, userBEmail);
    const proj = await a.projects.create({ name: `A locked ${runId}` });
    const key = await a.apiKeys.create({ projectId: proj.id, name: "prod" });
    const keyId = (await a.apiKeys.list({ projectId: proj.id }))[0]?.id;
    expect(keyId).toBeDefined();

    await expect(b.apiKeys.list({ projectId: proj.id })).rejects.toThrow(/not found/i);
    await expect(b.apiKeys.create({ projectId: proj.id, name: "evil" })).rejects.toThrow(
      /not found/i,
    );
    await expect(b.apiKeys.revoke({ keyId: keyId as string })).rejects.toThrow(/not found/i);

    // …but the owner can revoke it, and the list reflects that.
    await a.apiKeys.revoke({ keyId: keyId as string });
    const after = await a.apiKeys.list({ projectId: proj.id });
    expect(after.find((k) => k.id === keyId)?.revokedAt).not.toBeNull();
    // sanity: key is still unrecoverable — the create() value isn't stored anywhere readable
    expect(JSON.stringify(after)).not.toContain(key.key);
  });
});
