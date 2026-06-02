// Small shared UI primitives. Kept deliberately minimal — grown as the trace
// viewer needs more, not designed up front.

"use client";

import {
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";

type ButtonVariant = "primary" | "secondary" | "danger";

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-[var(--color-accent)] text-[var(--color-bg)] hover:opacity-90 disabled:opacity-50",
  secondary:
    "border border-[var(--color-border)] bg-[var(--color-surface-2)] text-[var(--color-fg)] hover:border-[var(--color-fg-muted)] disabled:opacity-50",
  danger:
    "border border-red-500/40 bg-transparent text-red-400 hover:bg-red-500/10 disabled:opacity-50",
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }): ReactNode {
  return (
    <button
      className={`rounded-md px-3 py-1.5 text-sm font-medium transition-all disabled:cursor-not-allowed ${buttonVariants[variant]} ${className}`}
      {...props}
    />
  );
}

export function Input({
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement>): ReactNode {
  return (
    <input
      className={`rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-1.5 text-sm text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-muted)] focus:border-[var(--color-accent)] ${className}`}
      {...props}
    />
  );
}

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}): ReactNode {
  return (
    <div
      className={`rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] ${className}`}
    >
      {children}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }): ReactNode {
  return (
    <div className="rounded-lg border border-dashed border-[var(--color-border)] px-6 py-12 text-center">
      <p className="text-sm text-[var(--color-fg)]">{title}</p>
      {hint !== undefined ? (
        <p className="mt-1 text-xs text-[var(--color-fg-muted)]">{hint}</p>
      ) : null}
    </div>
  );
}

export function Spinner({ label = "Loading…" }: { label?: string }): ReactNode {
  return <p className="text-sm text-[var(--color-fg-muted)]">{label}</p>;
}

export function ErrorNote({ message }: { message: string }): ReactNode {
  return (
    <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-400">
      {message}
    </p>
  );
}

/** Click-to-copy button. Shows "Copied" feedback for ~1.5s. */
export function CopyButton({
  value,
  label = "Copy",
}: {
  value: string;
  label?: string;
}): ReactNode {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? "Copied" : label}
    </Button>
  );
}
