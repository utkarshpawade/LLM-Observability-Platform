"use client";

import Link from "next/link";
import { trpc } from "@/lib/trpc/client";

export default function HomePage(): React.ReactNode {
  const health = trpc.health.useQuery();
  const me = trpc.me.useQuery();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Lensight</h1>
        <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
          LLM observability platform. Phase 2 — auth, projects, and the trace viewer.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <StatusCard label="API (tRPC)">
          {health.isLoading
            ? "checking…"
            : health.data?.ok
              ? `ok · ${new Date(health.data.ts).toLocaleTimeString()}`
              : "unreachable"}
        </StatusCard>
        <StatusCard label="Signed in as">
          {me.isLoading
            ? "resolving…"
            : me.data
              ? `${me.data.email}${me.data.name ? ` (${me.data.name})` : ""}`
              : "not signed in"}
        </StatusCard>
      </div>

      <Link
        href="/projects"
        className="inline-block rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-bg)] transition-opacity hover:opacity-90"
      >
        Go to projects →
      </Link>
    </div>
  );
}

function StatusCard({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactNode {
  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
      <div className="text-xs uppercase tracking-wide text-[var(--color-fg-muted)]">{label}</div>
      <div className="mt-1 text-sm">{children}</div>
    </div>
  );
}
