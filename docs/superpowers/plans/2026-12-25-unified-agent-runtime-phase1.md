# Unified Agent Runtime — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a read-only core agent runtime with skills and remote MCP tools, expose it through one gateway API plus a temporary compatibility route, and make the web Studio/agent paths work without changing normal chat streaming.

**Architecture:** New `gateway/src/core/agent-runtime.js` implements the loop; the existing `core/agent.js` remains the legacy implementation behind an `AGENT_RUNTIME` flag. Reuse `core/agent-tools.js` for tools/runtime, `skills.js` for skills/MCP registries, and `core/router.js` for model selection/failover. Phase 1 is read-only, non-streaming, and web-first; Android and channels are follow-up plans.

**Tech Stack:** Node ESM (no new runtime deps), Cloudflare Workers/Node runtime, existing gateway test harness (fake upstream), React/TypeScript/Vite for web.

**Spec:** `docs/superpowers/specs/2026-12-25-unified-agent-runtime-design.md`

## Global Constraints

- No new runtime dependencies.
- Support Workers, Node, Docker, Render, Termux with the same API/control flow; expose explicit capability differences (no exec/stdin MCP on Workers).
- Single `GATEWAY_TOKEN`; no secrets in client storage; GitHub/update tokens stay server-side if touched.
- Preserve normal chat streaming, routing, key stacking, quotas, skills, MCP, channels, doctor/update behavior.
- Phase 1 is read-only: `file_write`/`file_edit`/`file_delete`, `store_put`/`store_delete`, `exec`, and MCP mutations are denied by default. No approval/resume flow in phase 1.
- Agent runs are non-streaming, default max 5 steps (hard 6), max 12 tool calls (hard 20), 90-second wall-clock cap.
- No marketplace/registry, phone/device actions, subagents, pipelines, cron, or parity claims in phase 1.
- Clean/simple code; delete the legacy path only after a follow-up plan.

## Review Focus

1. Read-only enforcement: the model asks for `file_write`, `exec`, or a mutating MCP tool — it must get a denied tool result and no side effect. Pinned by Task 1 read-only tests and Task 3 MCP risk test.
2. Skill/MCP resolution: a skill requires a missing MCP or a write-only tool — the run must fail clearly (`400`/`503`), not silently run unskilled. Pinned by Task 2 skill tests and Task 3 MCP tests.
3. Unknown/client tools: a hallucinated tool gets a recoverable tool-result error; a request containing client `tools` gets `400 client_tools_unsupported`; no fabricated success. Pinned by Task 1 and Task 5 route tests.
4. Retry/failover: a tool timeout/lost response is not retried; provider failover never re-runs completed tools; quota exhaustion returns `502`/`503` with a partial trace. Pinned by Task 1 no-retry test and Task 5 failover/quota tests.
5. Web/Studio compatibility: `/v1/agent/run` returns the web shape and tool chips; Studio list errors are visible instead of an empty panel; 90-second/timeout behavior is bounded. Pinned by Task 1 deadline test, Task 5 compat tests, and Task 6 web/build checks.

## Task 1: Add read-only agent runtime primitives

**Files:**
- Create: `gateway/src/core/agent-runtime.js`
- Modify: `gateway/src/core/agent-tools.js`
- Test: `gateway/scripts/test-agent-runtime.mjs`

**Interfaces:**
- Consumes: `AGENT_TOOL_DEFINITIONS`, `createToolRuntime`, `runToolCall`, `agentRuntimePolicy` from `core/agent-tools.js`; `routeChat` from `core/router.js`.
- Produces: `export async function runAgentRuntime({ env, store, body, clientFormat = 'openai', fetchImpl = globalThis.fetch, now = Date.now(), readOnly = true, signal = null, deadlineAt = null })` returning an OpenAI-compatible `Response` with `gateway_steps`, `gateway_tool_events`, `gateway_attempts`, `gateway_provider`, and `gateway_model`. Export `READ_ONLY_AGENT_TOOL_NAMES` from `core/agent-tools.js`.

- [ ] **Step 1: Write the failing test**

