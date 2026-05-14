// Dev-mode user resolution: returns the seeded demo user. Used whenever Clerk
// isn't configured (see clerk-config.ts).

import { eq } from "drizzle-orm";
import { postgres } from "@lensight/db";
import type { CurrentUser } from "./types.js";

const DEV_USER_EMAIL = "demo@lensight.local";

export async function getDevUser(): Promise<CurrentUser> {
  const { getDb, users } = postgres;
  const db = getDb();
  const rows = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.email, DEV_USER_EMAIL))
    .limit(1);

  const row = rows[0];
  if (row === undefined) {
    throw new Error(
      `[auth] dev user (${DEV_USER_EMAIL}) not found — run \`pnpm db:seed\` from the repo root.`,
    );
  }
  return { id: row.id, email: row.email, name: row.name };
}
