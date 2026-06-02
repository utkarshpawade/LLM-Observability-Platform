"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc/client";
import { Button, Card, CopyButton, EmptyState, ErrorNote, Input, Spinner } from "@/components/ui";

export default function ProjectDetailPage(): React.ReactNode {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const project = trpc.projects.get.useQuery({ id: projectId });
  const keys = trpc.apiKeys.list.useQuery({ projectId });
  const utils = trpc.useUtils();

  // The plaintext key is returned once by the create mutation — held in local
  // state so we can show it, then it's gone forever.
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [keyName, setKeyName] = useState("");

  const createKey = trpc.apiKeys.create.useMutation({
    onSuccess: (data) => {
      setFreshKey(data.key);
      setKeyName("");
      void utils.apiKeys.list.invalidate({ projectId });
    },
  });
  const revokeKey = trpc.apiKeys.revoke.useMutation({
    onSuccess: () => void utils.apiKeys.list.invalidate({ projectId }),
  });

  function onCreateKey(e: FormEvent): void {
    e.preventDefault();
    const trimmed = keyName.trim();
    if (trimmed.length === 0) return;
    createKey.mutate({ projectId, name: trimmed });
  }

  if (project.isLoading) return <Spinner label="Loading project…" />;
  if (project.error) return <ErrorNote message={project.error.message} />;
  if (!project.data) return <ErrorNote message="Project not found." />;

  return (
    <div className="space-y-8">
      <div>
        <Link
          href="/projects"
          className="text-xs text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
        >
          ← Projects
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{project.data.name}</h1>
        <p className="mt-1 font-mono text-xs text-[var(--color-fg-muted)]">{project.data.id}</p>
      </div>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--color-fg-muted)]">
          API keys
        </h2>

        {freshKey !== null ? (
          <Card className="border-[var(--color-accent)]/50 bg-[var(--color-accent)]/5 p-4">
            <p className="text-sm font-medium">Copy this key now — it won't be shown again.</p>
            <div className="mt-2 flex items-center gap-3">
              <code className="flex-1 overflow-x-auto rounded bg-[var(--color-surface-2)] px-3 py-2 font-mono text-xs">
                {freshKey}
              </code>
              <CopyButton value={freshKey} />
              <Button variant="secondary" onClick={() => setFreshKey(null)}>
                Dismiss
              </Button>
            </div>
          </Card>
        ) : null}

        <Card className="p-4">
          <form onSubmit={onCreateKey} className="flex flex-wrap items-center gap-3">
            <Input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="Key name (e.g. production, ci)"
              className="min-w-64 flex-1"
              maxLength={100}
            />
            <Button type="submit" disabled={createKey.isPending || keyName.trim().length === 0}>
              {createKey.isPending ? "Generating…" : "Generate key"}
            </Button>
          </form>
          {createKey.error ? (
            <div className="mt-3">
              <ErrorNote message={createKey.error.message} />
            </div>
          ) : null}
        </Card>

        {keys.isLoading ? (
          <Spinner label="Loading keys…" />
        ) : keys.error ? (
          <ErrorNote message={keys.error.message} />
        ) : keys.data && keys.data.length > 0 ? (
          <Card>
            <ul className="divide-y divide-[var(--color-border)]">
              {keys.data.map((key) => {
                const revoked = key.revokedAt !== null;
                return (
                  <li key={key.id} className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{key.name}</span>
                        {revoked ? (
                          <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-xs text-red-400">
                            revoked
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-[var(--color-fg-muted)]">
                        {key.keyPrefix}…{" · "}
                        {key.lastUsedAt
                          ? `last used ${new Date(key.lastUsedAt).toLocaleString()}`
                          : "never used"}
                      </div>
                    </div>
                    {!revoked ? (
                      <Button
                        variant="danger"
                        disabled={revokeKey.isPending}
                        onClick={() => revokeKey.mutate({ keyId: key.id })}
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Card>
        ) : (
          <EmptyState
            title="No API keys yet"
            hint="Generate one above, then pass it to the SDK as the apiKey."
          />
        )}
      </section>
    </div>
  );
}
