// Public types for @lensight/sdk.

/**
 * Minimal structural type for the fetch implementation the SDK uses to POST
 * spans. The global `fetch` satisfies it; tests inject a stub.
 */
export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<{ ok: boolean; status: number }>;

/** Injectable sleep — tests pass a no-op so retry/backoff tests stay fast. */
export type SleepLike = (ms: number) => Promise<void>;

export interface LensightConfig {
  /** Project API key (`lensight_sk_...`). */
  apiKey: string;
  /** Base URL of the Lensight ingestion API, e.g. `http://localhost:3000`. */
  baseUrl: string;
  /** Flush the span buffer at least this often. Default 2000ms. */
  flushIntervalMs?: number;
  /** Flush eagerly once the buffer reaches this many spans. Default 50. */
  batchSize?: number;
  /** Retry a failed batch POST this many times before dropping it. Default 3. */
  maxRetries?: number;
  /** Override the fetch implementation (testing / custom transport). */
  fetchImpl?: FetchLike;
  /** Override the sleep used for retry backoff (testing). */
  sleepImpl?: SleepLike;
  /** Called for SDK-internal errors (dropped batches, enqueue-after-shutdown). */
  onError?: (err: Error) => void;
}

/** Trace-level fields, denormalized onto every span in the trace at flush time. */
export interface TraceFields {
  userId?: string;
  sessionId?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

/** Handle passed to the function inside `trace()` / `span()`. */
export interface SpanHandle {
  readonly traceId: string;
  readonly spanId: string;
  /** Merge attributes onto the span (last write wins per key). */
  setAttributes(attributes: Record<string, unknown>): void;
  /** Append a timestamped event to the span. */
  addEvent(name: string, attributes?: Record<string, unknown>): void;
  /**
   * Override the span status. Spans default to "ok"; a thrown error inside the
   * wrapped function flips it to "error" automatically.
   */
  setStatus(status: "ok" | "error", error?: { message: string; stack?: string }): void;
  /**
   * Set trace-level fields (user_id, session_id, tags, metadata). Shared across
   * the whole trace — callable from any span in it, not just the root.
   */
  setTraceFields(fields: TraceFields): void;
}
