import assert from "node:assert/strict";
import test from "node:test";
import {
  ApprovalRequiredError,
  resumeAgentApproval,
  runAgentLoop,
} from "./gateway.ts";

const originalFetch = globalThis.fetch;

function stubFetch(handler: (url: string, init: RequestInit) => Promise<Response>) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init || {})) as typeof fetch;
}

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("runAgentLoop throws ApprovalRequiredError with full 409 payload", async () => {
  const payload = {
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
  stubFetch(async () => new Response(JSON.stringify(payload), { status: 409 }));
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

test("resumeAgentApproval posts decision and optional edited_args to /v1/agent/approve", async () => {
  let seenUrl = "";
  let seenBody: Record<string, unknown> = {};
  stubFetch(async (url, init) => {
    seenUrl = url;
    seenBody = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ reply: "done", steps: 2, toolTrace: [{ tool: "file_write", durationMs: 5 }] }), { status: 200 });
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
  assert.equal(res.toolTrace?.length, 1);
});

test("resumeAgentApproval omits edited_args when absent and surfaces 410 expiry", async () => {
  let seenBody: Record<string, unknown> = {};
  stubFetch(async (_url, init) => {
    seenBody = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ error: { code: "approval_expired", message: "Approval window expired" } }), { status: 410 });
  });
  await assert.rejects(
    () => resumeAgentApproval("http://127.0.0.1:8787", "tok", { runId: "run_abc", approvalId: "apr_1", decision: "deny" }),
    /Approval window expired/,
  );
  assert.equal("edited_args" in seenBody, false);
  assert.equal(seenBody.decision, "deny");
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
