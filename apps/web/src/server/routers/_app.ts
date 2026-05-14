import { protectedProcedure, publicProcedure, router } from "../trpc.js";

// Root tRPC router. Feature routers (projects, traces) get merged in here as
// Phase 2 progresses.
export const appRouter = router({
  /** Liveness check — no auth, used by the app shell to confirm the API is up. */
  health: publicProcedure.query(() => ({ ok: true as const, ts: new Date().toISOString() })),

  /** The authenticated user, as the app sees them. */
  me: protectedProcedure.query(({ ctx }) => ctx.user),
});

export type AppRouter = typeof appRouter;
