import { postgres } from "@lensight/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import type { CurrentUser } from "@/lib/auth/types";

export interface Context {
  /** Null when the request is unauthenticated. */
  user: CurrentUser | null;
  db: ReturnType<typeof postgres.getDb>;
}

/**
 * Built once per tRPC request. Resolving the user can fail (no session, dev
 * user not seeded) — we swallow that into `user: null` and let
 * `protectedProcedure` decide whether the route requires a user.
 */
export async function createContext(): Promise<Context> {
  let user: CurrentUser | null = null;
  try {
    user = await getCurrentUser();
  } catch {
    user = null;
  }
  return { user, db: postgres.getDb() };
}
