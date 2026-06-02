import { describe, expect, it } from "vitest";
import { API_KEY_PREFIX, extractBearer, generateApiKey, hashApiKey } from "./api-keys.js";

describe("generateApiKey", () => {
  it("produces a lensight_sk_ key with a matching prefix and hash", () => {
    const k = generateApiKey();
    expect(k.key.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(k.keyPrefix).toBe(k.key.slice(0, 16));
    expect(k.keyHash).toBe(hashApiKey(k.key));
    // SHA-256 hex is 64 chars.
    expect(k.keyHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is unique across calls", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.key).not.toBe(b.key);
    expect(a.keyHash).not.toBe(b.keyHash);
  });
});

describe("hashApiKey", () => {
  it("is deterministic", () => {
    expect(hashApiKey("lensight_sk_abc")).toBe(hashApiKey("lensight_sk_abc"));
  });

  it("differs for different inputs", () => {
    expect(hashApiKey("lensight_sk_abc")).not.toBe(hashApiKey("lensight_sk_abd"));
  });
});

describe("extractBearer", () => {
  it("strips the Bearer prefix (case-insensitive)", () => {
    expect(extractBearer("Bearer lensight_sk_xyz")).toBe("lensight_sk_xyz");
    expect(extractBearer("bearer lensight_sk_xyz")).toBe("lensight_sk_xyz");
  });

  it("accepts a raw token without the Bearer prefix", () => {
    expect(extractBearer("lensight_sk_xyz")).toBe("lensight_sk_xyz");
  });

  it("returns null for missing / empty / prefix-only headers", () => {
    expect(extractBearer(null)).toBeNull();
    expect(extractBearer(undefined)).toBeNull();
    expect(extractBearer("")).toBeNull();
    expect(extractBearer("   ")).toBeNull();
    expect(extractBearer("Bearer ")).toBeNull();
  });
});
