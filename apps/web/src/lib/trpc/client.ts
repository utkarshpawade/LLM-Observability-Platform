import { createTRPCReact, type CreateTRPCReact } from "@trpc/react-query";
import type { AppRouter } from "@/server/routers/_app";

// The explicit annotation works around TS2742: under pnpm the inferred type of
// createTRPCReact() references an internal @trpc file that can't be named
// portably. Annotating with the exported CreateTRPCReact type fixes it.
export const trpc: CreateTRPCReact<AppRouter, unknown> = createTRPCReact<AppRouter>();
