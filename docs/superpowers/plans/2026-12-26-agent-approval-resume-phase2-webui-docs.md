# Phase 2 (Agent Approval & Resume) — Web UI & Docs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the Phase 2 human-in-the-loop approval flow on the Web Studio side: render a pending action (tool, risk, redacted args) when `/v1/agent/run` returns `409 approval_required`, let the user Approve/Deny via `/v1/agent/approve`, and resume the run; document the Phase 2 contract in README. Backend runtime is already implemented and tested on `main`.

**Architecture:** The backend already pauses mutating tools and returns a `409 approval_required` payload (`run_id`, `approval`, accumulated trace). The web client currently treats any non-200 as a thrown error, so a 409 aborts the run. We add a `resumeAgentApproval` client, capture the pending approval into component state, render an inline approval card, and on decision call approve with `decision: approve|deny` (plus optional `edited_args`), then resume the loop and append the final reply/trace. No new dependencies; keep the existing `useAgent` path and `AbortController`.

**Tech Stack:** React 18 + TypeScript (Vite), existing `gateway.ts` fetch helpers, lucide-react icons, Tailwind utility classes. No new npm deps.

**Spec:** `docs/superpowers/specs/2026-12-26-agent-approval-resume-design.md` (status: Approved)

## Global Constraints

- No new npm dependencies.
- Phase-1 read-only stays default: `AGENT_MUTATIONS=disabled`; web enables `ask` only when backend is configured for it. Client must not assume mutation capability; handle `409 approval_required` defensively.
- Never log/store secrets: approval args are redacted server-side; client displays only the redacted `args_preview`/`approval.args` already returned.
- `edited_args` is optional and only sent when the user actually edits; otherwise omit.
- AbortController signal must cancel in-flight approve requests.
- Web `tsc --noEmit` and `vite build` must pass; gateway tests unchanged (no backend changes in this plan).

## Review Focus

1. **Approval payload shape drift** — client assumes `error.code === 'approval_required'` and `run_id`/`approval` fields; server may return `approval_required` with a different nesting. Tests must pin the exact shape from the spec.
2. **Double-submit / stale approval** — user clicks Approve twice or after expiry; second call must surface `410 approval_expired`/`409 already_claimed`, not crash the UI.
3. **Abort during approve** — if the user cancels mid-approve, the in-flight fetch must abort cleanly and state reset to idle (not stuck "approving").
4. **Edited args revalidation** — client-side edited args must be revalidated by the server; client must not bypass schema checks. If server rejects, show error and keep pending state.
5. **Trace accumulation** — resumed run's `toolTrace` must be appended to the existing message, not replace the pre-approval trace.

---

### Task 1: Web Studio approval UI

**Files:**
- Modify: `web/src/lib/gateway.ts` (add `resumeAgentApproval`)
- Modify: `web/src/App.tsx` (pending approval state, UI card, approve/deny handlers)
- Test: `web/src/lib/gateway.test.ts` (new — or extend existing if present)

**Interfaces:**
- Consumes: `runAgentLoop` (existing, returns `{ reply?, provider?, model?, steps?, toolTrace? }` or throws on non-200); backend `409` payload shape from spec: `{ error: { code: 'approval_required', message }, run_id, approval: { id, tool, risk, args, args_preview, idempotency_key, expires_at }, gateway_tool_events?, gateway_attempts? }`.
- Produces: `resumeAgentApproval(baseUrl, token, { runId, approvalId, decision, editedArgs? }, signal?)` → `{ reply?, provider?, model?, steps?, toolTrace?, status? }` or throws on non-2xx; `pendingApproval` state type `{ runId, approvalId, tool, risk, argsPreview, expiresAt }`.

- [ ] **Step 1: Add `resumeAgentApproval` to gateway.ts**

Add after `runAgentLoop`:

