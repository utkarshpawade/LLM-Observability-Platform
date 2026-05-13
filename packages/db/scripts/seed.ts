// Phase 1 seed script. Creates:
//   - one user (demo@lensight.local) if it doesn't exist
//   - one project ("demo") owned by that user, if it doesn't exist
//   - one API key on that project (always a fresh one, named with a timestamp)
//
// Prints the full API key once, then writes it into apps/demo/.env.local so
// the smoke test can read it without manual copy-paste.
//
// Idempotent on user + project; always issues a new API key (we never store
// the plaintext, so re-running is the only way to get a working key again).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { apiKeys, generateApiKey, getClient, projects, users } from "../src/postgres/index.js";

const SEED_USER_EMAIL = "demo@lensight.local";
const SEED_USER_NAME = "Demo User";
const SEED_PROJECT_NAME = "demo";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DEMO_ENV_PATH = join(REPO_ROOT, "apps", "demo", ".env.local");

async function ensureUser(db: ReturnType<typeof getClient>["db"]): Promise<string> {
  const existing = await db.select().from(users).where(eq(users.email, SEED_USER_EMAIL)).limit(1);
  if (existing[0]) return existing[0].id;
  const [created] = await db
    .insert(users)
    .values({ email: SEED_USER_EMAIL, name: SEED_USER_NAME })
    .returning({ id: users.id });
  if (created === undefined) throw new Error("[seed] failed to insert user");
  return created.id;
}

async function ensureProject(
  db: ReturnType<typeof getClient>["db"],
  ownerUserId: string,
): Promise<string> {
  const existing = await db
    .select()
    .from(projects)
    .where(eq(projects.name, SEED_PROJECT_NAME))
    .limit(1);
  if (existing[0]) return existing[0].id;
  const [created] = await db
    .insert(projects)
    .values({ name: SEED_PROJECT_NAME, ownerUserId })
    .returning({ id: projects.id });
  if (created === undefined) throw new Error("[seed] failed to insert project");
  return created.id;
}

async function createApiKey(
  db: ReturnType<typeof getClient>["db"],
  projectId: string,
): Promise<{ key: string; keyPrefix: string }> {
  const generated = generateApiKey();
  const keyName = `seed-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  await db.insert(apiKeys).values({
    projectId,
    name: keyName,
    keyPrefix: generated.keyPrefix,
    keyHash: generated.keyHash,
  });
  return { key: generated.key, keyPrefix: generated.keyPrefix };
}

function writeDemoEnv(apiKey: string): void {
  const dir = dirname(DEMO_ENV_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  // Preserve any existing non-API-key vars in apps/demo/.env.local.
  const lines: string[] = [];
  if (existsSync(DEMO_ENV_PATH)) {
    const current = readFileSync(DEMO_ENV_PATH, "utf8").split(/\r?\n/);
    for (const line of current) {
      if (line.startsWith("LENSIGHT_API_KEY=")) continue;
      if (line.startsWith("LENSIGHT_BASE_URL=")) continue;
      lines.push(line);
    }
  }
  lines.push(`LENSIGHT_API_KEY=${apiKey}`);
  lines.push("LENSIGHT_BASE_URL=http://localhost:3000");

  const cleaned = lines.join("\n").replace(/\n+$/, "") + "\n";
  writeFileSync(DEMO_ENV_PATH, cleaned, "utf8");
}

async function main(): Promise<void> {
  const { db, sql } = getClient();
  console.log("[seed] ensuring demo user…");
  const userId = await ensureUser(db);
  console.log(`[seed]   user_id = ${userId}`);

  console.log(`[seed] ensuring demo project (${SEED_PROJECT_NAME})…`);
  const projectId = await ensureProject(db, userId);
  console.log(`[seed]   project_id = ${projectId}`);

  console.log("[seed] issuing fresh API key…");
  const { key, keyPrefix } = await createApiKey(db, projectId);

  writeDemoEnv(key);
  await sql.end({ timeout: 5 });

  console.log("");
  console.log("───────────────────────────────────────────────────────────");
  console.log("  API key (shown ONCE — do not commit, do not share):");
  console.log(`  ${key}`);
  console.log("");
  console.log(`  Display prefix: ${keyPrefix}`);
  console.log(`  Written to:     apps/demo/.env.local`);
  console.log("───────────────────────────────────────────────────────────");
}

main().catch((err: unknown) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});
