# Agent Approval & Resume (Phase 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add pause/approve/deny/resume for mutating agent tools behind `AGENT_MUTATIONS` (default `disabled`), using KV snapshots, explicit idempotency markers, and a single-claim approval endpoint.

**Architecture:** Phase 2 keeps the phase-1 read-only runtime as the default. A new policy module resolves per-tool decisions from request/skill/MCP/default sources; a new KV run-store persists paused runs and tool execution markers; `agent-runtime.js` pauses with HTTP 409 and resumes through `resumeAgentRuntime`. Worker routes mount `/v1/agent/approve` and `/v1/agent/runs/{id}`; web Studio consumes `/v1/agent` and renders approval actions. Android and channels stay on the read-only `/v1/agent/run` path.

**Tech Stack:** Cloudflare Worker ESM + Workers KV, Node test harness (no new dependencies), React/TypeScript web Studio, OpenAPI JSON.

**Spec:** `docs/superpowers/specs/2026-12-26-agent-approval-resume-design.md`

## Global Constraints

- Phase-1 read-only behavior remains the default: `AGENT_MUTATIONS=disabled` (default) withholds/denies all mutating tools, and `/v1/agent/run` stays read-only.
- `AGENT_MUTATIONS` accepts only `disabled | ask | allow`; invalid values fall back to `disabled`.
- `AGENT_MUTATIONS=allow` never blanket-allows: only tools in `AGENT_MUTATION_ALLOWLIST` are auto-allowed; other consequential tools use `ask`. `*` is ignored.
- Imported skills (`trustSource === 'imported'`) cannot grant `allow` for consequential tools; their policy is downgraded to `ask`.
- No automatic tool retries. A started marker without a completed result is an unknown-outcome failure (`502 tool_outcome_unknown`) and is never re-executed.
- Provider failover only re-runs the model call; appended tool results are preserved.
- Snapshot size cap is 256 KiB serialized; approval TTL default 600s (cap 1800s); run snapshot TTL default 900s (cap 1800s).
- All non-read MCP tools (`riskLevel` `reversible` or `consequential`) are treated as consequential for phase-2 policy.
- Client-facing approval payloads, public run views, and audit entries redact pending args with `scrubText` and cap size. The private KV snapshot retains the pending call args needed to execute the approved action exactly once; env tokens are never stored in snapshots, and snapshot TTL bounds retention.
- No new npm dependencies. Tests run offline with fake providers/KV.

## Review Focus

1. **Concurrent approve/deny for one approval** — a second request must not execute the mutation twice. KV has no compare-and-swap; the store writes a claim id, re-reads it, and relies on the execution idempotency marker. Test sequential replay in Task 2/3; add a `shortcut:` comment and upgrade to D1/Durable Object before exposing `ask` to multi-isolate untrusted traffic.
2. **Secret-bearing tool arguments** (e.g. `file_write` content containing an API key) — the 409 payload, public run view, and audit entries show redacted args; the private KV snapshot keeps the raw pending args so approved execution writes the intended content, not `[REDACTED_...]`.
3. **Expiry while paused** — approving after approval TTL or snapshot expiry returns `410 approval_expired` and performs no side effect.
4. **Worker crash after `started` marker** — repeated approve returns `502 tool_outcome_unknown` and does not re-run the tool. A mutating tool that throws/errors after `started` is also fail-closed `tool_outcome_unknown`; schema/validation errors are rejected before the marker.
5. **Edited args tampering** — unknown fields, missing required fields, wrong types, or a different/missing tool return `400 invalid_edited_args` before execution.
6. **Provider failure after approval** — approved tool execution is not repeated and its appended tool result remains in the resumed model request.

---

### Task 1: Mutation policy and risk classification

**Files:**
- Create: `gateway/src/core/agent-approval.js`
- Modify: `gateway/src/core/agent-tools.js`
- Modify: `gateway/src/skills.js`
- Test: `gateway/scripts/test-agent-runtime.mjs`

