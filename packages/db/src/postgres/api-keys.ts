// API key generation, hashing, and verification.
//
// Strategy (recorded in DECISIONS.md, 2026-05-14):
//   - Key format: lensight_sk_<32 random bytes base64url> (~55 chars total)
//   - At rest: SHA-256(key) hex; we look up by exact hash match on a unique
//     index, so there is no timing-attack surface — the DB index does the work.
//   - We do *not* use argon2/bcrypt here. Those are designed for low-entropy
//     human passwords; API keys carry 256 bits of entropy, so a fast hash is
//     correct. Slow hashes would just add ~100ms to every API request.
//   - For UI display, we store the first 16 chars (`lensight_sk_xxxx`) so the
//     user recognizes which key in the list — the rest is never shown again
//     after creation.

import { createHash, randomBytes } from "node:crypto";

export const API_KEY_PREFIX = "lensight_sk_";
const RANDOM_BYTES = 32;
const DISPLAY_PREFIX_LEN = 16;

export interface GeneratedApiKey {
  /** Full key — show once to the user, never again. */
  key: string;
  /** First 16 chars (`lensight_sk_xxxx`). Safe to display in lists. */
  keyPrefix: string;
  /** SHA-256(key) hex — what gets stored in api_keys.key_hash. */
  keyHash: string;
}

export function generateApiKey(): GeneratedApiKey {
  const random = randomBytes(RANDOM_BYTES).toString("base64url");
  const key = `${API_KEY_PREFIX}${random}`;
  return {
    key,
    keyPrefix: key.slice(0, DISPLAY_PREFIX_LEN),
    keyHash: hashApiKey(key),
  };
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

/**
 * Extract bearer token from an Authorization header. Returns null when the
 * header is missing or malformed. Used by the ingestion endpoint.
 */
export function extractBearer(authHeader: string | null | undefined): string | null {
  if (authHeader === null || authHeader === undefined) return null;
  const trimmed = authHeader.trim();
  if (trimmed.length === 0) return null;
  // Accept both `Bearer <token>` and a raw token, since some clients omit Bearer.
  if (trimmed.toLowerCase().startsWith("bearer ")) {
    return trimmed.slice(7).trim() || null;
  }
  return trimmed;
}
