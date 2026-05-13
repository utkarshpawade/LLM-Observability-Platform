export {
  SPAN_TYPES,
  spanTypeSchema,
  spanStatusSchema,
  inboundSpanSchema,
  llmSpanAttributesSchema,
  ingestBatchSchema,
  INGEST_BATCH_MAX,
} from "./span.js";
export type {
  SpanType,
  SpanStatus,
  SpanEvent,
  InboundSpan,
  LlmSpanAttributes,
  IngestBatch,
} from "./span.js";

export { calculateCost, resolveModel } from "./pricing.js";
export type { Provider, CostInput, CostBreakdown, PricePerMillion } from "./pricing.js";

export const SHARED_PACKAGE_VERSION = "0.0.0" as const;
