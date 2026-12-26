# Agent Approval & Resume (Phase 2 Design)

Date: 2026-12-26
Status: Approved (2026-12-26, by user)
Builds on: `2026-12-25-unified-agent-runtime-design.md`

## Goal

Add safe human-in-the-loop approval for mutating agent actions (file writes/edits/deletes/moves, store writes/deletes, exec, consequential MCP tools) without replaying side effects or coupling the core runtime to D1/SOUL plans.

## Current state (code)

- Phase 1 core runtime (`gateway/src/core/agent-runtime.js`) is read-only. Mutating built-ins and consequential MCP tools are withheld/denied and return recoverable tool-result errors; there is no pause.
- Legacy agent runtime (`gateway/src/core/agent.js`) already contains a SOUL plan approval gate for Level-3 steps (`awaiting_approval` / `decideSoulPlanApproval`, D1 `soul_plans`/`soul_audit`, then `runSoulPlanExecution` resumes). It is plan/D1-scoped, not a per-tool pause for the core `/v1/agent` loop.
- Worker state is KV-backed (`env.GATEWAY_KV`, `src/state.js` store); local mode also has workspace files. Update apply already uses a lock/audit pattern (`src/core/update-apply.js`).

## Approaches considered

### A. Pause + KV snapshot + single-claim resume (recommended)

When a mutating tool would run, freeze the run and return `409 approval_required`. A separate approve/deny endpoint claims the snapshot once and resumes.

Why: satisfies the phase-1 design constraints (per-tool/per-skill/per-connector policy, explicit idempotency keys, stored partial-run state) with no D1 dependency and no automatic replay.

### B. Pre-declared policy allowlist only

Client sends `approval_policy` (`allow`/`deny` per tool/risk); non-allowed mutations are denied, no interactive pause.

Why not default: simple, but no human confirmation/edit of a specific action and no mid-run approval UX. Useful as a sub-mode of A.

### C. Reuse SOUL plan approval

Route mutating core-agent actions through SOUL DAG/D1 approval.

Why not: couples `/v1/agent` to SOUL plan schema/D1, inherits admin/Level-3 semantics, and makes non-D1 runtimes awkward.

## Recommended design (A)

### Policy (evaluated before execution)

Policy precedence (most specific wins): request override (only for admin-trusted callers) > skill policy > MCP/tool registry policy > runtime default. Default remains `deny` for mutating tools.

Decision per tool call:
- `allow` — execute (only for explicitly allowed read-safe/reversible cases configured by policy; never blanket allow-all).
- `deny` — return recoverable tool-result error (current phase-1 behavior).
- `ask` — pause for approval.

`consequential` MCP tools and built-in mutating tools default to `ask` only when phase 2 is enabled for the route/client; otherwise `deny` (phase-1 default preserved by flag).

### Pause payload

On `ask`, runtime stores a snapshot and returns:
```json
{
  "error": { "code": "approval_required", "message": "..." },
  "run_id": "run_...",
  "approval": {
    "id": "apr_...",
    "tool": "file_write",
    "risk": "consequential",
    "args": { "...": "..." },
    "args_preview": "...redacted/capped...",
    "idempotency_key": "run_...:step_...:tool_call_...",
    "expires_at": "..."
  },
  "gateway_tool_events": [/* events so far */],
  "gateway_attempts": [/* attempts so far */]
}
```
HTTP `409`.

### Snapshot (KV)

Key: `agent_run:{run_id}` (TTL, default 15 min, cap 30 min). Value contains:
- status: `awaiting_approval | running | completed | failed | expired | cancelled`
- request identity (no secrets): model/skill/mcp ids, limits, client format, readOnly=false phase-2 mode
- working messages (including tool results already appended) and pending tool call
- counters: `steps`, `toolCalls`, `deadlineAt`
- `gateway_tool_events`, `gateway_attempts`
- pending approval record: id, tool, risk, args (capped/redacted for display), idempotency key, decision
- pending call args kept server-side so approved execution performs the exact approved action (never returned in responses or audit)
- result claim marker for the idempotency key

All client-facing approval payloads, public run views, and audit entries redact args with the existing secret-redaction rules and are size-capped. Env tokens are never stored in snapshots; the private KV snapshot is TTL-bounded.

### Resume endpoint

`POST /v1/agent/approve`
```json
{ "run_id": "run_...", "approval_id": "apr_...", "decision": "approve|deny", "edited_args": { } }
```

Behavior:
- Auth required (same admin/gateway auth as agent route).
- Atomically claim the pending approval (`awaiting_approval` -> `running`); second claim returns current state (idempotent).
- If `deny`: append a tool-result error (`approval_denied`) and continue the loop; the model may answer without the mutation.
- If `approve`: execute the tool once using the stored idempotency key. Before execution, write a `tool_execution:{idempotency_key}` marker (`started`); on completion store the tool result (`completed`). A repeated approve/resume returns the stored result instead of re-executing.
- `edited_args` allowed only for the same tool name/schema and revalidated by policy/risk checks.
- Continue the agent loop until final answer, next approval, timeout, or cap. Return normal agent response shape with accumulated trace.

Optional: `GET /v1/agent/runs/{run_id}` for client polling/recovery (admin-only).

### Idempotency & failover rules

- Tool side effects are never retried automatically. Unknown outcome (timeout after execution started, lost response) => tool result `unknown_outcome`, run fails closed (no auto-resume, no re-exec).
- Provider failover reruns only the model call; appended tool results (including approved tool results) are preserved.
- Resume after worker restart is supported only from the KV snapshot; missing run returns `404 run_not_found`, expired snapshot/approval returns `410 approval_expired`.
- Mutating MCP tools use the same internal `started`/`completed` marker around the single call. MCP has no standard idempotency-key field, so a timeout or lost response after `started` is an unknown outcome that fails closed and is never retried; only explicit `allow` may skip human approval, and it still never auto-retries.

### Limits / safety

- Snapshot size cap (e.g. 256 KB serialized); oversize => fail with `approval_state_too_large` (no partial mutation).
- Approval TTL (default 10 min). Expired approvals mark run `expired`.
- Single pending approval per run.
- Audit log event for requested/approved/denied/expired/executed/unknown_outcome.
- Keep phase-1 read-only as default; phase 2 mutating mode gated by `AGENT_MUTATIONS=disabled|ask|allow` (default `disabled`).

### Client migration

- Web/Android: on `409 approval_required`, render pending action (tool, risk, redacted args) and call `/v1/agent/approve`.
- Channels: remain on legacy behavior until explicitly migrated; no unsolicited approval prompts in unattended channels unless a policy allows.
- `/v1/chat/completions` remains non-agent.

## Testing (additions to phase-1 suite)

- Mutating tool pauses with 409 and snapshot; no side effect before approval.
- Approve executes once; repeated approve returns same result (idempotency).
- Deny returns recoverable tool error and run continues.
- Edited args revalidated; tool mismatch rejected.
- Snapshot expiry => 410; missing run => 404; wrong approval id => 409.
- Unknown-outcome tool is not retried/replayed.
- Provider failover after approval preserves tool result.
- Policy precedence (request/skill/MCP/default) and `consequential` default.
- Secret redaction and snapshot size cap.

## Rollout

1. Ship behind `AGENT_MUTATIONS=disabled` (default).
2. Enable `ask` for web Studio only; keep Android/channels denied.
3. Add Android approval UI; then evaluate channels (likely keep deny/allow-policy only).

## Open question

For unattended channels (Telegram/Discord/webhook), should mutating tools ever pause for approval, or should channels be limited to `deny`/pre-approved policy only?