```ts
export async function resumeAgentApproval(
  baseUrl: string,
  token: string,
  payload: {
    runId: string;
    approvalId: string;
    decision: "approve" | "deny";
    editedArgs?: Record<string, unknown>;
  },
  signal?: AbortSignal,
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/agent/approve`, {
    method: "POST",
    headers: authHeaders(token),
    signal,
    body: JSON.stringify({
      run_id: payload.runId,
      approval_id: payload.approvalId,
      decision: payload.decision,
      ...(payload.editedArgs ? { edited_args: payload.editedArgs } : {}),
    }),
  });
  const j = await res.json();
  if (!res.ok) {
    throw new Error(j?.error?.message || `HTTP ${res.status}`);
  }
  return j as {
    reply?: string;
    provider?: string;
    model?: string;
    steps?: number;
    toolTrace?: Array<{ tool: string; durationMs?: number }>;
    status?: string;
  };
}
```

- [ ] **Step 2: Update `runAgentLoop` to surface 409 instead of throwing**

Change the error path so callers can detect approval:

```ts
const j = await res.json();
if (res.status === 409 && j?.error?.code === "approval_required") {
  return { __approval: true, ...j } as unknown as ReturnType<typeof runAgentLoop> & { __approval: true };
}
if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
```

(Alternatively, throw a typed `ApprovalRequiredError` carrying the payload; either is fine as long as App.tsx can extract `run_id`/`approval`. Pick the thrown-error variant for consistency with the existing call site — see Step 3.)

- [ ] **Step 3: In App.tsx, wrap the `runAgentLoop` call in try/catch and capture pending approval**

Replace the `if (useAgent)` block:

```ts
if (useAgent) {
  try {
    const res = await runAgentLoop(baseUrl, token, { skill: activeChat.skill, useMcps: activeChat.activeMcps, messages: apiMessages }, controller.signal);
    // ... existing updateChat with reply/trace ...
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // detect approval_required payload if runAgentLoop threw a structured error
    const payload = (e as { approval?: unknown })?.approval;
    if (payload && typeof payload === "object" && "run_id" in (payload as Record<string, unknown>)) {
      const p = payload as { run_id: string; approval: { id: string; tool: string; risk: string; args_preview?: string; expires_at?: string } };
      setPendingApproval({ runId: p.run_id, approvalId: p.approval.id, tool: p.approval.tool, risk: p.approval.risk, argsPreview: p.approval.args_preview, expiresAt: p.approval.expires_at });
      setIsStreaming(false);
      return;
    }
    // ... existing error handling ...
  }
}
```

(If Step 2 chose the return-value variant, adjust the branch to check `res.__approval`.)

- [ ] **Step 4: Add `pendingApproval` state + Approve/Deny handlers**

State:
```ts
const [pendingApproval, setPendingApproval] = useState<{ runId: string; approvalId: string; tool: string; risk: string; argsPreview?: string; expiresAt?: string; approving?: boolean } | null>(null);
```

Approve handler:
```ts
const handleApprove = async (editedArgs?: Record<string, unknown>) => {
  if (!pendingApproval) return;
  setPendingApproval((p) => p ? { ...p, approving: true } : p);
  const controller = new AbortController();
  abortRef.current = controller;
  try {
    const res = await resumeAgentApproval(baseUrl, token, { runId: pendingApproval.runId, approvalId: pendingApproval.approvalId, decision: "approve", editedArgs }, controller.signal);
    updateChat(cid, (c) => ({ ...c, messages: c.messages.map((m) => m.id === aMsgId ? { ...m, content: res.reply || m.content, toolTrace: [...(m.toolTrace || []), ...(res.toolTrace || [])], meta: `${res.provider || "agent"} / ${res.model || "auto"}` } : m) }));
    setPendingApproval(null);
  } catch (e) {
    // show error, keep pending state
    setError(e instanceof Error ? e.message : String(e));
  } finally {
    setPendingApproval((p) => p ? { ...p, approving: false } : p);
  }
};
```

Deny handler calls `resumeAgentApproval(..., decision: "deny")` and continues (model answers without mutation); same shape.

- [ ] **Step 5: Render approval card in the chat pane**

Below the assistant message, when `pendingApproval` is set, render a card:
- Header: "Approval required" (amber)
- Tool name + risk badge
- Redacted args preview in a `<pre>` block
- Expiry countdown (optional)
- Buttons: Approve (teal), Deny (red), Edit args (opens a textarea → sends `editedArgs`), View diff (if applicable)
- Disabled while `approving`

- [ ] **Step 6: Typecheck + build**

Run: `cd web && npx tsc --noEmit && npx vite build`
Expected: 0 errors, build success.

- [ ] **Step 7: Commit**

```bash
git add web/src/lib/gateway.ts web/src/App.tsx
git commit -m "web: Phase 2 pending-approval UI and resumeAgentApproval client"
```

---

### Task 2: README Phase 2 section

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: Phase 2 contract from spec (AGENT_MUTATIONS, /v1/agent/approve, /v1/agent/runs/{id}, redaction, idempotency, fail-closed).
- Produces: documentation section; no code.

- [ ] **Step 1: Add "Phase 2 — Agent Approval & Resume" section to README**

After the existing Phase 1 read-only description (around the line "There is no approval/resume flow in phase 1."), add:

```markdown
### Phase 2 — Agent Approval & Resume

