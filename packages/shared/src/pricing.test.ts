import { describe, expect, it } from "vitest";
import { calculateCost, resolveModel } from "./pricing.js";

describe("resolveModel", () => {
  it("matches canonical IDs exactly", () => {
    const r = resolveModel("gpt-4o");
    expect(r?.canonical).toBe("gpt-4o");
    expect(r?.price.provider).toBe("openai");
  });

  it("matches known dated aliases", () => {
    const r = resolveModel("claude-haiku-4-5-20251001");
    expect(r?.canonical).toBe("claude-haiku-4-5");
  });

  it("falls back to longest prefix for unknown date suffixes", () => {
    const r = resolveModel("gpt-4o-2030-01-01");
    expect(r?.canonical).toBe("gpt-4o");
  });

  it("prefers gpt-4o-mini over gpt-4o for the mini suffix", () => {
    const r = resolveModel("gpt-4o-mini-future-snapshot");
    expect(r?.canonical).toBe("gpt-4o-mini");
  });

  it("returns null for fully unknown models", () => {
    expect(resolveModel("some-internal-model-v1")).toBeNull();
  });
});

describe("calculateCost", () => {
  it("computes USD cost using public per-million prices", () => {
    // gpt-4o is $2.50 input / $10.00 output per 1M tokens.
    // 1000 input + 500 output → 1000 * 2.5/1e6 + 500 * 10/1e6 = 0.0025 + 0.005 = 0.0075
    const out = calculateCost({
      model: "gpt-4o",
      promptTokens: 1000,
      completionTokens: 500,
    });
    expect(out.costUsd).toBeCloseTo(0.0075, 8);
    expect(out.provider).toBe("openai");
    expect(out.canonicalModel).toBe("gpt-4o");
    expect(out.unknown).toBe(false);
  });

  it("treats missing token counts as zero rather than throwing", () => {
    const out = calculateCost({ model: "claude-sonnet-4-6" });
    expect(out.costUsd).toBe(0);
    expect(out.unknown).toBe(false);
  });

  it("flags unknown models with unknown: true and cost 0 (never throws)", () => {
    const out = calculateCost({
      model: "vendor-x-future-model",
      promptTokens: 1000,
      completionTokens: 500,
    });
    expect(out.unknown).toBe(true);
    expect(out.costUsd).toBe(0);
    expect(out.provider).toBe("unknown");
    expect(out.canonicalModel).toBe("vendor-x-future-model");
  });

  it("rounds to 8 decimal places to avoid float noise", () => {
    // claude-3-haiku: $0.25 in / $1.25 out per 1M.
    // 333 in + 111 out = 333 * 0.25/1e6 + 111 * 1.25/1e6 = 0.00008325 + 0.00013875 = 0.000222
    const out = calculateCost({
      model: "claude-3-haiku",
      promptTokens: 333,
      completionTokens: 111,
    });
    expect(out.costUsd).toBe(0.000222);
  });

  it("matches dated snapshots through resolveModel aliases", () => {
    // gpt-4o-2024-08-06 should price like gpt-4o (the canonical).
    const dated = calculateCost({
      model: "gpt-4o-2024-08-06",
      promptTokens: 1000,
      completionTokens: 500,
    });
    const canonical = calculateCost({
      model: "gpt-4o",
      promptTokens: 1000,
      completionTokens: 500,
    });
    expect(dated.costUsd).toBe(canonical.costUsd);
  });
});
