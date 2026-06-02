import { TRPCError } from "@trpc/server";
import { desc, eq, sql } from "drizzle-orm";
import { postgres } from "@lensight/db";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc.js";
import { assertProjectOwner } from "../lib/project-access.js";

const { apiKeys, projects, generateApiKey } = postgres;

export const apiKeysRouter = router({
  /** Keys for a project (metadata only — never the hash, never the secret). */
  list: protectedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      await assertProjectOwner(ctx.db, ctx.user.id, input.projectId);
      return ctx.db
        .select({
          id: apiKeys.id,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          createdAt: apiKeys.createdAt,
          lastUsedAt: apiKeys.lastUsedAt,
          revokedAt: apiKeys.revokedAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.projectId, input.projectId))
        .orderBy(desc(apiKeys.createdAt));
    }),

  /**
   * Issue a new key. The plaintext `key` is returned exactly once here — the
   * UI shows it and then it's unrecoverable (only the SHA-256 hash is stored).
   */
  create: protectedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        name: z.string().trim().min(1).max(100),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertProjectOwner(ctx.db, ctx.user.id, input.projectId);
      const generated = generateApiKey();
      await ctx.db.insert(apiKeys).values({
        projectId: input.projectId,
        name: input.name,
        keyPrefix: generated.keyPrefix,
        keyHash: generated.keyHash,
      });
      return { key: generated.key, keyPrefix: generated.keyPrefix };
    }),

  /** Revoke a key. Ownership is checked by joining through to the project. */
  revoke: protectedProcedure
    .input(z.object({ keyId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const rows = await ctx.db
        .select({ keyId: apiKeys.id, ownerUserId: projects.ownerUserId })
        .from(apiKeys)
        .innerJoin(projects, eq(apiKeys.projectId, projects.id))
        .where(eq(apiKeys.id, input.keyId))
        .limit(1);
      const row = rows[0];
      if (row === undefined || row.ownerUserId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "API key not found." });
      }
      await ctx.db
        .update(apiKeys)
        .set({ revokedAt: sql`now()` })
        .where(eq(apiKeys.id, input.keyId));
      return { ok: true as const };
    }),
});
