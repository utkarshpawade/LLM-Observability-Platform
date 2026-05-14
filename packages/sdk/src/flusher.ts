// Span buffer + batching HTTP flusher with retries.
//
// Design notes:
//   - enqueue() is sync and never throws — instrumentation must not be able to
//     break the user's app. Failures go to onError.
//   - flushes are serialized via a promise chain so we never POST overlapping
//     batches of the same buffer.
//   - retries: 5xx and network errors back off exponentially; 4xx (except 429)
//     is permanent — retrying a rejected payload just wastes calls, so we drop
//     it and report via onError.

import type { InboundSpan } from "@lensight/shared";
import type { FetchLike, SleepLike } from "./types.js";

export interface FlusherOptions {
  apiKey: string;
  baseUrl: string;
  batchSize: number;
  maxRetries: number;
  fetchImpl: FetchLike;
  sleepImpl: SleepLike;
  onError: (err: Error) => void;
}

export class Flusher {
  private readonly buffer: InboundSpan[] = [];
  private chain: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly url: string;

  constructor(private readonly opts: FlusherOptions) {
    this.url = `${opts.baseUrl.replace(/\/+$/, "")}/api/v1/traces`;
  }

  get bufferedCount(): number {
    return this.buffer.length;
  }

  /** Buffer spans; trigger an eager flush once the batch threshold is reached. */
  enqueue(spans: InboundSpan[]): void {
    if (this.closed) {
      this.opts.onError(
        new Error(`[lensight] enqueue after shutdown — ${spans.length} spans dropped`),
      );
      return;
    }
    if (spans.length === 0) return;
    this.buffer.push(...spans);
    if (this.buffer.length >= this.opts.batchSize) {
      void this.flush();
    }
  }

  /** Drain the buffer to the ingestion endpoint. Serialized — safe to call concurrently. */
  flush(): Promise<void> {
    this.chain = this.chain.then(() => this.drain());
    return this.chain;
  }

  private async drain(): Promise<void> {
    while (this.buffer.length > 0) {
      const batch = this.buffer.splice(0, this.opts.batchSize);
      await this.postWithRetry(batch);
    }
  }

  private async postWithRetry(spans: InboundSpan[]): Promise<void> {
    const body = JSON.stringify({ spans });
    for (let attempt = 1; ; attempt++) {
      let permanentFailure = false;
      try {
        const res = await this.opts.fetchImpl(this.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.opts.apiKey}`,
          },
          body,
        });
        if (res.ok) return;
        // 4xx (except 429 rate-limit) won't change on retry.
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          this.opts.onError(
            new Error(
              `[lensight] ingestion rejected (HTTP ${res.status}) — ${spans.length} spans dropped`,
            ),
          );
          permanentFailure = true;
        } else if (attempt > this.opts.maxRetries) {
          this.opts.onError(
            new Error(
              `[lensight] ingestion failed after ${attempt} attempts (HTTP ${res.status}) — ${spans.length} spans dropped`,
            ),
          );
          permanentFailure = true;
        }
      } catch (err) {
        if (attempt > this.opts.maxRetries) {
          const reason = err instanceof Error ? err.message : String(err);
          this.opts.onError(
            new Error(
              `[lensight] ingestion failed after ${attempt} attempts — ${spans.length} spans dropped: ${reason}`,
            ),
          );
          permanentFailure = true;
        }
      }
      if (permanentFailure) return;
      await this.opts.sleepImpl(backoffMs(attempt));
    }
  }

  /** Stop accepting spans, flush whatever's buffered, wait for it to land. */
  async shutdown(): Promise<void> {
    this.closed = true;
    await this.flush();
    await this.chain;
  }
}

/** Exponential backoff: 100ms, 200ms, 400ms… capped at 5s, with a little jitter. */
export function backoffMs(attempt: number): number {
  const base = Math.min(100 * 2 ** (attempt - 1), 5000);
  return base + Math.floor(Math.random() * 100);
}
