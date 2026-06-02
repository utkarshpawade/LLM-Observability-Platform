import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import { postgres } from "@lensight/db";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc.js";

const { projects } = postgres;

export const projectsRouter = router({
  /** Projects owned by the current user, newest first. */
  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db
      .select()
      .from(projects)
      .where(eq(projects.ownerUserId, ctx.user.id))
      .orderBy(desc(projects.createdAt));
  }),

  /** One project — scoped to the owner; NOT_FOUND if it isn't theirs. */
  get: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db
        .select()
        .from(projects)
        .where(and(eq(projects.id, input.id), eq(projects.ownerUserId, ctx.user.id)))
        .limit(1);
      const project = rows[0];
      if (project === undefined) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Project not found." });
      }
      return project;
    }),

  create: protectedProcedure
    .input(z.object({ name: z.string().trim().min(1).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const [created] = await ctx.db
        .insert(projects)
        .values({ name: input.name, ownerUserId: ctx.user.id })
        .returning();
      if (created === undefined) throw new Error("[projects.create] insert returned no row");
      return created;
    }),
});