**Interfaces:**
- Consumes: `READ_ONLY_AGENT_TOOL_NAMES` from `agent-tools.js`; `scrubText` is not needed here.
- Produces:
  - `agentToolRisk(name): 'read' | 'consequential'` in `agent-tools.js`; MCP tools use `riskLevel === 'read' ? 'read' : 'consequential'`.
  - `normalizeApprovalPolicy(raw): Record<string, 'allow'|'deny'|'ask'>` in `agent-approval.js`.
  - `agentMutationMode(env): 'disabled'|'ask'|'allow'`.
  - `resolveMutationDecision({ toolName, risk, env, skill?, mcp?, mcpToolName?, requestPolicy?, trustedRequest? }): { decision, source }` with precedence request (trusted only) > skill > MCP policy > runtime default.
  - `validateEditedArgs(schema, args): { ok: true } | { ok: false, error }`; supports object properties, `required`, `additionalProperties`, and string/number/integer/boolean/array/object types (plus `items` for arrays and finite-number checks).
  - Skill and MCP objects accept optional `approvalPolicy`; `saveSkill` caps imported skills' `allow` to `ask`; `saveRemoteMcp` stores normalized `approvalPolicy`.
  - `agent-runtime.js` control fields include `approval_policy` and `approvalPolicy` so they never reach model requests.

- [ ] **Step 1: Write the failing tests**

Append to `gateway/scripts/test-agent-runtime.mjs`:

```js
import {
  agentToolRisk,
  normalizeApprovalPolicy,
  agentMutationMode,
  resolveMutationDecision,
  validateEditedArgs
} from '../src/core/agent-approval.js';
import { AGENT_TOOL_DEFINITIONS } from '../src/core/agent-tools.js';

ok('file_write is consequential', agentToolRisk('file_write') === 'consequential');
ok('web_search is read', agentToolRisk('web_search') === 'read');
ok('default mode is disabled', agentMutationMode({}) === 'disabled');
ok('invalid mode falls back disabled', agentMutationMode({ AGENT_MUTATIONS: 'yolo' }) === 'disabled');
ok('request policy beats skill/mcp/default', resolveMutationDecision({
  toolName: 'file_write', risk: 'consequential',
  env: { AGENT_MUTATIONS: 'ask' },
  skill: { approvalPolicy: { file_write: 'deny' } },
  requestPolicy: { file_write: 'allow' }, trustedRequest: true
}).decision === 'allow');
ok('untrusted request policy is ignored', resolveMutationDecision({
  toolName: 'file_write', risk: 'consequential',
  env: { AGENT_MUTATIONS: 'ask' },
  requestPolicy: { file_write: 'allow' }, trustedRequest: false
}).decision === 'ask');
ok('ask mode defaults consequential to ask', resolveMutationDecision({
  toolName: 'file_write', risk: 'consequential', env: { AGENT_MUTATIONS: 'ask' }
}).decision === 'ask');
ok('allow mode requires allowlist', resolveMutationDecision({
  toolName: 'file_write', risk: 'consequential',
  env: { AGENT_MUTATIONS: 'allow', AGENT_MUTATION_ALLOWLIST: 'store_put' }
}).decision === 'ask');
ok('allow mode allows allowlisted', resolveMutationDecision({
  toolName: 'store_put', risk: 'consequential',
  env: { AGENT_MUTATIONS: 'allow', AGENT_MUTATION_ALLOWLIST: 'store_put' }
}).decision === 'allow');
ok('star allowlist ignored', resolveMutationDecision({
  toolName: 'file_write', risk: 'consequential',
  env: { AGENT_MUTATIONS: 'allow', AGENT_MUTATION_ALLOWLIST: '*' }
}).decision === 'ask');
await saveSkill(fakeEnv, {
  id: 'imported-allow', name: 'Imported', systemPrompt: 'x',
  trustSource: 'imported', approvalPolicy: { file_write: 'allow' }
});
ok('imported skill cannot grant allow', getSkill('imported-allow').approvalPolicy.file_write === 'ask');
ok('edited args valid', validateEditedArgs(
  AGENT_TOOL_DEFINITIONS.find(t => t.function.name === 'file_write').function.parameters,
  { path: 'a.txt', content: 'hi' }
).ok === true);
ok('edited args reject extra key', validateEditedArgs(
  AGENT_TOOL_DEFINITIONS.find(t => t.function.name === 'file_write').function.parameters,
  { path: 'a.txt', content: 'hi', extra: 1 }
).ok === false);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd gateway && node scripts/test-agent-runtime.mjs`
Expected: FAIL with missing module/functions.

