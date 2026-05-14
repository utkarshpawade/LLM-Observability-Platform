import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { Context } from "./context.js";

const t = initTRPC.context<Context>().create({
  // superjson so Dates / undefined survive the wire.
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;

/** Requires an authenticated user; narrows ctx.user to non-null downstream. */
export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (ctx.user === null) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in to continue." });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});
