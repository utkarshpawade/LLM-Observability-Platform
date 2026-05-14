import Link from "next/link";

export function Nav(): React.ReactNode {
  return (
    <nav className="flex items-center gap-6 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-6 py-3">
      <Link href="/" className="text-sm font-semibold tracking-tight">
        Lensight
      </Link>
      <div className="flex items-center gap-4 text-sm text-[var(--color-fg-muted)]">
        <Link href="/projects" className="transition-colors hover:text-[var(--color-fg)]">
          Projects
        </Link>
      </div>
    </nav>
  );
}