Phase 2 adds human-in-the-loop approval for mutating agent actions, gated by `AGENT_MUTATIONS` (default `disabled`):

- `AGENT_MUTATIONS=disabled` — phase-1 read-only behavior (default). Mutating built-ins and consequential MCP tools are withheld/denied.
- `AGENT_MUTATIONS=ask` — mutating tools pause with `409 approval_required`; the client calls `POST /v1/agent/approve` to approve/deny/edit; the run resumes from the stored snapshot. Android and unattended channels remain read-only.
- `AGENT_MUTATIONS=allow` — explicitly allowed tools execute without a prompt (never blanket allow-all; policy precedence: request override > skill > MCP/tool registry > runtime default).

Endpoints:
- `POST /v1/agent` — may return `409 approval_required` with `run_id`, `approval` (tool, risk, redacted args, idempotency key, expiry).
- `POST /v1/agent/approve` — `{ run_id, approval_id, decision: approve|deny, edited_args? }`. Atomically claims the pending approval; executes the tool once using the stored idempotency key; repeated approve returns the stored result.
- `GET /v1/agent/runs/{run_id}` — public (redacted) run view for recovery/polling.

Safety rules:
- Tool side effects are never retried automatically. Unknown outcome (timeout after `started`) → `unknown_outcome`, run fails closed, no replay.
- Provider failover reruns only the model call; approved tool results are preserved.
- Snapshot size cap 256 KB (`approval_state_too_large` on overflow); approval TTL default 10 min (max 30 min) → `410 approval_expired`; missing run → `404 run_not_found`; wrong approval id → `409 approval_mismatch`.
- All client-facing payloads, public run views, and audit entries redact args with the existing secret-redaction rules; env tokens are never stored in snapshots.
- Imported skills (`trustSource === 'imported'`) cannot grant `allow`; downgraded to `ask`.
- Invalid `AGENT_MUTATIONS` values fall back to `disabled`.
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: Phase 2 agent approval & resume section"
```

---

## Verification

After both tasks:
- `cd gateway && npm test` → 93/93 (unchanged, no backend changes)
- `cd web && npx tsc --noEmit` → 0
- `cd web && npx vite build` → success
- `node scripts/bundle.mjs --check && node scripts/setup.mjs --check && node scripts/sync-openapi.mjs --check` → pass

## Execution Handoff

Plan saved to `docs/superpowers/plans/2026-12-26-agent-approval-resume-phase2-webui-docs.md`. Please review the plan. Does it capture what you want?

Which execution approach would you prefer?
- **Subagent-driven** — fresh subagent per task + review; most thorough.
- **Native** — I implement every task myself in this session, then one fresh reviewer on the most capable model checks the whole branch. Cheapest/fastest.

For this plan I recommend **Native**, because the two tasks are small, interface-dependent (App.tsx depends on gateway.ts signatures), and a shipped mistake in the approval UI is recoverable. Does the plan capture what you want, and which approach should we use?