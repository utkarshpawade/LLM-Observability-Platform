import { describe, expect, it } from "vitest";
import type { InboundSpan } from "@lensight/shared";
import { inboundSpanToEventRows, inboundSpanToRow, toClickHouseDateTime } from "./transform.js";

function baseSpan(overrides: Partial<InboundSpan> = {}): InboundSpan {
  return {
    trace_id: "01J0TRACE0000000000000001",
    span_id: "01J0SPAN00000000000000001",
    name: "test.span",
    type: "function",
    start_time: "2026-05-14T09:00:00.000Z",
    end_time: "2026-05-14T09:00:00.250Z",
    status: "ok",
    attributes: {},
    events: [],
    ...overrides,
  };
}

describe("toClickHouseDateTime", () => {
  it("converts ISO 8601 to ClickHouse DateTime64 format in UTC", () => {
    expect(toClickHouseDateTime("2026-05-14T09:00:00.250Z")).toBe("2026-05-14 09:00:00.250");
  });

  it("normalizes an offset timestamp to UTC", () => {
    // 09:00 +05:30 == 03:30 UTC
    expect(toClickHouseDateTime("2026-05-14T09:00:00.000+05:30")).toBe("2026-05-14 03:30:00.000");
  });
});

describe("inboundSpanToRow — non-LLM span", () => {
  it("maps core fields and leaves LLM columns null", () => {
    const row = inboundSpanToRow(baseSpan({ type: "tool", name: "search" }), "proj_1");
    expect(row.project_id).toBe("proj_1");
    expect(row.type).toBe("tool");
    expect(row.name).toBe("search");
    expect(row.llm_model).toBeNull();
    expect(row.llm_provider).toBeNull();
    expect(row.prompt_tokens).toBeNull();
    expect(row.cost_usd).toBeNull();
    expect(row.start_time).toBe("2026-05-14 09:00:00.000");
    expect(row.parent_span_id).toBeNull();
  });

  it("JSON-encodes attributes and metadata; carries denormalized trace fields", () => {
    const row = inboundSpanToRow(
      baseSpan({
        attributes: { foo: "bar", n: 42 },
        user_id: "end-user-7",
        session_id: "sess-3",
        tags: ["prod", "checkout"],
        metadata: { region: "us-east" },
      }),
      "proj_1",
    );
    expect(JSON.parse(row.attributes)).toEqual({ foo: "bar", n: 42 });
    expect(JSON.parse(row.metadata)).toEqual({ region: "us-east" });
    expect(row.user_id).toBe("end-user-7");
    expect(row.session_id).toBe("sess-3");
    expect(row.tags).toEqual(["prod", "checkout"]);
  });

  it("empty metadata becomes an empty string, not 'null'", () => {
    const row = inboundSpanToRow(baseSpan(), "proj_1");
    expect(row.metadata).toBe("");
  });

  it("maps error info onto error_message / error_stack", () => {
    const row = inboundSpanToRow(
      baseSpan({ status: "error", error: { message: "boom", stack: "at x()" } }),
      "proj_1",
    );
    expect(row.status).toBe("error");
    expect(row.error_message).toBe("boom");
    expect(row.error_stack).toBe("at x()");
  });
});

describe("inboundSpanToRow — LLM span", () => {
  it("extracts hot-path LLM fields and computes cost from the pricing table", () => {
    const row = inboundSpanToRow(
      baseSpan({
        type: "llm",
        name: "chat.complete",
        attributes: {
          model: "gpt-4o",
          provider: "openai",
          input_messages: [{ role: "user", content: "hi" }],
          output_message: { role: "assistant", content: "hello" },
          prompt_tokens: 1000,
          completion_tokens: 500,
        },
      }),
      "proj_1",
    );
    expect(row.llm_model).toBe("gpt-4o");
    expect(row.llm_provider).toBe("openai");
    expect(row.prompt_tokens).toBe(1000);
    expect(row.completion_tokens).toBe(500);
    // gpt-4o: 1000*2.5/1e6 + 500*10/1e6 = 0.0075
    expect(row.cost_usd).toBeCloseTo(0.0075, 8);
  });

  it("prefers an SDK-provided cost_usd over recomputing", () => {
    const row = inboundSpanToRow(
      baseSpan({
        type: "llm",
        attributes: {
          model: "gpt-4o",
          provider: "openai",
          input_messages: [],
          prompt_tokens: 1000,
          completion_tokens: 500,
          cost_usd: 0.99,
        },
      }),
      "proj_1",
    );
    expect(row.cost_usd).toBe(0.99);
  });

  it("carries prompt_id and prompt_version when present", () => {
    const row = inboundSpanToRow(
      baseSpan({
        type: "llm",
        attributes: {
          model: "claude-sonnet-4-6",
          provider: "anthropic",
          input_messages: [],
          prompt_id: "summarize-thread",
          prompt_version: 3,
        },
      }),
      "proj_1",
    );
    expect(row.prompt_id).toBe("summarize-thread");
    expect(row.prompt_version).toBe(3);
  });

  it("degrades gracefully on a malformed llm span — null hot-path, raw attributes kept", () => {
    const row = inboundSpanToRow(
      baseSpan({
        type: "llm",
        attributes: { not: "a valid llm attributes object" },
      }),
      "proj_1",
    );
    expect(row.llm_model).toBeNull();
    expect(row.cost_usd).toBeNull();
    // No data loss — the raw bag is still stored.
    expect(JSON.parse(row.attributes)).toEqual({ not: "a valid llm attributes object" });
  });
});

describe("inboundSpanToEventRows", () => {
  it("flattens events with stable indices and JSON-encoded attributes", () => {
    const rows = inboundSpanToEventRows(
      baseSpan({
        events: [
          { time: "2026-05-14T09:00:00.010Z", name: "first-token" },
          {
            time: "2026-05-14T09:00:00.100Z",
            name: "tool-selected",
            attributes: { tool: "search" },
          },
        ],
      }),
      "proj_1",
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.event_index).toBe(0);
    expect(rows[0]?.name).toBe("first-token");
    expect(rows[0]?.attributes).toBe("");
    expect(rows[1]?.event_index).toBe(1);
    expect(JSON.parse(rows[1]?.attributes ?? "")).toEqual({ tool: "search" });
    expect(rows[1]?.span_id).toBe("01J0SPAN00000000000000001");
  });

  it("returns an empty array when there are no events", () => {
    expect(inboundSpanToEventRows(baseSpan(), "proj_1")).toEqual([]);
  });
});