```js
// test-agent-runtime.mjs (fake upstream + fake KV/local runtime)
const res = await runAgentRuntime({ body: { messages: [user('Create a file')] }, readOnly: true });
const data = await res.json();
const events = data.gateway_tool_events || [];
// model calls file_write; assert it is denied and no file side effect occurs
check('read-only default blocks file_write', !events.some(e => e.tool === 'file_write' && e.ok));
check('read-only allows web_search', events.some(e => e.tool === 'web_search' && e.ok));
check('hallucinated tool is recoverable', events.some(e => e.tool === 'nope' && !e.ok));
check('no automatic tool retry', executions.get('file_write') === 0 && executions.get('web_search') <= 1);
check('trace/attempt shape', events.every(e => e.tool && e.step != null && e.durationMs != null) && attempts.length >= 1);
check('deadline returns 504 agent_timeout', (await runAgentRuntime({
  body: { messages: [user('slow')] },
  deadlineAt: Date.now() + 50,
  fetchImpl: hangingFetch
})).status === 504);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node gateway/scripts/test-agent-runtime.mjs`
Expected: FAIL with missing `runAgentRuntime`/read-only policy.

- [ ] **Step 3: Implement the minimal loop in `core/agent-runtime.js`**

Build tools from `AGENT_TOOL_DEFINITIONS` filtered by `readOnly` (or an explicit future write list). Loop up to the cap, call `routeChat`, parse native/JSON tool calls, execute each tool once via `runToolCall`, append tool results, and stop on a final answer. Normalize every event to `{step, tool, args, ok, durationMs, outputPreview}`. Track `{step, provider, model, ok, status}` attempts. Do not retry a tool; on timeout/connection failure return an unknown-outcome error tool result. Enforce the 90-second deadline and `signal` between steps/tools. On max steps/tool calls, stop the loop and return a final answer using results so far (or a bounded error if no final answer is possible); on wall-clock timeout, return `504 agent_timeout`. Do not use 504 for an ordinary step cap.

- [ ] **Step 4: Run test to verify it passes**

Run: `node gateway/scripts/test-agent-runtime.mjs`
Expected: all Task 1 assertions pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/core/agent-runtime.js gateway/src/core/agent-tools.js gateway/scripts/test-agent-runtime.mjs
git commit -m "feat(agent): add read-only core runtime"
```

## Task 2: Add skill injection and tool allowlists

**Files:**
- Modify: `gateway/src/core/agent-runtime.js`
- Modify: `gateway/scripts/test-agent-runtime.mjs`

**Interfaces:**
- Consumes: `getSkill` from `../skills.js`; normalized skill `{id, name, systemPrompt, requiredTools, requiredPermissions, requiredMcps}`.
- Produces: skill prompt injection and `requiredTools` filtering; error Responses with codes `unknown_skill`, `required_tool_unavailable`.

- [ ] **Step 1: Write the failing test**

```js
// Test fixtures created with saveSkill(): 'review-readonly' requires
// web_search+file_read only; 'writes-only' requires file_write.
const res = await runAgentRuntime({ body: { skill: 'review-readonly', messages: [user('Review this')] } });
const data = await res.json();
const requestMessages = lastModelRequest().messages;
const tools = lastModelRequest().tools;
// assert the model request contains the skill system prompt and only allowed tools
check('skill prompt injected', requestMessages.some(m => m.role === 'system' && m.content.includes('review-readonly prompt')));
check('skill allowlist excludes write', !tools.some(t => t.function.name === 'file_write'));
check('missing skill is 400', (await runAgentRuntime({ body: { skill: 'nope' } })).status === 400);
check('required write tool is explicit 400', (await runAgentRuntime({
  body: { skill: 'writes-only', messages: [user('x')] } // skill requires file_write
})).status === 400);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node gateway/scripts/test-agent-runtime.mjs`
Expected: FAIL with missing skill handling/allowlist.

- [ ] **Step 3: Implement skill resolution in the runtime**

Normalize `body.skill ?? body.skillId` (`auto`/empty means none). Load `getSkill(skillId)`; missing -> 400 `unknown_skill`. Prepend the skill system prompt before the base agent prompt. If `requiredTools` is present, expose only listed read-only tools; if any listed tool is not read-only, return 400 `required_tool_unavailable` in phase 1. If `requiredPermissions` includes `consequential` but `requiredTools` is read-only, run read-only without auto-approval. Do not silently drop a skill.

- [ ] **Step 4: Run test to verify it passes**

Run: `node gateway/scripts/test-agent-runtime.mjs`
Expected: all Task 2 assertions pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/core/agent-runtime.js gateway/scripts/test-agent-runtime.mjs
git commit -m "feat(agent): add skills and tool allowlists"
```

