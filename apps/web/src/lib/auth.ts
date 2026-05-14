// API-key authentication for the ingestion endpoint.
//
// The Authorization header carries the full key. We SHA-256 it and look up by
// exact hash on the unique index — see DECISIONS.md (2026-05-14) for why we
// use a fast hash instead of bcrypt/argon2.

import { and, eq, isNull, sql } from "drizzle-orm";
import { postgres } from "@lensight/db";

const { apiKeys, extractBearer, getDb, hashApiKey } = postgres;

export interface AuthSuccess {
  ok: true;
  projectId: string;
  apiKeyId: string;
}
export interface AuthFailure {
  ok: false;
  status: 401;
  reason: "missing_authorization" | "invalid_token" | "revoked_key";
}
export type AuthResult = AuthSuccess | AuthFailure;

export async function authenticateApiKey(authHeader: string | null): Promise<AuthResult> {
  const token = extractBearer(authHeader);
  if (token === null) return { ok: false, status: 401, reason: "missing_authorization" };

  const keyHash = hashApiKey(token);
  const db = getDb();
  const rows = await db
    .select({
      id: apiKeys.id,
      projectId: apiKeys.projectId,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
    .limit(1);

  const row = rows[0];
  if (row === undefined) return { ok: false, status: 401, reason: "invalid_token" };

  // Fire-and-forget last_used_at update — we don't want to block the response
  // on a write that's purely informational.
  void db
    .update(apiKeys)
    .set({ lastUsedAt: sql`now()` })
    .where(eq(apiKeys.id, row.id))
    .catch((err: unknown) => {
      console.error("[auth] failed to bump last_used_at:", err);
    });

  return { ok: true, projectId: row.projectId, apiKeyId: row.id };
}
