// Clerk middleware — active only when Clerk is configured. In dev mode it's a
// pass-through so the app runs with zero Clerk setup (see lib/auth/clerk-config.ts).

import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const clerkOn =
  typeof process.env.CLERK_SECRET_KEY === "string" &&
  process.env.CLERK_SECRET_KEY.length > 0 &&
  typeof process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY === "string" &&
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY.length > 0;

export default clerkOn ? clerkMiddleware() : () => NextResponse.next();

export const config = {
  matcher: [
    // Everything except Next internals and static files…
    "/((?!_next|.*\\..*).*)",
    // …and the API routes.
    "/(api|trpc)(.*)",
  ],
};
