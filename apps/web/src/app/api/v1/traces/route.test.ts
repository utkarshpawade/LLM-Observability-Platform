// Route-level unit tests. We mock the auth helper and the BullMQ queue so the
// test runs without docker. The integration smoke (PR 6) exercises the real
// path end-to-end against running infra.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InboundSpan } from "@lensight/shared";

// Static ULIDs — avoid adding ulidx as a test dep just to mint IDs.
let idCounter = 0;
const fakeId = (): string => `01J${(idCounter++).toString(36).padStart(23, "0").toUpperCase()}`;

const authenticateApiKey = vi.fn();
vi.mock("@/lib/auth", () => ({
  authenticateApiKey: (...args: unknown[]) => authenticateApiKey(...args),
}));

const queueAdd = vi.fn();
vi.mock("@lensight/db", () => ({
  queue: {
    getIngestQueue: () => ({ add: queueAdd }),
  },
}));

// Imported AFTER vi.mock so the module sees the mocks.
const { POST, GET } = await import("./route.js");

function makeSpan(overrides: Partial<InboundSpan> = {}): InboundSpan {
  const now = new Date();
  const end = new Date(now.getTime() + 50);
  return {
    trace_id: fakeId(),
    span_id: fakeId(),
    name: "test.span",
    type: "function",
    start_time: now.toISOString(),
    end_time: end.toISOString(),
    status: "ok",
    attributes: {},
    events: [],
    ...overrides,
  };
}

function makeRequest(body: unknown, authHeader: string | null = "Bearer abc"): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (authHeader !== null) headers.authorization = authHeader;
  return new Request("http://localhost/api/v1/traces", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  authenticateApiKey.mockReset();
  queueAdd.mockReset();
});

describe("POST /api/v1/traces", () => {
  it("returns 401 when the Authorization header is missing", async () => {
    authenticateApiKey.mockResolvedValueOnce({
      ok: false,
      status: 401,
      reason: "missing_authorization",
    });
    const res = await POST(makeRequest({ spans: [makeSpan()] }, null) as never);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "missing_authorization" });
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it("returns 401 when the API key does not match", async () => {
    authenticateApiKey.mockResolvedValueOnce({
      ok: false,
      status: 401,
      reason: "invalid_token",
    });
    const res = await POST(makeRequest({ spans: [makeSpan()] }) as never);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("invalid_token");
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it("returns 400 when the body is not JSON", async () => {
    authenticateApiKey.mockResolvedValueOnce({
      ok: true,
      projectId: "p1",
      apiKeyId: "k1",
    });
    const res = await POST(makeRequest("not-json-at-all") as never);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_json");
  });

  it("returns 400 when zod rejects the payload (missing spans)", async () => {
    authenticateApiKey.mockResolvedValueOnce({
      ok: true,
      projectId: "p1",
      apiKeyId: "k1",
    });
    const res = await POST(makeRequest({}) as never);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; issues: unknown[] };
    expect(body.error).toBe("invalid_payload");
    expect(Array.isArray(body.issues)).toBe(true);
  });

  it("returns 400 when a span has an invalid type", async () => {
    authenticateApiKey.mockResolvedValueOnce({
      ok: true,
      projectId: "p1",
      apiKeyId: "k1",
    });
    const bad = { ...makeSpan(), type: "not-a-real-type" };
    const res = await POST(makeRequest({ spans: [bad] }) as never);
    expect(res.status).toBe(400);
  });

  it("returns 202 and enqueues on success", async () => {
    authenticateApiKey.mockResolvedValueOnce({
      ok: true,
      projectId: "proj_abc",
      apiKeyId: "key_abc",
    });
    queueAdd.mockResolvedValueOnce({ id: "job_1" });
    const spans = [makeSpan(), makeSpan({ type: "llm", name: "llm.complete" })];
    const res = await POST(makeRequest({ spans }) as never);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ received: 2, project_id: "proj_abc" });
    expect(queueAdd).toHaveBeenCalledTimes(1);
    const [jobName, payload] = queueAdd.mock.calls[0] ?? [];
    expect(jobName).toBe("ingest");
    expect((payload as { projectId: string }).projectId).toBe("proj_abc");
    expect((payload as { spans: InboundSpan[] }).spans).toHaveLength(2);
  });

  it("server-side projectId always wins (client field is ignored by schema)", async () => {
    authenticateApiKey.mockResolvedValueOnce({
      ok: true,
      projectId: "real_project",
      apiKeyId: "key_abc",
    });
    queueAdd.mockResolvedValueOnce({ id: "job_2" });
    // Even if a client crafted a body with project_id, the route doesn't
    // forward it — the job payload is built from auth.projectId.
    const res = await POST(
      makeRequest({
        project_id: "tampered_project",
        spans: [makeSpan()],
      }) as never,
    );
    expect(res.status).toBe(202);
    const [, payload] = queueAdd.mock.calls[0] ?? [];
    expect((payload as { projectId: string }).projectId).toBe("real_project");
  });
});

describe("GET /api/v1/traces", () => {
  it("returns 405 with a self-documenting body", async () => {
    const res = GET();
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
    expect((await res.json()).method).toBe("POST");
  });
});
