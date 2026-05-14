// AsyncLocalStorage-based trace context. This is what makes nested spans
// auto-link without the caller threading a parent id around: each span runs
// its function inside `traceStorage.run(ctx, fn)`, so any span() call within
// `fn` (even across `await`) reads the enclosing context.

import { AsyncLocalStorage } from "node:async_hooks";
import type { InboundSpan } from "@lensight/shared";
import type { TraceFields } from "./types.js";

export interface TraceContext {
  traceId: string;
  /** The span id that a child span() call should use as its parent. */
  currentSpanId: string;
  /**
   * Trace-level fields, shared by reference across every span in the trace.
   * setTraceFields() mutates this object; the spans are stamped from it at
   * trace-finalize time.
   */
  traceFields: TraceFields;
  /**
   * Per-trace span buffer. Spans accumulate here as they finish; when the root
   * span completes, the whole array is stamped with traceFields and handed to
   * the Flusher in one shot.
   */
  spans: InboundSpan[];
}

export const traceStorage = new AsyncLocalStorage<TraceContext>();
