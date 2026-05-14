// Phase 1 smoke test (brief §6 PR 6).
//
// Emits one trace with 3 spans through @lensight/sdk:
//
//   research.request        (agent, root)
//     ├─ retriever.search   (retrieval)
//     └─ synthesize.answer  (llm)
//
// then shuts the client down (which flushes) and exits. With the web app and
// worker running, the spans land in ClickHouse — verify with `pnpm clickhouse:peek`.
//
// Phase 7 grows this into a real multi-agent research app; for now it's the
// minimum that proves ingestion works end-to-end.

import { Lensight } from "@lensight/sdk";

function requireApiKey(): string {
  const key = process.env.LENSIGHT_API_KEY;
  if (key === undefined || key === "") {
    console.error(
      "[demo] LENSIGHT_API_KEY is not set.\n" +
        "       Run `pnpm db:seed` from the repo root — it provisions a project\n" +
        "       and API key and writes them into apps/demo/.env.local.",
    );
    process.exit(1);
  }
  return key;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function main(): Promise<void> {
  const apiKey = requireApiKey();
  const baseUrl = process.env.LENSIGHT_BASE_URL ?? "http://localhost:3000";
  const client = Lensight.init({ apiKey, baseUrl });
  console.log(`[demo] emitting a 3-span trace to ${baseUrl} …`);

  const answer = await client.trace("research.request", async (root) => {
    root.setTraceFields({
      userId: "demo-user",
      sessionId: "demo-session",
      tags: ["phase-1-smoke"],
    });
    root.setAttributes({ question: "What is LLM observability?" });

    // Child 1 — a retrieval step.
    await client.span("retriever.search", "retrieval", async (span) => {
      span.setAttributes({ query: "llm observability", top_k: 3 });
      await sleep(20);
      span.addEvent("index-hit", { docs_returned: 3 });
    });

    // Child 2 — an LLM call. Attributes follow the llm-span shape from brief §4
    // so the worker can pull out the hot-path columns and compute cost.
    await client.span("synthesize.answer", "llm", async (span) => {
      await sleep(30);
      span.setAttributes({
        model: "gpt-4o",
        provider: "openai",
        input_messages: [{ role: "user", content: "What is LLM observability?" }],
        output_message: {
          role: "assistant",
          content: "Tracing prompts, latency, tokens, and cost across an app's LLM calls.",
        },
        prompt_tokens: 42,
        completion_tokens: 88,
        temperature: 0.2,
      });
    });

    return "answered";
  });

  console.log(`[demo] trace function returned: "${answer}"`);

  // shutdown() stops the background flusher and flushes whatever's buffered.
  await client.shutdown();
  console.log(
    "[demo] flushed + shut down. The spans are queued for ClickHouse —\n" +
      "       run `pnpm clickhouse:peek` to see them land.",
  );
}

main().catch((err: unknown) => {
  console.error("[demo] smoke test failed:", err);
  process.exit(1);
});