- [ ] **Step 3: Implement policy/risk/validation helpers**

In `agent-tools.js` export `agentToolRisk(name)`. In `agent-approval.js` implement the interfaces above; `normalizeApprovalPolicy` drops unknown values, caps at 100 entries, and returns a plain object. In `skills.js`, include normalized `approvalPolicy` in `saveSkill` (downgrade `allow` to `ask` when `trustSource === 'imported'`), `normalizeSkillManifest`, and version snapshots; in `saveRemoteMcp`/`sanitizeMcpPublic` include normalized `approvalPolicy`. `resolveMutationDecision` returns `{ decision: 'allow', source: 'read' }` for read-risk tools; MCP policy lookup uses `mcp.approvalPolicy?.[mcpToolName || toolName]`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd gateway && node scripts/test-agent-runtime.mjs`
Expected: all assertions pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/core/agent-approval.js gateway/src/core/agent-tools.js gateway/src/skills.js gateway/scripts/test-agent-runtime.mjs
git commit -m "feat(agent): add mutation policy resolution"
```

---

### Task 2: KV run snapshots and execution markers

**Files:**
- Create: `gateway/src/core/agent-runs.js`
- Test: `gateway/scripts/test-agent-runtime.mjs`

**Interfaces:**
- Consumes: `scrubText` from `../guardrails.js`.
- Produces:
  - `createRunId(now?) -> string` (`run_<base36>_<rand>`), `createApprovalId(now?) -> string` (`apr_<base36>_<rand>`).
  - `runTtlSeconds(env) -> number`, `approvalTtlSeconds(env) -> number`.
  - `scrubApprovalArgs(args) -> { args, argsPreview }`: for client display only; recursively runs `scrubText` on strings, caps JSON at 16 KiB and preview at 1000 chars.
  - `saveRunSnapshot(env, snapshot, { ttlSeconds?, now? } = {}) -> Promise<void>`, `loadRunSnapshot(env, runId, { now? } = {}) -> Promise<object|null>`, `deleteRunSnapshot(env, runId)`. Missing key returns `null`; an existing snapshot whose `expiresAt <= now` is returned with `status: 'expired'` (KV TTL clears it; do not confuse it with a missing run).
  - `claimApproval(env, { runId, approvalId, decision, claimId, now? }) -> Promise<{ ok, code?, snapshot? }>`; codes `run_not_found`, `approval_expired`, `already_finished`, `in_progress`, `approval_mismatch`, `approval_already_decided`, `invalid_state`.
  - `getExecutionMarker(env, key, { now? } = {})`, `putExecutionMarker(env, key, value, { ttlSeconds?, now? } = {})`.
  - `publicRunView(snapshot)` returning run id/status/timestamps/approval summary/trace; no working messages, raw args, or `argsPreview` (summary has tool/risk/expiresAt only).
  - KV keys: `agent_run:${runId}`, `agent_exec:${idempotencyKey}`. Snapshot byte cap 262144 throws error with `.code = 'approval_state_too_large'`; missing `env.GATEWAY_KV` throws `.code = 'agent_state_unavailable'`.

- [ ] **Step 1: Write the failing tests**

Append tests with a fresh fake KV map:

