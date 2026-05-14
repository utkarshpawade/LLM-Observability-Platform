import { ulid } from "ulidx";
import type { InboundSpan, SpanEvent, SpanType } from "@lensight/shared";
import { traceStorage, type TraceContext } from "./context.js";
import { Flusher } from "./flusher.js";
import { instrumentAnthropic, instrumentOpenAI } from "./instrument.js";
import type { FetchLike, LensightConfig, SpanHandle, TraceFields } from "./types.js";

const DEFAULT_FLUSH_INTERVAL_MS = 2000;
const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_MAX_RETRIES = 3;

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// Fallback used only if the runtime somehow has no global fetch — surfaces a
// clear error instead of a cryptic "undefined is not a function".
const unconfiguredFetch: FetchLike = () => {
  throw new Error(
    "[lensight] no global fetch available — pass `fetchImpl` to Lensight.init() (Node 18+ has fetch built in)",
  );
};

const globalFetch = (globalThis as { fetch?: FetchLike }).fetch;

/** Map the SDK's TraceFields onto the InboundSpan's denormalized trace columns. */
function denormalize(fields: TraceFields): Partial<InboundSpan> {
  const out: Partial<InboundSpan> = {};
  if (fields.userId !== undefined) out.user_id = fields.userId;
  if (fields.sessionId !== undefined) out.session_id = fields.sessionId;
  if (fields.tags !== undefined) out.tags = fields.tags;
  if (fields.metadata !== undefined) out.metadata = fields.metadata;
  return out;
}

export class Lensight {
  private readonly flusher: Flusher;
  private readonly timer: ReturnType<typeof setInterval>;
  private closed = false;

  private constructor(config: LensightConfig) {
    const onError =
      config.onError ??
      ((err: Error): void => {
        console.error(err.message);
      });

    this.flusher = new Flusher({
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      batchSize: config.batchSize ?? DEFAULT_BATCH_SIZE,
      maxRetries: config.maxRetries ?? DEFAULT_MAX_RETRIES,
      fetchImpl: config.fetchImpl ?? globalFetch ?? unconfiguredFetch,
      sleepImpl: config.sleepImpl ?? realSleep,
      onError,
    });

    // The interval is unref'd so a buffering SDK never keeps a process alive on
    // its own — graceful shutdown is the caller's job via shutdown().
    this.timer = setInterval(() => {
      void this.flusher.flush();
    }, config.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS);
    this.timer.unref?.();
  }

  static init(config: LensightConfig): Lensight {
    return new Lensight(config);
  }

  /**
   * Start a trace. The function runs inside a fresh trace context; any span()
   * calls within it (including across awaits) auto-link as children. The root
   * span is recorded with type "agent" — a trace represents one end-user
   * request through an LLM-powered app.
   */
  trace<T>(name: string, fn: (span: SpanHandle) => Promise<T> | T): Promise<T> {
    return this.runSpan(name, "agent", fn, true);
  }

  /**
   * Record a span. When called inside a trace() (or another span()), it links
   * as a child. When called with no active trace, it implicitly starts its own
   * trace so the work is still recorded.
   */
  span<T>(name: string, type: SpanType, fn: (span: SpanHandle) => Promise<T> | T): Promise<T> {
    return this.runSpan(name, type, fn, false);
  }

  /** Auto-instrument an OpenAI client — `chat.completions.create` becomes an llm span. */
  openai<T extends object>(openai: T): T {
    return instrumentOpenAI(this, openai);
  }

  /** Auto-instrument an Anthropic client — `messages.create` becomes an llm span. */
  anthropic<T extends object>(anthropic: T): T {
    return instrumentAnthropic(this, anthropic);
  }

  /** Force a flush of the current span buffer. */
  flush(): Promise<void> {
    return this.flusher.flush();
  }

  /** Stop the background flusher and flush everything still buffered. */
  async shutdown(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    await this.flusher.shutdown();
  }

  private async runSpan<T>(
    name: string,
    type: SpanType,
    fn: (span: SpanHandle) => Promise<T> | T,
    forceRoot: boolean,
  ): Promise<T> {
    const parent = traceStorage.getStore();
    const isRoot = forceRoot || parent === undefined;

    const traceId = isRoot ? ulid() : parent.traceId;
    const spanId = ulid();
    const parentSpanId = isRoot ? undefined : parent.currentSpanId;
    // Root spans own a fresh trace buffer + fields; children share the parent's.
    const traceFields: TraceFields = isRoot ? {} : parent.traceFields;
    const traceSpans: InboundSpan[] = isRoot ? [] : parent.spans;

    const ctx: TraceContext = { traceId, currentSpanId: spanId, traceFields, spans: traceSpans };

    const startTime = new Date().toISOString();
    const attributes: Record<string, unknown> = {};
    const events: SpanEvent[] = [];
    let status: "ok" | "error" = "ok";
    let spanError: { message: string; stack?: string } | undefined;

    const handle: SpanHandle = {
      traceId,
      spanId,
      setAttributes: (attrs) => {
        Object.assign(attributes, attrs);
      },
      addEvent: (eventName, eventAttrs) => {
        events.push({
          time: new Date().toISOString(),
          name: eventName,
          ...(eventAttrs !== undefined ? { attributes: eventAttrs } : {}),
        });
      },
      setStatus: (next, err) => {
        status = next;
        if (err !== undefined) spanError = err;
      },
      setTraceFields: (fields) => {
        Object.assign(traceFields, fields);
      },
    };

    try {
      return await traceStorage.run(ctx, () => fn(handle));
    } catch (err) {
      status = "error";
      if (spanError === undefined) {
        spanError =
          err instanceof Error
            ? { message: err.message, ...(err.stack !== undefined ? { stack: err.stack } : {}) }
            : { message: String(err) };
      }
      throw err;
    } finally {
      const span: InboundSpan = {
        trace_id: traceId,
        span_id: spanId,
        ...(parentSpanId !== undefined ? { parent_span_id: parentSpanId } : {}),
        name,
        type,
        start_time: startTime,
        end_time: new Date().toISOString(),
        status,
        ...(spanError !== undefined ? { error: spanError } : {}),
        attributes,
        events,
      };
      traceSpans.push(span);

      if (isRoot) {
        // Trace finished — stamp every span with the (now final) trace fields
        // and hand the whole trace to the flusher in one shot.
        const denorm = denormalize(traceFields);
        this.flusher.enqueue(traceSpans.map((s) => ({ ...s, ...denorm })));
      }
    }
  }
}