## Task 3: Add remote MCP discovery, namespacing, and read-only filtering

**Files:**
- Modify: `gateway/src/core/agent-runtime.js`
- Modify: `gateway/src/skills.js` (test-only `__setRemoteMcpsForTest` hook)
- Modify: `gateway/scripts/test-agent-runtime.mjs`

**Interfaces:**
- Consumes: `discoverRemoteMcpTools`, `callRemoteMcpTool` from `../skills.js`; effective MCP set = union(skill.requiredMcps, body.use_mcps ?? body.useMcps).
- Produces: read-only MCP tools exposed as `mcp_<id>__<tool>`; errors `unknown_mcp` (400), `disabled_mcp` (409), `mcp_unavailable`/`mcp_no_read_tools` (503).

- [ ] **Step 1: Write the failing test**

Start a local HTTP JSON-RPC MCP server with tools `read_me` (risk read) and `write_me` (risk consequential). Inject it with `__setRemoteMcpsForTest`; run with `use_mcps: ['test']`. Create a test skill `needs-mcp` requiring an absent MCP id.

```js
const tools = lastModelRequest().tools;
const events = (await runAgentRuntime({
  body: { use_mcps: ['test'], messages: [user('Read a value')] }
})).json?.() || {};
check('read MCP tool exposed/called', (events.gateway_tool_events || []).some(e => e.tool === 'mcp_test__read_me' && e.ok));
check('consequential MCP tool hidden', !tools.some(t => t.function.name === 'mcp_test__write_me'));
check('missing required MCP is 503', (await runAgentRuntime({
  body: { skill: 'needs-mcp', messages: [user('x')] } // skill requires absent-mcp
})).status === 503);
check('unknown client MCP is 400', (await runAgentRuntime({
  body: { use_mcps: ['nope'], messages: [user('x')] }
})).status === 400);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node gateway/scripts/test-agent-runtime.mjs`
Expected: FAIL with missing MCP discovery/filtering.

- [ ] **Step 3: Implement MCP in the runtime**

Discover tools for the effective MCP set, filter to `riskLevel === 'read'` (no risk/unknown or non-read is denied), namespace names, and append them to the tool list. Map `callRemoteMcpTool` results through the existing sanitizer. If a skill-required MCP is missing/unconfigured or has no read tools, return 503; a client-listed unknown/disabled MCP returns 400/409. Do not auto-approve mutations.

- [ ] **Step 4: Run test to verify it passes**

Run: `node gateway/scripts/test-agent-runtime.mjs`
Expected: all Task 3 assertions pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/core/agent-runtime.js gateway/src/skills.js gateway/scripts/test-agent-runtime.mjs
git commit -m "feat(agent): add read-only remote MCP tools"
```

## Task 4: Mount skills/MCP registries, bundle, hydration, and admin routes

**Files:**
- Modify: `gateway/src/worker.js`
- Modify: `gateway/scripts/bundle.mjs`
- Modify: `gateway/scripts/test-agent-runtime.mjs` (or `test-core.mjs`)
- Test: `gateway/scripts/test-agent-runtime.mjs`

**Interfaces:**
- Consumes: `hydrateSkillsAndMcpsFromKV`, `listSkills`, `saveSkill`, `toggleSkill`, `rollbackSkillVersion`, `importSkillsBundle`, `deleteSkill` from `skills.js`; `listRemoteMcps`, `saveRemoteMcp`, `toggleRemoteMcp`, `deleteRemoteMcp`, `inspectRemoteMcpCapabilities` from `skills.js`.
- Produces: `GET/POST /v1/skills`, `GET/DELETE /v1/skills/:id`, `POST /v1/skills/:id/toggle`, `/rollback`, `/import`; `GET/POST /v1/admin/mcps`, `GET/DELETE /v1/admin/mcps/:id`, `/inspect`, `/toggle`, `/refresh`; `skills.js` in the Worker bundle; KV hydration before handling.

- [ ] **Step 1: Write the failing test**

Use `worker.fetch` with a fake KV and admin token; create/read/list/toggle/rollback/import a skill and CRUD/inspect/toggle/refresh an MCP. Assert hydration loads pre-seeded `skills:v1`/`mcps:v1` on a fresh isolate and that `bundle.mjs --check` includes `skills.js`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node gateway/scripts/test-agent-runtime.mjs`
Expected: FAIL with 404 on `/v1/skills` or `/v1/admin/mcps`.