```js
import {
  createRunId, createApprovalId, scrubApprovalArgs, saveRunSnapshot, loadRunSnapshot,
  claimApproval, putExecutionMarker, getExecutionMarker, publicRunView
} from '../src/core/agent-runs.js';

const snapKv = new Map();
const snapEnv = { GATEWAY_KV: {
  async get(k) { return snapKv.get(k) ?? null; },
  async put(k, v) { snapKv.set(k, String(v)); },
  async delete(k) { snapKv.delete(k); }
} };
const runId = createRunId(1000);
const approvalId = createApprovalId(1000);
const red = scrubApprovalArgs({ path: 'a.txt', content: 'ghp_' + 'a'.repeat(30) });
ok('args redacted', red.args.content.includes('[REDACTED_GITHUB_TOKEN]') && !red.argsPreview.includes('ghp_'));
const now = Date.now();
const snap = {
  version: 1, runId, status: 'awaiting_approval', createdAt: now, expiresAt: now + 900000,
  working: [], events: [], attempts: [], steps: 1,
  approval: { id: approvalId, tool: 'file_write', risk: 'consequential', args: red.args, argsPreview: red.argsPreview, idempotencyKey: `${runId}:1:c1`, decision: null, expiresAt: now + 600000 }
};
await saveRunSnapshot(snapEnv, snap, { now });
const loaded = await loadRunSnapshot(snapEnv, runId, { now });
ok('snapshot roundtrip', loaded?.runId === runId && loaded.approval.id === approvalId);
const viewJson = JSON.stringify(publicRunView(loaded));
ok('public view hides working/args', !viewJson.includes('working') && !viewJson.includes('argsPreview'));
const claim = await claimApproval(snapEnv, { runId, approvalId, decision: 'approve', claimId: 'claim-1', now });
ok('first claim ok', claim.ok === true && claim.snapshot.status === 'running');
const second = await claimApproval(snapEnv, { runId, approvalId, decision: 'approve', claimId: 'claim-2', now });
ok('second claim in progress', second.ok === false && second.code === 'in_progress');
const missing = await claimApproval(snapEnv, { runId: 'run_missing', approvalId, decision: 'approve', claimId: 'c', now });
ok('missing run is run_not_found', missing.ok === false && missing.code === 'run_not_found');
ok('expired snapshot surfaces expired', (await loadRunSnapshot(snapEnv, runId, { now: now + 900001 }))?.status === 'expired');
await putExecutionMarker(snapEnv, 'k1', { status: 'completed', result: { ok: true } }, { now });
ok('marker roundtrip', (await getExecutionMarker(snapEnv, 'k1', { now }))?.status === 'completed');
let tooLarge = false;
try { await saveRunSnapshot(snapEnv, { ...snap, runId: 'run_big', working: [{ role: 'user', content: 'x'.repeat(300000) }] }, { now }); }
catch (e) { tooLarge = e.code === 'approval_state_too_large'; }
ok('snapshot size cap', tooLarge);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd gateway && node scripts/test-agent-runtime.mjs`
Expected: FAIL with missing module.

- [ ] **Step 3: Implement `agent-runs.js`**

Use `scrubText` recursively for display args; store `expiresAt` inside snapshot and pass `expirationTtl` to KV. `loadRunSnapshot` returns `null` for missing keys and a snapshot with `status: 'expired'` when `expiresAt <= now`. `claimApproval` validates matching approval id/status, writes `running` + `claimId` + `approval.decision`, re-loads and returns `in_progress` if another claim id won; a different decision on an already-decided/running approval returns `approval_already_decided`. Add `auditRun(snapshot, event, detail)` appending a redacted `{ event, at }` entry (cap 50) and emitting a `console.log(JSON.stringify({ event: 'agent_audit', runId, ... }))` line. Add a `shortcut: KV has no compare-and-swap; claim is write-then-recheck and only best-effort across isolates — upgrade to D1/Durable Object before multi-isolate untrusted ask mode.` comment.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd gateway && node scripts/test-agent-runtime.mjs`
Expected: all assertions pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/core/agent-runs.js gateway/scripts/test-agent-runtime.mjs
git commit -m "feat(agent): add KV run snapshots and markers"
```

---

### Task 3: Pause and resume in the core runtime

**Files:**
- Modify: `gateway/src/core/agent-runtime.js`
- Test: `gateway/scripts/test-agent-runtime.mjs`

