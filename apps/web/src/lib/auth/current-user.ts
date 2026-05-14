import { clerkEnabled } from "./clerk-config.js";
import { getDevUser } from "./dev-user.js";
import type { CurrentUser } from "./types.js";

/**
 * Resolve the current user. Clerk when configured, the seeded dev user
 * otherwise. The Clerk path is loaded dynamically so `@clerk/nextjs/server`
 * never enters the module graph in dev mode.
 */
export async function getCurrentUser(): Promise<CurrentUser> {
  if (clerkEnabled()) {
    const { getClerkUser } = await import("./clerk.js");
    return getClerkUser();
  }
  return getDevUser();
}

export type { CurrentUser } from "./types.js";
