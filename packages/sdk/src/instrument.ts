// Auto-instrumentation for the OpenAI and Anthropic SDKs.
//
// These return a Proxy over the user's SDK client. Only the leaf `create`
// method on the known path is wrapped; everything else delegates straight
// through, so the proxy is transparent and the user's types are preserved.
//
// We deliberately don't depend on the `openai` / `@anthropic-ai/sdk` packages
// — the SDK shouldn't force those into a consumer's dependency tree. The
// request/response shapes below are structural and cover the non-streaming
// path. Streaming instrumentation is a later concern (noted in PROGRESS.md).

import type { Lensight } from "./client.js";

type AnyFn = (...args: unknown[]) => unknown;

/**
 * Return a proxy of `root` where the function at `path` is replaced by
 * `wrapFn(original)`. The original is bound to its owner so `this` survives.
 */
function wrapPath<T extends object>(
  root: T,
  path: readonly string[],
  wrapFn: (original: AnyFn) => AnyFn,
): T {
  function proxyAt(target: object, depth: number): object {
    return new Proxy(target, {
      get(t, prop, receiver): unknown {
        const value: unknown = Reflect.get(t, prop, receiver);
        if (typeof prop !== "string" || prop !== path[depth]) return value;

        const isLeaf = depth === path.length - 1;
        if (isLeaf) {
          if (typeof value !== "function") return value;
          return wrapFn((value as AnyFn).bind(t) as AnyFn);
        }
        if (typeof value !== "object" || value === null) return value;
        return proxyAt(value, depth + 1);
      },
    });
  }
  return proxyAt(root, 0) as T;
}

// ─── OpenAI ──────────────────────────────────────────────────────────────────

interface OpenAIChatParams {
  model: string;
  messages: unknown[];
  temperature?: number;
}
interface OpenAIChatResult {
  model?: string;
  choices?: Array<{ message?: unknown }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export function instrumentOpenAI<T extends object>(client: Lensight, openai: T): T {
  return wrapPath(openai, ["chat", "completions", "create"], (original) => {
    return (...args: unknown[]): unknown => {
      const params = args[0] as OpenAIChatParams;
      return client.span("openai.chat.completions.create", "llm", async (span) => {
        const result = (await original(params)) as OpenAIChatResult;
        span.setAttributes({
          model: result.model ?? params.model,
          provider: "openai",
          input_messages: params.messages,
          output_message: result.choices?.[0]?.message,
          prompt_tokens: result.usage?.prompt_tokens,
          completion_tokens: result.usage?.completion_tokens,
          temperature: params.temperature,
        });
        return result;
      });
    };
  });
}

// ─── Anthropic ───────────────────────────────────────────────────────────────

interface AnthropicParams {
  model: string;
  messages: unknown[];
  system?: unknown;
  temperature?: number;
  max_tokens?: number;
}
interface AnthropicResult {
  model?: string;
  content?: unknown;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export function instrumentAnthropic<T extends object>(client: Lensight, anthropic: T): T {
  return wrapPath(anthropic, ["messages", "create"], (original) => {
    return (...args: unknown[]): unknown => {
      const params = args[0] as AnthropicParams;
      return client.span("anthropic.messages.create", "llm", async (span) => {
        const result = (await original(params)) as AnthropicResult;
        span.setAttributes({
          model: result.model ?? params.model,
          provider: "anthropic",
          input_messages: params.messages,
          output_message: result.content,
          prompt_tokens: result.usage?.input_tokens,
          completion_tokens: result.usage?.output_tokens,
          temperature: params.temperature,
        });
        return result;
      });
    };
  });
}
