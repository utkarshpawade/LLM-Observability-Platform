"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc/client";
import { Button, Card, EmptyState, ErrorNote, Input, Spinner } from "@/components/ui";

export default function ProjectsPage(): React.ReactNode {
  const utils = trpc.useUtils();
  const projects = trpc.projects.list.useQuery();
  const createProject = trpc.projects.create.useMutation({
    onSuccess: () => {
      setName("");
      void utils.projects.list.invalidate();
    },
  });
  const [name, setName] = useState("");

  function onSubmit(e: FormEvent): void {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    createProject.mutate({ name: trimmed });
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
        <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
          A project scopes traces and owns its own API keys.
        </p>
      </div>

      <Card className="p-4">
        <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-3">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New project name"
            className="min-w-64 flex-1"
            maxLength={100}
          />
          <Button type="submit" disabled={createProject.isPending || name.trim().length === 0}>
            {createProject.isPending ? "Creating…" : "Create project"}
          </Button>
        </form>
        {createProject.error ? (
          <div className="mt-3">
            <ErrorNote message={createProject.error.message} />
          </div>
        ) : null}
      </Card>

      {projects.isLoading ? (
        <Spinner label="Loading projects…" />
      ) : projects.error ? (
        <ErrorNote message={projects.error.message} />
      ) : projects.data && projects.data.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {projects.data.map((project) => (
            <li key={project.id}>
              <Link href={`/projects/${project.id}`} className="block">
                <Card className="p-4 transition-colors hover:border-[var(--color-fg-muted)]">
                  <div className="font-medium">{project.name}</div>
                  <div className="mt-1 text-xs text-[var(--color-fg-muted)]">
                    Created {new Date(project.createdAt).toLocaleDateString()}
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title="No projects yet"
          hint="Create one above to get an API key and start ingesting traces."
        />
      )}
    </div>
  );
}
