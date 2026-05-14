import { describe, expect, it } from "vitest";
import type { InboundSpan } from "@lensight/shared";
import { Lensight } from "./client.js";
import type { LensightConfig } from "./types.js";

function makeClient(): { client: Lensight; postedSpans: () => InboundSpan[] } {
  const calls: InboundSpan[][] = [];
  const config: LensightConfig = {
    apiKey: "lensight_sk_test",
    baseUrl: "http://test.local",
    flushIntervalMs: 1_000_000,
    fetchImpl: (_url, init) => {
      const body = JSON.parse(init?.body ?? "{}") as { spans: InboundSpan[] };
      calls.push(body.spans);
      return Promise.resolve({ ok: true, status: 202 });
    },
    sleepImpl: () => Promise.resolve(),
  };
  return { client: Lensight.init(config), postedSpans: () => calls.flat() };
}

describe("instrumentOpenAI", () => {
  it("wraps chat.completions.create as an llm span and captures usage", async () => {
    const { client, postedSpans } = makeClient();

    // A structural stand-in for the real OpenAI SDK client.
    const fakeOpenAI = {
      apiKey: "sk-fake",
      chat: {
        completions: {
          create: (params: { model: string; messages: unknown[] }) =>
            Promise.resolve({
              model: params.model,
              choices: [{ message: { role: "assistant", content: "hello" } }],
              usage: { prompt_tokens: 12, completion_tokens: 7 },
            }),
        },
      },
    };

    const oai = client.openai(fakeOpenAI);
    const result = await client.trace("chat", () =>
      oai.chat.completions.create({
        model: "gpt-4o",
        messages: [{ role: "user", content: "hi" }],
      }),
    );
    await client.flush();

    // Result passes through untouched.
    expect(result.choices[0]?.message).toEqual({ role: "assistant", content: "hello" });

    const spans = postedSpans();
    const llm = spans.find((s) => s.type === "llm");
    expect(llm).toBeDefined();
    expect(llm?.name).toBe("openai.chat.completions.create");
    expect(llm?.attributes.model).toBe("gpt-4o");
    expect(llm?.attributes.provider).toBe("openai");
    expect(llm?.attributes.prompt_tokens).toBe(12);
    expect(llm?.attributes.completion_tokens).toBe(7);
    expect(llm?.attributes.output_message).toEqual({ role: "assistant", content: "hello" });
    // It links under the active trace.
    const root = spans.find((s) => s.type === "agent");
    expect(llm?.parent_span_id).toBe(root?.span_id);
  });

  it("passes non-instrumented properties straight through", () => {
    const { client } = makeClient();
    const fakeOpenAI = { apiKey: "sk-fake", chat: { completions: { create: () => undefined } } };
    const oai = client.openai(fakeOpenAI);
    expect(oai.apiKey).toBe("sk-fake");
  });

  it("propagates errors from the underlying call and marks the span errored", async () => {
    const { client, postedSpans } = makeClient();
    const fakeOpenAI = {
      chat: {
        completions: {
          create: () => Promise.reject(new Error("rate limited")),
        },
      },
    };
    const oai = client.openai(fakeOpenAI);
    await expect(
      client.trace("chat", () => oai.chat.completions.create({ model: "gpt-4o", messages: [] })),
    ).rejects.toThrow("rate limited");
    await client.flush();

    const llm = postedSpans().find((s) => s.type === "llm");
    expect(llm?.status).toBe("error");
    expect(llm?.error?.message).toBe("rate limited");
  });
});

describe("instrumentAnthropic", () => {
  it("wraps messages.create as an llm span and maps input/output tokens", async () => {
    const { client, postedSpans } = makeClient();

    const fakeAnthropic = {
      messages: {
        create: (params: { model: string; messages: unknown[] }) =>
          Promise.resolve({
            model: params.model,
            content: [{ type: "text", text: "hello" }],
            usage: { input_tokens: 20, output_tokens: 9 },
          }),
      },
    };

    const anthropic = client.anthropic(fakeAnthropic);
    await client.trace("chat", () =>
      anthropic.messages.create({
        model: "claude-sonnet-4-6",
        messages: [{ role: "user", content: "hi" }],
      }),
    );
    await client.flush();

    const llm = postedSpans().find((s) => s.type === "llm");
    expect(llm?.name).toBe("anthropic.messages.create");
    expect(llm?.attributes.provider).toBe("anthropic");
    expect(llm?.attributes.model).toBe("claude-sonnet-4-6");
    // Anthropic reports input_tokens/output_tokens — mapped to the common names.
    expect(llm?.attributes.prompt_tokens).toBe(20);
    expect(llm?.attributes.completion_tokens).toBe(9);
  });
});
