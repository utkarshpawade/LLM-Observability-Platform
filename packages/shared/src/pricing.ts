// Pricing table for cost calculation at ingestion time, per brief §6 Phase 3.
// Cost is computed by the ingestion path (or the SDK if it has the data) and
// stored on the span row so dashboards don't have to recompute it.
//
// Prices are USD per *million* tokens — the format every major provider uses
// on its public pricing page. Cents lose precision; using whole-dollar
// per-million keeps the table readable and the arithmetic exact-ish.
//
// Sources (Jan 2026):
//   - https://openai.com/api/pricing/
//   - https://www.anthropic.com/pricing
//
// This is a code-resident table on purpose: revisiting prices is a code review,
// not a silent DB migration. Update here when providers move prices and the
// new values flow into every future span's cost_usd.

export type Provider = "openai" | "anthropic" | "google" | "meta" | "unknown";

export interface PricePerMillion {
  input: number;
  output: number;
}

interface ModelPrice extends PricePerMillion {
  provider: Provider;
  // Optional aliases — e.g. "gpt-4o" matches "gpt-4o-2024-08-06".
  matches?: readonly string[];
}

// Keys are canonical model IDs; `matches` lists known dated/snapshot aliases.
// Order matters for lookup: longest match wins, so "gpt-4o-mini" hits before "gpt-4o".
const PRICING: Readonly<Record<string, ModelPrice>> = {
  // ── OpenAI ────────────────────────────────────────────────────────────────
  "gpt-4o-mini": {
    provider: "openai",
    input: 0.15,
    output: 0.6,
    matches: ["gpt-4o-mini-2024-07-18"],
  },
  "gpt-4o": {
    provider: "openai",
    input: 2.5,
    output: 10.0,
    matches: ["gpt-4o-2024-05-13", "gpt-4o-2024-08-06", "gpt-4o-2024-11-20"],
  },
  "gpt-4-turbo": {
    provider: "openai",
    input: 10.0,
    output: 30.0,
    matches: ["gpt-4-turbo-2024-04-09", "gpt-4-turbo-preview"],
  },
  "gpt-4": {
    provider: "openai",
    input: 30.0,
    output: 60.0,
  },
  "gpt-3.5-turbo": {
    provider: "openai",
    input: 0.5,
    output: 1.5,
    matches: ["gpt-3.5-turbo-0125"],
  },
  o1: {
    provider: "openai",
    input: 15.0,
    output: 60.0,
    matches: ["o1-2024-12-17", "o1-preview"],
  },
  "o1-mini": {
    provider: "openai",
    input: 3.0,
    output: 12.0,
    matches: ["o1-mini-2024-09-12"],
  },

  // ── Anthropic ─────────────────────────────────────────────────────────────
  "claude-opus-4-7": {
    provider: "anthropic",
    input: 15.0,
    output: 75.0,
  },
  "claude-sonnet-4-6": {
    provider: "anthropic",
    input: 3.0,
    output: 15.0,
  },
  "claude-haiku-4-5": {
    provider: "anthropic",
    input: 0.8,
    output: 4.0,
    matches: ["claude-haiku-4-5-20251001"],
  },
  "claude-3-5-sonnet": {
    provider: "anthropic",
    input: 3.0,
    output: 15.0,
    matches: ["claude-3-5-sonnet-20241022", "claude-3-5-sonnet-latest"],
  },
  "claude-3-5-haiku": {
    provider: "anthropic",
    input: 0.8,
    output: 4.0,
    matches: ["claude-3-5-haiku-20241022"],
  },
  "claude-3-opus": {
    provider: "anthropic",
    input: 15.0,
    output: 75.0,
    matches: ["claude-3-opus-20240229"],
  },
  "claude-3-haiku": {
    provider: "anthropic",
    input: 0.25,
    output: 1.25,
    matches: ["claude-3-haiku-20240307"],
  },
};

// Build a reverse-lookup table once so resolveModel is O(1) per call.
// Canonical IDs and aliases both map to the same ModelPrice.
const ALIAS_TO_CANONICAL: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const [canonical, price] of Object.entries(PRICING)) {
    map.set(canonical, canonical);
    for (const alias of price.matches ?? []) {
      map.set(alias, canonical);
    }
  }
  return map;
})();

// Sorted longest-first so prefix matches go to the most specific entry.
const CANONICAL_IDS_BY_LENGTH: readonly string[] = [...Object.keys(PRICING)].sort(
  (a, b) => b.length - a.length,
);

export function resolveModel(model: string): { canonical: string; price: ModelPrice } | null {
  const exact = ALIAS_TO_CANONICAL.get(model);
  if (exact !== undefined) {
    const price = PRICING[exact];
    if (price) return { canonical: exact, price };
  }

  // Prefix match for unknown date suffixes ("gpt-4o-2030-01-01" still hits gpt-4o).
  for (const canonical of CANONICAL_IDS_BY_LENGTH) {
    if (model.startsWith(canonical)) {
      const price = PRICING[canonical];
      if (price) return { canonical, price };
    }
  }

  return null;
}

export interface CostInput {
  model: string;
  promptTokens?: number;
  completionTokens?: number;
}

export interface CostBreakdown {
  costUsd: number;
  provider: Provider;
  canonicalModel: string;
  /** True when no price entry matched — cost is 0 by convention. */
  unknown: boolean;
}

/**
 * Compute USD cost for an LLM call. Returns `unknown: true` and 0 when the
 * model isn't in the pricing table — never throws, so an unknown model never
 * blocks ingestion. Dashboards can flag spans with unknown=true.
 */
export function calculateCost({ model, promptTokens, completionTokens }: CostInput): CostBreakdown {
  const resolved = resolveModel(model);
  if (resolved === null) {
    return { costUsd: 0, provider: "unknown", canonicalModel: model, unknown: true };
  }
  const inputCost = ((promptTokens ?? 0) * resolved.price.input) / 1_000_000;
  const outputCost = ((completionTokens ?? 0) * resolved.price.output) / 1_000_000;
  // Round to 8 decimals — sub-penny precision matters when tokens are cheap and
  // volumes are high, but 8 dp avoids float noise in display.
  const costUsd = Math.round((inputCost + outputCost) * 1e8) / 1e8;
  return {
    costUsd,
    provider: resolved.price.provider,
    canonicalModel: resolved.canonical,
    unknown: false,
  };
}