- [ ] **Step 3: Implement routes/bundle/hydration**

Add admin-auth branches in `handleAdmin` and a token-protected `/v1/skills` dispatcher. Map errors to JSON codes. Call `hydrateSkillsAndMcpsFromKV(env)` at the start of `worker.fetch` (it caches 60s). Add `skills.js` to `bundle.mjs` `MODULES`; keep the bundle check green. Do not mount the legacy `/mcp` server in this task.

- [ ] **Step 4: Run test to verify it passes**

Run: `node gateway/scripts/test-agent-runtime.mjs && node gateway/scripts/bundle.mjs --check`
Expected: registry/route tests pass; bundle check passes.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/worker.js gateway/scripts/bundle.mjs gateway/scripts/test-agent-runtime.mjs
git commit -m "feat(agent): mount skills and MCP admin routes"
```

## Task 5: Wire `/v1/agent`, compatibility `/v1/agent/run`, and legacy flag

**Files:**
- Modify: `gateway/src/worker.js`
- Modify: `gateway/src/core/agent-runtime.js`
- Modify: `gateway/scripts/test-agent-runtime.mjs`
- Modify: `gateway/package.json` (test script later, Task 7)

**Interfaces:**
- Produces: `POST /v1/agent` canonical; `POST /v1/agent/run` compatibility returning `{reply, provider, model, steps, toolTrace}`; `AGENT_RUNTIME=core|legacy` with `core` default and `legacy` as the instant rollback switch. `/v1/chat/completions` agent detection stays on the legacy loop in phase 1 so existing tool-calling clients are not changed.
- Canonical response includes `gateway_tool_events` entries `{step, tool, args, ok, durationMs, outputPreview}` and `gateway_attempts`.

- [ ] **Step 1: Write the failing test**

```js
// canonical
const canonical = await agentRequest({ model: 'auto', messages: [user('hi')], skill: 'code-review' });
check('canonical 200 + trace', canonical.status === 200 && canonical.gateway_tool_events?.length >= 0);
// compatibility
const compat = await agentRequest({ path: '/v1/agent/run', body: { group: 'agent', skill: 'code-review', use_mcps: [], max_steps: 5 } });
check('compat web shape', compat.reply && Array.isArray(compat.toolTrace) && compat.toolTrace.every(t => t.tool && t.durationMs != null));
// rejections
check('client tools 400', (await agentRequest({ body: { tools: [{ function: { name: 'x' } }] } })).status === 400);
check('streaming agent 400', (await agentRequest({ body: { stream: true } })).status === 400);
// failover/quota: 429 on the first candidate then 200; exhaustion returns 502/503 with trace
check('step failover records attempts', await failoverOnce());
check('quota exhaustion returns 502/503 with trace', [502, 503].includes((await agentRequest({ body: { messages: [user('x')] } })).status));
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node gateway/scripts/test-agent-runtime.mjs`
Expected: FAIL with missing routes/flag or wrong shape.

- [ ] **Step 3: Implement routes/flag/compat**

Add `/v1/agent` and `/v1/agent/run` before the fallback. Reject client `tools` and `stream:true` with 400. Pass a 90-second `deadlineAt` and the request abort signal. Map canonical errors to JSON codes. For `/v1/agent/run`, parse the canonical Response and return the web shape; map tool events to `{tool, durationMs, ok}`. Add `AGENT_RUNTIME` routing for `/v1/agent` and `/v1/agent/run`: `legacy` calls the existing `core/agent.js` loop, `core` calls `runAgentRuntime`. Leave `/v1/chat/completions` agent detection on the legacy loop in phase 1. Do not remove the legacy path.

- [ ] **Step 4: Run test to verify it passes**

Run: `node gateway/scripts/test-agent-runtime.mjs`
Expected: all Task 5 assertions pass, including legacy flag rollback.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/worker.js gateway/src/core/agent-runtime.js gateway/scripts/test-agent-runtime.mjs
git commit -m "feat(agent): wire canonical and compatibility agent routes"
```

## Task 6: Web/Studio compatibility and visible errors

**Files:**
- Modify: `web/src/lib/gateway.ts` (only if the alias shape needs mapping)
- Modify: `web/src/components/StudioModal.tsx`
- Modify: `web/src/components/StudioModal.tsx` `/mcp` snippet state
- Test: web `typecheck`/`build`; no new web test runner

