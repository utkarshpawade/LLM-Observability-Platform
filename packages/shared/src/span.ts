import { z } from "zod";

// Trace + Span schemas per brief §5. The SDK builds Spans like this and the
// ingestion endpoint accepts batches of them. Trace-level fields (user_id,
// session_id, tags, metadata) are denormalized onto every span — see
// DECISIONS.md (2026-05-14, "Denormalize trace-level fields").

export const SPAN_TYPES = ["llm", "tool", "retrieval", "agent", "function"] as const;
export const spanTypeSchema = z.enum(SPAN_TYPES);
export type SpanType = z.infer<typeof spanTypeSchema>;

export const spanStatusSchema = z.enum(["ok", "error"]);
export type SpanStatus = z.infer<typeof spanStatusSchema>;

const ulidLikeSchema = z
  .string()
  .min(16)
  .max(40)
  .regex(/^[0-9A-Za-z_-]+$/, { message: "expected ULID-like identifier" });

const iso8601Schema = z.string().datetime({ offset: true, message: "expected ISO 8601 timestamp" });

const spanEventSchema = z.object({
  time: iso8601Schema,
  name: z.string().min(1).max(200),
  attributes: z.record(z.string(), z.unknown()).optional(),
});
export type SpanEvent = z.infer<typeof spanEventSchema>;

const spanErrorSchema = z.object({
  message: z.string().max(4000),
  stack: z.string().max(20_000).optional(),
});

// Inbound span — what the SDK sends. project_id is *not* trusted from the
// client; the API route resolves it server-side from the API key and ignores
// any value here.
export const inboundSpanSchema = z.object({
  trace_id: ulidLikeSchema,
  span_id: ulidLikeSchema,
  parent_span_id: ulidLikeSchema.optional(),
  name: z.string().min(1).max(200),
  type: spanTypeSchema,
  start_time: iso8601Schema,
  end_time: iso8601Schema,
  status: spanStatusSchema,
  error: spanErrorSchema.optional(),
  attributes: z.record(z.string(), z.unknown()).default({}),
  events: z.array(spanEventSchema).max(200).default([]),

  // Trace-level (denormalized onto every span per our schema decision).
  user_id: z.string().max(200).optional(),
  session_id: z.string().max(200).optional(),
  tags: z.array(z.string().max(64)).max(50).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type InboundSpan = z.infer<typeof inboundSpanSchema>;

// LLM-span attributes (brief §4). Validated when type === "llm".
export const llmSpanAttributesSchema = z.object({
  model: z.string().min(1).max(200),
  provider: z.string().min(1).max(64),
  input_messages: z.array(z.unknown()),
  output_message: z.unknown().optional(),
  prompt_tokens: z.number().int().nonnegative().optional(),
  completion_tokens: z.number().int().nonnegative().optional(),
  cost_usd: z.number().nonnegative().optional(),
  temperature: z.number().optional(),
  prompt_id: z.string().optional(),
  prompt_version: z.number().int().nonnegative().optional(),
});
export type LlmSpanAttributes = z.infer<typeof llmSpanAttributesSchema>;

// A batch posted to POST /api/v1/traces. Capped so a single request can't blow
// memory in the route handler before zod has a chance to reject. Tune as we
// learn more under load test in Phase 6.
export const INGEST_BATCH_MAX = 500;
export const ingestBatchSchema = z.object({
  spans: z.array(inboundSpanSchema).min(1).max(INGEST_BATCH_MAX),
});
export type IngestBatch = z.infer<typeof ingestBatchSchema>;
