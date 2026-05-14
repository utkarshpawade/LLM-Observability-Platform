// InboundSpan -> ClickHouse row transforms.
//
// The row shapes here must stay in lockstep with the DDL in
// packages/db/src/clickhouse/migrations/{0002,0003}_*.sql. Columns that are
// MATERIALIZED in ClickHouse (duration_ms) or have a DEFAULT (inserted_at) are
// intentionally omitted — we let ClickHouse fill them.

import { calculateCost, llmSpanAttributesSchema, type InboundSpan } from "@lensight/shared";

export interface SpanRow {
  trace_id: string;
  span_id: string;
  parent_span_id: string | null;
  project_id: string;
  name: string;
  type: string;
  start_time: string;
  end_time: string;
  status: string;
  error_message: string | null;
  error_stack: string | null;
  llm_model: string | null;
  llm_provider: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cost_usd: number | null;
  prompt_id: string | null;
  prompt_version: number | null;
  user_id: string | null;
  session_id: string | null;
  tags: string[];
  metadata: string;
  attributes: string;
}

export interface SpanEventRow {
  trace_id: string;
  span_id: string;
  project_id: string;
  event_index: number;
  time: string;
  name: string;
  attributes: string;
}

/**
 * ISO 8601 -> 'YYYY-MM-DD HH:MM:SS.sss', the format ClickHouse's default
 * DateTime64 parser accepts via JSONEachRow. Normalizing to UTC here keeps the
 * write path deterministic regardless of the offset the SDK sent.
 */
export function toClickHouseDateTime(iso: string): string {
  return new Date(iso).toISOString().replace("T", " ").replace("Z", "");
}

interface LlmFields {
  model: string | null;
  provider: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
  promptId: string | null;
  promptVersion: number | null;
}

const EMPTY_LLM: LlmFields = {
  model: null,
  provider: null,
  promptTokens: null,
  completionTokens: null,
  costUsd: null,
  promptId: null,
  promptVersion: null,
};

// Pull hot-path LLM columns out of the attributes bag for `llm` spans. If the
// attributes don't validate (a malformed llm span), we degrade gracefully:
// null hot-path columns, but the raw attributes JSON is still stored so no
// data is lost.
function extractLlmFields(span: InboundSpan): LlmFields {
  if (span.type !== "llm") return EMPTY_LLM;
  const parsed = llmSpanAttributesSchema.safeParse(span.attributes);
  if (!parsed.success) return EMPTY_LLM;

  const a = parsed.data;
  const promptTokens = a.prompt_tokens ?? null;
  const completionTokens = a.completion_tokens ?? null;

  // Prefer an SDK-provided cost; otherwise compute it from the pricing table.
  // calculateCost never throws — an unknown model yields 0.
  let costUsd = a.cost_usd ?? null;
  if (costUsd === null && (promptTokens !== null || completionTokens !== null)) {
    costUsd = calculateCost({
      model: a.model,
      // exactOptionalPropertyTypes: only set the key when we actually have it.
      ...(promptTokens !== null ? { promptTokens } : {}),
      ...(completionTokens !== null ? { completionTokens } : {}),
    }).costUsd;
  }

  return {
    model: a.model,
    provider: a.provider,
    promptTokens,
    completionTokens,
    costUsd,
    promptId: a.prompt_id ?? null,
    promptVersion: a.prompt_version ?? null,
  };
}

export function inboundSpanToRow(span: InboundSpan, projectId: string): SpanRow {
  const llm = extractLlmFields(span);
  return {
    trace_id: span.trace_id,
    span_id: span.span_id,
    parent_span_id: span.parent_span_id ?? null,
    project_id: projectId,
    name: span.name,
    type: span.type,
    start_time: toClickHouseDateTime(span.start_time),
    end_time: toClickHouseDateTime(span.end_time),
    status: span.status,
    error_message: span.error?.message ?? null,
    error_stack: span.error?.stack ?? null,
    llm_model: llm.model,
    llm_provider: llm.provider,
    prompt_tokens: llm.promptTokens,
    completion_tokens: llm.completionTokens,
    cost_usd: llm.costUsd,
    prompt_id: llm.promptId,
    prompt_version: llm.promptVersion,
    user_id: span.user_id ?? null,
    session_id: span.session_id ?? null,
    tags: span.tags ?? [],
    metadata: span.metadata ? JSON.stringify(span.metadata) : "",
    attributes: JSON.stringify(span.attributes),
  };
}

export function inboundSpanToEventRows(span: InboundSpan, projectId: string): SpanEventRow[] {
  return span.events.map((ev, index) => ({
    trace_id: span.trace_id,
    span_id: span.span_id,
    project_id: projectId,
    event_index: index,
    time: toClickHouseDateTime(ev.time),
    name: ev.name,
    attributes: ev.attributes ? JSON.stringify(ev.attributes) : "",
  }));
}