**Interfaces:**
- Consumes: Task 1 policy helpers, Task 2 snapshot/marker helpers, existing tool execution and `routeChat`.
- Produces:
  - `runAgentRuntime({ ..., readOnly = true, trusted = false })`: when `readOnly:false` and `AGENT_MUTATIONS !== 'disabled'`, mutating built-ins and non-read MCP tools are exposed and the system prompt switches to `AGENT_SYSTEM_PROMPT`; each call resolves policy. `allow` executes, `deny` appends recoverable error, `ask` saves snapshot and returns `409`:
    ```json
    {
      "error": { "code": "approval_required", "message": "Approval required for file_write" },
      "run_id": "run_...",
      "approval": { "id": "apr_...", "tool": "file_write", "risk": "consequential", "args": {}, "args_preview": "", "idempotency_key": "run_...:1:c1", "expires_at": "ISO" },
      "gateway_tool_events": [], "gateway_steps": 1, "gateway_attempts": []
    }
    ```
  - `resumeAgentRuntime({ env, store, runId, approvalId, decision, editedArgs = null, fetchImpl, now, signal }) -> Promise<Response>`.
  - Snapshot shape version 1: `request` (`modelBody`, `skillId`, `useMcps`, `maxSteps`, `maxToolCalls`, `readOnly:false`, `trusted`), `working`, `pending` (`step`, `useNative`, `calls: [{id,name,args,mcp?}]` with raw args for execution), `steps`, `events`, `attempts`, `remainingMs`, `approval` (display args redacted), `audit`, `finalResponse` (`{ status, headers, body }` serializable).
  - Approval decisions: `approve | deny`; invalid -> `400 invalid_decision`; missing run -> `404 run_not_found`; wrong approval id -> `409 approval_mismatch`; in-progress claim -> `409 approval_in_progress`; conflicting decision -> `409 approval_already_decided`; expired snapshot/approval -> `410 approval_expired`; re-approve after completion -> stored final response (no re-execution); started marker without completion -> `502 tool_outcome_unknown`; edited args validated against the pending tool schema or `400 invalid_edited_args`.

- [ ] **Step 1: Write the failing tests**

Add offline tests using local workspace runtime (`createLocalToolRuntime`) and fake KV:

```js
import { getSkill } from '../src/skills.js';
import { resumeAgentRuntime } from '../src/core/agent-runtime.js';
// helper: fake provider shifts queued assistant responses across run + resume.
// Use ONE provider instance so the resumed model call gets the second response.
const askEnv = { __AGENT_RUNTIME: runtime1, GATEWAY_KV: kw, AGENT_MUTATIONS: 'ask', GATEWAY_TOKEN: 't' };
const provider = fakeProvider([
  { message: { role: 'assistant', content: '{"tool":"file_write","arguments":{"path":"x.txt","content":"hi"}}' } },
  { message: { role: 'assistant', content: 'wrote x' } }
]);
const p1 = await runAgentRuntime({ env: askEnv, store, body: { model: MODEL, messages: [user('write x')] }, fetchImpl: provider, readOnly: false, trusted: true });
const paused = await p1.json();
ok('mutation pauses 409', p1.status === 409 && paused.error?.code === 'approval_required');
let beforeWrite = true;
try { await fs.access(path.join(workspace, 'x.txt')); } catch { beforeWrite = false; }
ok('no side effect before approval', !beforeWrite);
ok('snapshot saved', !!(await loadRunSnapshot(askEnv, paused.run_id)));
const resumed = await resumeAgentRuntime({ env: askEnv, store, runId: paused.run_id, approvalId: paused.approval.id, decision: 'approve', fetchImpl: provider, now: Date.now() });
ok('approve finishes 200', resumed.status === 200);
const again = await resumeAgentRuntime({ env: askEnv, store, runId: paused.run_id, approvalId: paused.approval.id, decision: 'approve', fetchImpl: provider, now: Date.now() });
ok('repeat approve idempotent', again.status === 200 && (await fs.readFile(path.join(workspace, 'x.txt'), 'utf8')) === 'hi');
```

