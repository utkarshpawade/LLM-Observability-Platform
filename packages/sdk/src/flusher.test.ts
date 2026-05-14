import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InboundSpan } from "@lensight/shared";
import { backoffMs, Flusher, type FlusherOptions } from "./flusher.js";

function span(id: string): InboundSpan {
  return {
    trace_id: "01J0TRACE0000000000000001",
    span_id: id,
    name: "test",
    type: "function",
    start_time: "2026-05-14T09:00:00.000Z",
    end_time: "2026-05-14T09:00:00.010Z",
    status: "ok",
    attributes: {},
    events: [],
  };
}

function makeFlusher(
  fetchImpl: FlusherOptions["fetchImpl"],
  overrides: Partial<FlusherOptions> = {},
): { flusher: Flusher; errors: Error[] } {
  const errors: Error[] = [];
  const flusher = new Flusher({
    apiKey: "lensight_sk_test",
    baseUrl: "http://test.local",
    batchSize: 50,
    maxRetries: 3,
    fetchImpl,
    sleepImpl: () => Promise.resolve(), // no real waiting in tests
    onError: (e) => errors.push(e),
    ...overrides,
  });
  return { flusher, errors };
}

describe("Flusher — batching", () => {
  it("does not flush below the batch threshold", () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true, status: 202 }));
    const { flusher } = makeFlusher(fetchImpl, { batchSize: 5 });
    flusher.enqueue([span("a"), span("b")]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(flusher.bufferedCount).toBe(2);
  });

  it("flushes eagerly once the batch threshold is reached", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true, status: 202 }));
    const { flusher } = makeFlusher(fetchImpl, { batchSize: 2 });
    flusher.enqueue([span("a"), span("b")]);
    await flusher.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(flusher.bufferedCount).toBe(0);
  });

  it("splits a large buffer into batchSize-sized POSTs", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true, status: 202 }));
    const { flusher } = makeFlusher(fetchImpl, { batchSize: 2 });
    // enqueue 5 at once; 5 >= 2 triggers a flush → 3 POSTs (2 + 2 + 1)
    flusher.enqueue([span("a"), span("b"), span("c"), span("d"), span("e")]);
    await flusher.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});

describe("Flusher — retries", () => {
  it("retries a 5xx and succeeds on a later attempt", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(() => {
      calls++;
      return Promise.resolve({ ok: calls >= 2, status: calls >= 2 ? 202 : 503 });
    });
    const { flusher, errors } = makeFlusher(fetchImpl);
    flusher.enqueue([span("a")]);
    await flusher.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(errors).toHaveLength(0);
  });

  it("retries a network error then succeeds", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(() => {
      calls++;
      if (calls < 3) return Promise.reject(new Error("ECONNREFUSED"));
      return Promise.resolve({ ok: true, status: 202 });
    });
    const { flusher, errors } = makeFlusher(fetchImpl);
    flusher.enqueue([span("a")]);
    await flusher.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(errors).toHaveLength(0);
  });

  it("gives up after maxRetries on a persistent 5xx and reports via onError", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: false, status: 500 }));
    const { flusher, errors } = makeFlusher(fetchImpl, { maxRetries: 3 });
    flusher.enqueue([span("a")]);
    await flusher.flush();
    // 1 initial + 3 retries = 4 attempts
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/failed after 4 attempts/);
  });

  it("does NOT retry a 400 — permanent rejection, dropped immediately", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: false, status: 400 }));
    const { flusher, errors } = makeFlusher(fetchImpl);
    flusher.enqueue([span("a")]);
    await flusher.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(errors[0]?.message).toMatch(/rejected \(HTTP 400\)/);
  });

  it("does NOT retry a 401", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: false, status: 401 }));
    const { flusher, errors } = makeFlusher(fetchImpl);
    flusher.enqueue([span("a")]);
    await flusher.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(errors[0]?.message).toMatch(/rejected \(HTTP 401\)/);
  });

  it("DOES retry a 429 (rate limit is transient)", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(() => {
      calls++;
      return Promise.resolve({ ok: calls >= 2, status: calls >= 2 ? 202 : 429 });
    });
    const { flusher, errors } = makeFlusher(fetchImpl);
    flusher.enqueue([span("a")]);
    await flusher.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(errors).toHaveLength(0);
  });
});

describe("Flusher — shutdown", () => {
  it("shutdown() flushes the buffer and rejects further enqueues", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true, status: 202 }));
    const { flusher, errors } = makeFlusher(fetchImpl, { batchSize: 1000 });
    flusher.enqueue([span("a"), span("b")]);
    expect(fetchImpl).not.toHaveBeenCalled(); // below threshold

    await flusher.shutdown();
    expect(fetchImpl).toHaveBeenCalledTimes(1); // shutdown drained it

    flusher.enqueue([span("c")]);
    expect(errors.some((e) => /after shutdown/.test(e.message))).toBe(true);
  });
});

describe("backoffMs", () => {
  it("grows exponentially and caps at 5s", () => {
    expect(backoffMs(1)).toBeGreaterThanOrEqual(100);
    expect(backoffMs(1)).toBeLessThan(250);
    expect(backoffMs(2)).toBeGreaterThanOrEqual(200);
    expect(backoffMs(10)).toBeLessThanOrEqual(5000 + 100);
  });
});

beforeEach(() => {
  vi.restoreAllMocks();
});
