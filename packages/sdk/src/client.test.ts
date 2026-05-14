import { describe, expect, it, vi } from "vitest";
import type { InboundSpan } from "@lensight/shared";
import { Lensight } from "./client.js";
import type { LensightConfig } from "./types.js";

interface CapturedCall {
  url: string;
  spans: InboundSpan[];
}

function makeClient(overrides: Partial<LensightConfig> = {}): {
  client: Lensight;
  calls: CapturedCall[];
  errors: Error[];
  postedSpans: () => InboundSpan[];
} {
  const calls: CapturedCall[] = [];
  const errors: Error[] = [];
  const client = Lensight.init({
    apiKey: "lensight_sk_test",
    baseUrl: "http://test.local",
    flushIntervalMs: 1_000_000, // effectively disable the timer for tests
    batchSize: 1000, // don't trigger eager flush unless a test wants it
    fetchImpl: (url, init) => {
      const body = JSON.parse(init?.body ?? "{}") as { spans: InboundSpan[] };
      calls.push({ url, spans: body.spans });
      return Promise.resolve({ ok: true, status: 202 });
    },
    sleepImpl: () => Promise.resolve(),
    onError: (e) => errors.push(e),
    ...overrides,
  });
  return { client, calls, errors, postedSpans: () => calls.flatMap((c) => c.spans) };
}

describe("Lensight.trace / span — span tree", () => {
  it("trace() records a root span: type agent, no parent", async () => {
    const { client, postedSpans } = makeClient();
    await client.trace("handle-request", () => undefined);
    await client.flush();

    const spans = postedSpans();
    expect(spans).toHaveLength(1);
    expect(spans[0]?.name).toBe("handle-request");
    expect(spans[0]?.type).toBe("agent");
    expect(spans[0]?.parent_span_id).toBeUndefined();
    expect(spans[0]?.status).toBe("ok");
  });

  it("nested span() calls auto-link parent → child → grandchild", async () => {
    const { client, postedSpans } = makeClient();
    await client.trace("root", async () => {
      await client.span("child", "tool", async () => {
        await client.span("grandchild", "function", () => undefined);
      });
    });
    await client.flush();

    const spans = postedSpans();
    expect(spans).toHaveLength(3);
    const root = spans.find((s) => s.name === "root");
    const child = spans.find((s) => s.name === "child");
    const grandchild = spans.find((s) => s.name === "grandchild");

    expect(root?.parent_span_id).toBeUndefined();
    expect(child?.parent_span_id).toBe(root?.span_id);
    expect(grandchild?.parent_span_id).toBe(child?.span_id);
    // one trace
    expect(child?.trace_id).toBe(root?.trace_id);
    expect(grandchild?.trace_id).toBe(root?.trace_id);
  });

  it("sibling spans share the trace but get distinct span ids", async () => {
    const { client, postedSpans } = makeClient();
    await client.trace("root", async () => {
      await client.span("a", "tool", () => undefined);
      await client.span("b", "tool", () => undefined);
    });
    await client.flush();

    const spans = postedSpans();
    const a = spans.find((s) => s.name === "a");
    const b = spans.find((s) => s.name === "b");
    const root = spans.find((s) => s.name === "root");
    expect(a?.trace_id).toBe(root?.trace_id);
    expect(b?.trace_id).toBe(root?.trace_id);
    expect(a?.span_id).not.toBe(b?.span_id);
    expect(a?.parent_span_id).toBe(root?.span_id);
    expect(b?.parent_span_id).toBe(root?.span_id);
  });

  it("AsyncLocalStorage context survives across awaits", async () => {
    const { client, postedSpans } = makeClient();
    await client.trace("root", async () => {
      await new Promise((r) => setTimeout(r, 5));
      // span started *after* an await still sees the enclosing trace
      await client.span("after-await", "function", () => undefined);
    });
    await client.flush();

    const spans = postedSpans();
    const root = spans.find((s) => s.name === "root");
    const child = spans.find((s) => s.name === "after-await");
    expect(child?.parent_span_id).toBe(root?.span_id);
  });

  it("span() with no active trace starts its own trace", async () => {
    const { client, postedSpans } = makeClient();
    await client.span("orphan", "function", () => undefined);
    await client.flush();

    const spans = postedSpans();
    expect(spans).toHaveLength(1);
    expect(spans[0]?.parent_span_id).toBeUndefined();
    expect(spans[0]?.name).toBe("orphan");
    expect(spans[0]?.type).toBe("function");
  });

  it("returns the wrapped function's value", async () => {
    const { client } = makeClient();
    const result = await client.trace("compute", () => 42);
    expect(result).toBe(42);
  });
});

