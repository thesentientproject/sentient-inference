import assert from "node:assert/strict";
import test from "node:test";
import {
  ApprovalRequiredError,
  GatewayError,
  fetchQuota,
  resumeAgentApproval,
  runAgentLoop,
} from "./gateway.ts";
import { DEFAULT_ACCENT, normalizeAccent } from "./theme.ts";

const originalFetch = globalThis.fetch;

function stubFetch(handler: (url: string, init: RequestInit) => Promise<Response>) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init || {})) as typeof fetch;
}

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

const pausePayload = {
  error: { code: "approval_required", type: "approval_required", message: "Tool requires approval" },
  run_id: "run_abc",
  approval: {
    id: "apr_1",
    tool: "file_write",
    risk: "consequential",
    args_preview: '{"path":"core/adapters.js"}',
    idempotency_key: "run_abc:step_1:tool_call_1",
    expires_at: "2026-12-26T18:00:00.000Z",
  },
};

test("runAgentLoop throws ApprovalRequiredError with full 409 payload", async () => {
  stubFetch(async () => new Response(JSON.stringify(pausePayload), { status: 409 }));
  await assert.rejects(
    () => runAgentLoop("http://127.0.0.1:8787/", "tok", { messages: [{ role: "user", content: "hi" }] }),
    (err: unknown) => {
      assert.ok(err instanceof ApprovalRequiredError);
      assert.equal(err.runId, "run_abc");
      assert.equal(err.approval.id, "apr_1");
      assert.equal(err.approval.tool, "file_write");
      assert.equal(err.approval.risk, "consequential");
      assert.equal(err.approval.args_preview, '{"path":"core/adapters.js"}');
      assert.equal(err.approval.expires_at, "2026-12-26T18:00:00.000Z");
      return true;
    },
  );
});

test("runAgentLoop ignores malformed 409 approval payloads", async () => {
  stubFetch(async () => new Response(JSON.stringify({ error: { code: "approval_required", message: "bad" }, run_id: "run_abc", approval: {} }), { status: 409 }));
  await assert.rejects(
    () => runAgentLoop("http://127.0.0.1:8787", "tok", { messages: [{ role: "user", content: "hi" }] }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err instanceof ApprovalRequiredError, false);
      return true;
    },
  );
});

test("resumeAgentApproval maps canonical approve response to web shape", async () => {
  let seenUrl = "";
  let seenBody: Record<string, unknown> = {};
  stubFetch(async (url, init) => {
    seenUrl = url;
    seenBody = JSON.parse(String(init.body));
    return new Response(JSON.stringify({
      choices: [{ index: 0, message: { role: "assistant", content: "done" }, finish_reason: "stop" }],
      gateway_tool_events: [
        { step: 1, tool: "web_fetch", ok: true, durationMs: 12 },
        { step: 2, tool: "file_write", ok: true, durationMs: 5 },
      ],
      gateway_steps: 2,
      gateway_provider: "groq",
      gateway_model: "llama",
    }), { status: 200 });
  });
  const res = await resumeAgentApproval(
    "http://127.0.0.1:8787",
    "tok",
    { runId: "run_abc", approvalId: "apr_1", decision: "approve", editedArgs: { path: "safe.txt" } },
  );
  assert.equal(seenUrl, "http://127.0.0.1:8787/v1/agent/approve");
  assert.deepEqual(seenBody, {
    run_id: "run_abc",
    approval_id: "apr_1",
    decision: "approve",
    edited_args: { path: "safe.txt" },
  });
  assert.equal(res.reply, "done");
  assert.equal(res.provider, "groq");
  assert.equal(res.model, "llama");
  assert.equal(res.steps, 2);
  assert.deepEqual(res.toolTrace, [
    { tool: "web_fetch", durationMs: 12, ok: true },
    { tool: "file_write", durationMs: 5, ok: true },
  ]);
});

test("resumeAgentApproval omits edited_args when absent and surfaces 410 expiry", async () => {
  let seenBody: Record<string, unknown> = {};
  stubFetch(async (_url, init) => {
    seenBody = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ error: { code: "approval_expired", message: "Approval window expired" } }), { status: 410 });
  });
  await assert.rejects(
    () => resumeAgentApproval("http://127.0.0.1:8787", "tok", { runId: "run_abc", approvalId: "apr_1", decision: "deny" }),
    (err: unknown) => {
      assert.ok(err instanceof GatewayError);
      assert.equal(err.code, "approval_expired");
      assert.equal(err.status, 410);
      assert.match(err.message, /Approval window expired/);
      return true;
    },
  );
  assert.equal("edited_args" in seenBody, false);
  assert.equal(seenBody.decision, "deny");
});

test("resumeAgentApproval throws ApprovalRequiredError on chained pause", async () => {
  const nextPause = {
    ...pausePayload,
    run_id: "run_abc",
    approval: { ...pausePayload.approval, id: "apr_2", tool: "exec" },
  };
  stubFetch(async () => new Response(JSON.stringify(nextPause), { status: 409 }));
  await assert.rejects(
    () => resumeAgentApproval("http://127.0.0.1:8787", "tok", { runId: "run_abc", approvalId: "apr_1", decision: "approve" }),
    (err: unknown) => {
      assert.ok(err instanceof ApprovalRequiredError);
      assert.equal(err.approval.id, "apr_2");
      assert.equal(err.approval.tool, "exec");
      return true;
    },
  );
});

test("resumeAgentApproval forwards AbortSignal and surfaces stale-claim errors", async () => {
  let seenSignal: AbortSignal | null | undefined;
  stubFetch(async (_url, init) => {
    seenSignal = init.signal;
    return new Response(JSON.stringify({ error: { code: "already_claimed", message: "Approval already claimed" } }), { status: 409 });
  });
  const controller = new AbortController();
  await assert.rejects(
    () => resumeAgentApproval("http://127.0.0.1:8787", "tok", { runId: "run_abc", approvalId: "apr_1", decision: "approve" }, controller.signal),
    /Approval already claimed/,
  );
  assert.equal(seenSignal, controller.signal);
});

test("fetchQuota sums capped group limits and reports null when no limits exist", async () => {
  stubFetch(async () => new Response(JSON.stringify({
    ok: true,
    groups: [
      { quotaLimit: 1000, quotaUsed: 280 },
      { quotaLimit: 800, quotaUsed: 1000 },
      { quotaLimit: null, quotaUsed: 50 },
    ],
  }), { status: 200 }));
  assert.deepEqual(await fetchQuota("http://127.0.0.1:8787", "tok"), { percent: 71, used: 1280, limit: 1800 });

  stubFetch(async () => new Response(JSON.stringify({ ok: true, groups: [{ quotaLimit: null, quotaUsed: 50 }] }), { status: 200 }));
  assert.deepEqual(await fetchQuota("http://127.0.0.1:8787", "tok"), { percent: null, used: null, limit: null });
});

test("normalizeAccent accepts valid hex pairs and rejects CSS injection", async () => {
  assert.deepEqual(normalizeAccent({ primary: "#ff00aa", secondary: "#00e5ff" }), { primary: "#ff00aa", secondary: "#00e5ff" });
  assert.deepEqual(normalizeAccent({ primary: "red; background:url(x)", secondary: "bad" }), DEFAULT_ACCENT);
  assert.deepEqual(normalizeAccent(null), DEFAULT_ACCENT);
});
