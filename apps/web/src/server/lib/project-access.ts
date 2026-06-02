import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { postgres } from "@lensight/db";
import type { Context } from "../context.js";

type AuthedDb = Context["db"];

/**
 * Throw NOT_FOUND unless `projectId` exists and is owned by `userId`. We use
 * NOT_FOUND (not FORBIDDEN) on purpose — a user shouldn't be able to probe
 * which project ids exist.
 */
export async function assertProjectOwner(
  db: AuthedDb,
  userId: string,
  projectId: string,
): Promise<void> {
  const { projects } = postgres;
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, userId)))
    .limit(1);
  if (rows[0] === undefined) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Project not found." });
  }
}