describe("Lensight — span data capture", () => {
  it("setAttributes / addEvent are reflected on the span", async () => {
    const { client, postedSpans } = makeClient();
    await client.trace("root", (span) => {
      span.setAttributes({ foo: "bar", n: 1 });
      span.addEvent("checkpoint", { at: "middle" });
    });
    await client.flush();

    const span = postedSpans()[0];
    expect(span?.attributes).toMatchObject({ foo: "bar", n: 1 });
    expect(span?.events).toHaveLength(1);
    expect(span?.events[0]?.name).toBe("checkpoint");
    expect(span?.events[0]?.attributes).toEqual({ at: "middle" });
  });

  it("a thrown error marks the span errored, captures the error, and rethrows", async () => {
    const { client, postedSpans } = makeClient();
    await expect(
      client.trace("boom", () => {
        throw new Error("kaboom");
      }),
    ).rejects.toThrow("kaboom");
    await client.flush();

    const span = postedSpans()[0];
    expect(span?.status).toBe("error");
    expect(span?.error?.message).toBe("kaboom");
  });

  it("setTraceFields denormalizes onto every span in the trace", async () => {
    const { client, postedSpans } = makeClient();
    await client.trace("root", async (span) => {
      span.setTraceFields({ userId: "u1", sessionId: "s1", tags: ["checkout"] });
      await client.span("child", "tool", () => undefined);
    });
    await client.flush();

    const spans = postedSpans();
    expect(spans).toHaveLength(2);
    for (const s of spans) {
      expect(s.user_id).toBe("u1");
      expect(s.session_id).toBe("s1");
      expect(s.tags).toEqual(["checkout"]);
    }
  });
});

describe("Lensight — flushing & shutdown", () => {
  it("buffers until flush() is called", async () => {
    const { client, calls } = makeClient();
    await client.trace("t", () => undefined);
    expect(calls).toHaveLength(0); // still buffered
    await client.flush();
    expect(calls).toHaveLength(1);
  });

  it("eagerly flushes once the batch size is reached", async () => {
    const { client, calls, postedSpans } = makeClient({ batchSize: 2 });
    await client.trace("a", () => undefined); // buffer: 1
    expect(calls).toHaveLength(0);
    await client.trace("b", () => undefined); // buffer: 2 → eager flush
    await client.flush(); // wait for the eager flush to settle
    expect(postedSpans()).toHaveLength(2);
  });

  it("shutdown() flushes everything still buffered", async () => {
    const { client, calls, postedSpans } = makeClient();
    await client.trace("t", () => undefined);
    expect(calls).toHaveLength(0);
    await client.shutdown();
    expect(postedSpans()).toHaveLength(1);
  });

  it("enqueue after shutdown is reported via onError, not thrown", async () => {
    const { client, errors } = makeClient();
    await client.shutdown();
    // a trace after shutdown shouldn't throw inside the user's code
    await client.trace("late", () => undefined);
    expect(errors.some((e) => /after shutdown/.test(e.message))).toBe(true);
  });

  it("posts to the ingestion endpoint with the bearer token", async () => {
    const fetchImpl = vi.fn((_url: string, _init?: unknown) =>
      Promise.resolve({ ok: true, status: 202 }),
    );
    const client = Lensight.init({
      apiKey: "lensight_sk_secret",
      baseUrl: "http://test.local/",
      flushIntervalMs: 1_000_000,
      fetchImpl,
      sleepImpl: () => Promise.resolve(),
    });
    await client.trace("t", () => undefined);
    await client.flush();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("http://test.local/api/v1/traces"); // trailing slash normalized
    expect((init as { headers: Record<string, string> }).headers.authorization).toBe(
      "Bearer lensight_sk_secret",
    );
  });
});