Add cases for: deny (`approval_denied` tool result, file absent, 200), expiry (`approval.expiresAt` in past -> 410 and file absent), missing run -> 404, edited args invalid (`{ path: 'x.txt', content: 'hi', extra: 1 }` -> 400), edited args valid (`{ path: 'y.txt', content: 'ok' }` writes y.txt once), pre-seeded started marker -> 502 and no write, provider failure after approval -> tool called once and error response includes prior trace, and `readOnly:true` or `AGENT_MUTATIONS=disabled` still denies `file_write` with recoverable tool result (no 409). Also assert the 409 payload redacts a secret in `file_write` content while the resumed execution writes the raw content.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd gateway && node scripts/test-agent-runtime.mjs`
Expected: FAIL — writes are not paused/approved.

- [ ] **Step 3: Implement runtime pause/resume**

Refactor the loop body into an internal `continueAgentLoop(state)` used by `runAgentRuntime` and `resumeAgentRuntime` so tool results and model calls are not duplicated. `resumeAgentRuntime` rehydrates skills/MCPs from KV, rebuilds the tool runtime with `store`, and uses the pending call's stored MCP entry to call the same remote tool. Strip `approval_policy`/`approvalPolicy` from the model body. On pause: compute `remainingMs = max(0, deadline - Date.now())`, keep raw pending args in `pending.calls[].args`, save snapshot with redacted display `approval.args`/`args_preview` and `auditRun('approval_requested')`, return 409. On resume: load snapshot (missing -> `404 run_not_found`, expired -> `410 approval_expired`, wrong approval id -> `409 approval_mismatch`). If status is `running` (crash recovery), inspect the pending call's marker before claiming: `started` without completion -> fail closed `502 tool_outcome_unknown`; `completed` -> append the stored result and continue; absent -> re-claim using the recorded decision. Otherwise claim with `claimApproval` (`in_progress` -> 409, `approval_already_decided` -> 409). For approve, validate edited args against the pending tool schema (reject before marker), save `started` marker, execute once, write `completed` marker with result; if the mutating tool throws/errors after `started`, write `outcome_unknown` and return `502 tool_outcome_unknown` without continuing or re-executing. Append event/tool result, shift pending call, continue processing remaining pending calls (which may pause again with a new approval id) before the next model step. For deny, append `approval_denied` tool result and continue. Never retry a tool. Store the serializable final response and audit events in the snapshot; store failures in status `failed` with `finalResponse` so repeated approve returns the same result. On any final response, keep the snapshot for its TTL so replay is idempotent.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd gateway && node scripts/test-agent-runtime.mjs`
Expected: all assertions pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/core/agent-runtime.js gateway/scripts/test-agent-runtime.mjs
git commit -m "feat(agent): pause and resume mutating tool approvals"
```

---

### Task 4: Worker routes, module lists, and auth

**Files:**
- Modify: `gateway/src/worker.js`
- Modify: `gateway/scripts/bundle.mjs`
- Modify: `gateway/scripts/deploy-cf.mjs`
- Test: `gateway/scripts/test-agent-runtime.mjs`

**Interfaces:**
- Consumes: `resumeAgentRuntime`, `agentMutationMode`, `listSkills`/`loadRunSnapshot`/`publicRunView`.
- Produces:
  - `POST /v1/agent`: auth unchanged; calls `runAgentRuntime` with `readOnly: false`, `trusted: gatewayOk`; if body has `approval_policy`/`approvalPolicy` and `!gatewayOk` return `400 approval_policy_not_allowed`.
  - `POST /v1/agent/approve`: same auth as `/v1/agent` (gateway or paid token); JSON body `{ run_id, approval_id, decision, edited_args? }`; calls `resumeAgentRuntime`; returns its Response directly (200/400/404/409/410/502).
  - `GET /v1/agent/runs/{run_id}`: admin-only (`isAdminAuthorized`, paid token rejected with 401); returns `{ ok:true, run: publicRunView(snapshot) }`, `404 run_not_found` if missing, or `410 approval_expired` if expired.
  - `POST /v1/agent/run` remains read-only (`readOnly: true`), so Android/channels never ask for approval.
  - `bundle.mjs` MODULES and `deploy-cf.mjs` upload list include `core/agent-approval.js`, `core/agent-runs.js`.

- [ ] **Step 1: Write the failing route tests**

Use `worker.fetch` with fake KV and `env.GATEWAY_TOKEN='test-token'`:

```js
ok('approve requires auth', (await worker.fetch(new Request('https://x/v1/agent/approve', { method: 'POST', body: '{}' }), env)).status === 401);
ok('approve missing run is 404', (await worker.fetch(new Request('https://x/v1/agent/approve', {
  method: 'POST', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
  body: JSON.stringify({ run_id: 'run_missing', approval_id: 'apr_missing', decision: 'approve' })
}), env)).status === 404);
ok('run view rejects paid token', (await worker.fetch(new Request('https://x/v1/agent/runs/run_missing', {
  headers: { Authorization: 'Bearer paid' }
}), { ...env, PAID_TOKEN: 'paid' })).status === 401);
ok('untrusted approval_policy rejected', (await worker.fetch(new Request('https://x/v1/agent', {
  method: 'POST', headers: { Authorization: 'Bearer paid' },
  body: JSON.stringify({ messages: [{ role: 'user', content: 'x' }], approval_policy: { file_write: 'allow' } })
}), { ...env, PAID_TOKEN: 'paid' })).status === 400);
```

Also assert `bundle.mjs`/`deploy-cf.mjs` contain both new module names (read file text in test or rely on `bundle.mjs --check` invocation in Step 4).

- [ ] **Step 2: Run test to verify it fails**

Run: `cd gateway && node scripts/test-agent-runtime.mjs`
Expected: FAIL — `/v1/agent/approve` 404, `approval_policy` not rejected.

- [ ] **Step 3: Implement routes and module lists**

Add route branches in `handleRequest` before the 404 fallback. Parse `run_id`/`approval_id`/`decision` with string checks; reject malformed body as `400 bad_request`. Map `resumeAgentRuntime` errors through its Response directly and ensure `404 run_not_found`, `409 approval_mismatch|approval_in_progress|approval_already_decided`, and `410 approval_expired` are preserved. In `/v1/agent`, detect `trusted = gatewayOk` and pass to runtime; reject both `approval_policy` and `approvalPolicy` for untrusted callers; `/v1/agent/run` stays readOnly. Mount `/v1/agent/runs/` before `/v1/agent` exact checks (or use exact path matching so it does not collide). Add new modules to both lists before `core/agent-runtime.js`/`worker.js` as required by import order (order in ESM upload does not matter for multi-module, but include before `worker.js`). Do not mount legacy `/mcp`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd gateway && node scripts/test-agent-runtime.mjs && node scripts/bundle.mjs --check`
Expected: all pass; bundle check succeeds.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/worker.js gateway/scripts/bundle.mjs gateway/scripts/deploy-cf.mjs gateway/scripts/test-agent-runtime.mjs
git commit -m "feat(agent): mount approval and run routes"
```

---

### Task 5: Web Studio approval UI

**Files:**
- Modify: `web/src/lib/gateway.ts`
- Modify: `web/src/App.tsx`
- Test: `web` typecheck/build (no web test runner configured)

**Interfaces:**
- Consumes: `POST /v1/agent`, `POST /v1/agent/approve` from Task 4.
- Produces:
  - `runAgentLoop(baseUrl, token, payload, signal)` posts to `/v1/agent` (`messages`, `group: "agent"`, optional `skill`, `use_mcps`, `max_steps: 5`, preserving the existing request shape) and returns either `{ reply, provider, model, steps, toolTrace }` or `{ approvalRequired: { runId, approval, toolTrace } }` on HTTP 409.
  - `resumeAgentApproval(baseUrl, token, { runId, approvalId, decision, editedArgs? }, signal)` posts `/v1/agent/approve` and returns the same union.
  - App chat message gains optional `pendingApproval?: { runId, approvalId, tool, risk, argsPreview, expiresAt }`; assistant card renders Approve/Deny buttons when present.
  - Approve calls `resumeAgentApproval(..., decision: "approve")`; Deny calls with `"deny"`; result replaces pending state with final content/toolTrace or next `pendingApproval`.

- [ ] **Step 1: Update `runAgentLoop` and add `resumeAgentApproval`**

Use canonical response fields (`choices[0].message.content`, `gateway_tool_events` mapped to `{ tool, durationMs, ok }`, `gateway_provider`, `gateway_model`, `gateway_steps`). On `409`, return `{ approvalRequired: { runId: j.run_id, approval: j.approval, toolTrace } }` instead of throwing. Add `resumeAgentApproval` with JSON body `{ run_id, approval_id, decision, edited_args }`.

- [ ] **Step 2: Wire App approval state and UI**

In `handleSend` agent branch, handle `approvalRequired` by setting the assistant message's `pendingApproval` and showing the 409 trace; in message rendering add Approve/Deny buttons that call a new `handleApproval(messageId, decision)` which calls `resumeAgentApproval` and updates the message (final content or next approval). Keep normal chat unchanged.

- [ ] **Step 3: Verify web**

Run: `cd web && node node_modules/typescript/bin/tsc --noEmit && node node_modules/vite/bin/vite.js build`
Expected: typecheck and build succeed (node_modules may already be installed; no new deps).

- [ ] **Step 4: Commit**

```bash
git add web/src/lib/gateway.ts web/src/App.tsx
git commit -m "feat(web): render agent mutation approvals"
```

---

### Task 6: Docs, OpenAPI, and full gates

**Files:**
- Modify: `gateway/openapi.json`
- Modify: `gateway/src/openapi-json.js` (generated)
- Modify: `README.md`
- Verify: `gateway` tests + bundle/setup/openapi checks; web typecheck/build

**Interfaces:**
- Consumes: all routes/schemas from Tasks 1–5.
- Produces: documented `AGENT_MUTATIONS`, `AGENT_MUTATION_ALLOWLIST`, `AGENT_APPROVAL_TTL_SECONDS`, `AGENT_RUN_TTL_SECONDS`; OpenAPI paths `/v1/agent/approve` and `/v1/agent/runs/{run_id}`; AgentRequest `approval_policy`; 409/410/502 response docs.

- [ ] **Step 1: Update OpenAPI**

Add `AgentApprovalRequest` schema, `/v1/agent/approve` (POST, auth, 200/400/404/409/410/502), `/v1/agent/runs/{run_id}` (GET admin, 200/404/410), and `approval_policy` to `AgentRequest`. Document `/v1/agent` 409 approval response and that `/v1/agent/run` remains read-only.

- [ ] **Step 2: Sync generated OpenAPI module**

Run: `cd gateway && node scripts/sync-openapi.mjs`

- [ ] **Step 3: Update README**

Add a Phase 2 section describing approval flow, mode gating (`disabled` default), snapshot TTL/size limits, redaction/idempotency rules, `/v1/agent/approve`, `/v1/agent/runs/{id}`, and that Android/channels remain read-only until migrated.

- [ ] **Step 4: Run full verification**

Run:
```bash
cd gateway && npm test && node scripts/bundle.mjs --check && node scripts/setup.mjs --check && node scripts/sync-openapi.mjs --check
cd ../web && node node_modules/typescript/bin/tsc --noEmit && node node_modules/vite/bin/vite.js build
```
Expected: all gateway tests pass (including new approval tests); bundle/setup/openapi checks pass; web typecheck/build pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/openapi.json gateway/src/openapi-json.js README.md
git commit -m "docs(agent): document mutation approvals and run APIs"
```

## Out of Scope (Follow-up)

- Android approval UI and moving Android to `/v1/agent` (Android stays on read-only `/v1/agent/run`).
- Channel migration and unattended channel approval behavior (channels stay on legacy).
- Streaming agent events.
- Strict cross-isolate atomic claim (KV limitation noted in Task 2; use D1/Durable Object before wide untrusted rollout).
- Live deployment (`npm run deploy:cf`) is a manual verification step requiring Cloudflare credentials.
