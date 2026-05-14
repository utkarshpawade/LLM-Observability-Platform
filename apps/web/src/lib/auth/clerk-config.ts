// The auth seam. Lensight authenticates with Clerk in production, but Clerk
// needs an account + keys. So the whole app talks to `getCurrentUser()`
// (lib/auth/current-user.ts) and that resolves one of two ways:
//
//   - Clerk is configured  → real Clerk session, synced to a Postgres users row
//   - Clerk is not configured → dev mode: the seeded demo user
//
// This keeps local dev and tests zero-setup while leaving production auth one
// env-var drop away. See DECISIONS.md (2026-05-14, "Auth seam").

export function clerkEnabled(): boolean {
  const secret = process.env.CLERK_SECRET_KEY;
  const publishable = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  return (
    typeof secret === "string" &&
    secret.length > 0 &&
    typeof publishable === "string" &&
    publishable.length > 0
  );
}