**Interfaces:**
- Web agent mode can keep `/v1/agent/run` in phase 1 and keep the existing tool-chip shape (`tool`, `durationMs`, `ok`). Canonical `/v1/agent` remains for tests/future clients.
- Skills/MCP list failures must set a visible Studio error (`extMsg`), not silently render an empty list.
- The built-in `/mcp` snippet should be labeled “not enabled in this build” until a separate authenticated MCP-server design; do not advertise a 404 endpoint as working.

- [ ] **Step 1: Write the failing check**

Use a temporary fake-gateway smoke (not committed): point the web dev server at a fake gateway returning the `/v1/agent/run` shape, and verify Agent mode renders tool chips. Point Studio at a fake gateway that returns 500 for `/v1/skills` and verify an error text appears instead of an empty panel.

- [ ] **Step 2: Run check to verify it fails**

Run the temporary smoke before the changes; expected FAIL (wrong shape or empty/error-not-visible). Also run `cd web && npm run typecheck && npm run build` as the compile gate.

- [ ] **Step 3: Implement web compatibility/error surfacing**

Keep the Agent call path working with the compat response. In `StudioModal`, surface list/load errors in `extMsg`; do not swallow them. Replace the `/mcp` “copy server JSON” CTA with a disabled/not-enabled state in phase 1. Avoid unrelated UI redesign.

- [ ] **Step 4: Run checks to verify they pass**

Run the temporary smoke again; expected PASS. Run `cd web && npm run typecheck && npm run build`; expected PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/gateway.ts web/src/components/StudioModal.tsx
git commit -m "fix(web): surface agent/studio errors and mark /mcp unavailable"
```

## Task 7: Docs, OpenAPI, full suite, and rollout notes

**Files:**
- Modify: `gateway/package.json` (add `test-agent-runtime` to `test`)
- Modify: `gateway/scripts/test-core.mjs` (update the legacy `/v1/agent/run` 404 expectation)
- Modify: `gateway/openapi.json` via `scripts/sync-openapi.mjs` (or add the agent/registry paths)
- Modify: `docs/superpowers/specs/2026-12-25-unified-agent-runtime-design.md` if implementation decisions differ
- Modify: `README.md`/ops docs as needed

**Interfaces:**
- Full gate: `npm test` (core/agent/channels/update + new runtime), `node scripts/bundle.mjs --check`, `node scripts/setup.mjs --check`, web `npm run typecheck && npm run build`.
- Rollback: `AGENT_RUNTIME=legacy` restores the old `/v1/agent`/chat-completions agent path; `/v1/agent/run` remains until Android migration.

- [ ] **Step 1: Write the failing gate**

Run the full suite before docs changes; expect the new runtime test not wired into `npm test` and/or the stale `/v1/agent/run` 404 assertion to fail.

- [ ] **Step 2: Run gate to verify it fails**

Run: `cd gateway && npm test`
Expected: FAIL because the new test is not in the script or the stale assertion expects 404.

- [ ] **Step 3: Implement docs/tests/OpenAPI/rollout**

Add the runtime test to `npm test`. Update the stale `test-core.mjs` expectation to 200 for `/v1/agent/run` (or remove that assertion if the route is intentionally absent). Add `/v1/agent`, `/v1/agent/run`, `/v1/skills`, and `/v1/admin/mcps` to OpenAPI via the sync script. Add platform capability assertions (Worker KV/no exec/no stdio; local workspace/exec/stdio) and security regressions (path traversal, SSRF/private addresses, secret redaction, output caps). Document the read-only policy, 90-second cap, `AGENT_RUNTIME` rollback, and that `/mcp`/Android/channels are follow-ups.

- [ ] **Step 4: Run the full gate**

Run: `cd gateway && npm test && node scripts/bundle.mjs --check && node scripts/setup.mjs --check`
Run: `cd web && npm run typecheck && npm run build`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/package.json gateway/scripts/test-core.mjs gateway/openapi.json docs README.md
git commit -m "docs(test): cover unified agent runtime and update expectations"
```

## Out of scope (follow-up plans)

- Android agent mode/tool trace and basic skill/MCP selection.
- Channel migration from the legacy loop.
- Interactive approval/resume for mutating tools, including idempotency and partial-run storage.
- Streaming agent progress events.
- Built-in `/mcp` external server with its own auth/tool surface.
- MCP marketplace/registry install.