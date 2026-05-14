import type { ReactNode } from "react";
import { ClerkProvider } from "@clerk/nextjs";
import { clerkEnabled } from "@/lib/auth/clerk-config";
import { TRPCProvider } from "@/lib/trpc/Provider";
import { Nav } from "@/components/Nav";
import "./globals.css";

export const metadata = {
  title: "Lensight",
  description: "LLM observability platform — traces, prompts, evals.",
};

function Shell({ children }: { children: ReactNode }): ReactNode {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[var(--color-bg)] text-[var(--color-fg)]">
        <TRPCProvider>
          <Nav />
          <main className="mx-auto max-w-7xl px-6 py-8">{children}</main>
        </TRPCProvider>
      </body>
    </html>
  );
}

export default function RootLayout({ children }: { children: ReactNode }): ReactNode {
  // <ClerkProvider> only wraps the tree when Clerk is configured; otherwise the
  // app runs in dev-auth mode with no Clerk in the picture at all.
  if (clerkEnabled()) {
    return (
      <ClerkProvider>
        <Shell>{children}</Shell>
      </ClerkProvider>
    );
  }
  return <Shell>{children}</Shell>;
}
