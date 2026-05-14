// Clerk-mode user resolution. This module is *only* imported dynamically by
// current-user.ts when Clerk is configured — so `@clerk/nextjs/server` never
// loads in dev mode.
//
// It reads the Clerk session and syncs it to a Postgres `users` row keyed by
// `clerk_user_id`, creating the row on first sight.

import { auth, currentUser } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { postgres } from "@lensight/db";
import type { CurrentUser } from "./types.js";

export class UnauthenticatedError extends Error {
  constructor() {
    super("[auth] no Clerk session");
    this.name = "UnauthenticatedError";
  }
}

export async function getClerkUser(): Promise<CurrentUser> {
  const { userId } = await auth();
  if (userId === null) throw new UnauthenticatedError();

  const { getDb, users } = postgres;
  const db = getDb();

  const existing = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.clerkUserId, userId))
    .limit(1);
  if (existing[0] !== undefined) return existing[0];

  // First time we've seen this Clerk user — create the Postgres row.
  const clerkUser = await currentUser();
  const email = clerkUser?.primaryEmailAddress?.emailAddress ?? `${userId}@clerk.local`;
  const name =
    clerkUser !== null
      ? [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") || null
      : null;

  const [created] = await db
    .insert(users)
    .values({ email, name, clerkUserId: userId })
    .returning({ id: users.id, email: users.email, name: users.name });
  if (created === undefined) throw new Error("[auth] failed to create user row for Clerk user");
  return created;
}
