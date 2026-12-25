# Unified Agent Runtime — Design

Date: 2026-12-25
Status: draft for review
Scope: web, Android, and gateway channels share one agent runtime with tools, skills, and MCP connectors.

## 1. Intent

The companion should behave like a copilot, not a chat box: a user can connect MCP servers/tool sets, choose a skill, and let the agent run a bounded tool loop, with the tool trail visible. Web, Android, and channels must use the same routing, quota/failover, policy, and execution semantics.

The current system has the pieces but not one path:

- Web Agent mode calls `POST /v1/agent/run` with `skill` and `use_mcps` (`web/src/lib/gateway.ts`). The current Worker has no such route.
- `POST /v1/agent` exists, but `gateway/src/core/agent.js` runs a separate loop with built-in tools only; it ignores `skill` and `use_mcps`, and does not execute client-supplied tools.
- `gateway/src/agent.js` contains a more complete older loop with skills and remote MCP, but it is not the web `/v1/agent` path and has inconsistencies (for example `websearch` vs `web_search`, different response shapes).
- `/mcp`, `/v1/skills`, and `/v1/admin/mcps` are expected by the dashboard/web/old tests but are not mounted in the current Worker; live requests return 404.
- Android is chat-only (`ChatClient.kt` streams chat completions); it has no tool loop, skills, or MCP layer.

This design replaces the split with one core runtime and one API contract.

## 2. Goals

1. One agent loop used by web, Android, and (later) channels.
2. Tools: read/write built-in web/file/store tools plus remote MCP tools, namespaced and permissioned; phase 1 exposes read-only tools and denies mutations by default.
3. Skills: built-in and custom skills inject instructions, select/limit tools and MCP connectors, and carry least-privilege metadata.
4. Visible execution: model steps, tool calls, results/errors, duration, and final answer.
5. Same gateway behavior on Workers, Node, Docker, Render, and Termux where the runtime supports it, with explicit capability differences.
6. No new runtime dependencies; reuse existing registries, adapters, and storage where possible.

## 3. Non-goals / anti-goals

- No public MCP plugin marketplace or registry in phase 1. “Install” means connect a remote MCP endpoint (HTTPS URL plus optional bearer/OAuth) or, on local Node/self-hosted runtimes, a local command/stdio server.
- No phone/device action execution (SMS, contacts, camera, etc.) in phase 1. Agent tools execute on the gateway runtime, not on the phone.
- No long-running/background agents, cron pipelines, or recursive subagents in the core runtime. Existing advanced features stay out of scope unless explicitly requested later.
- No change to normal chat streaming or router failover behavior.
- No claim of parity with Hermes/OpenClaw or any other product.

## 4. Constraints

- Cloudflare Workers, Node, Docker, Render, Termux; zero new runtime dependencies; clean/simple code.
- Single `GATEWAY_TOKEN`; no secrets in client storage; GitHub token server-side only if update features are touched.
- Preserve existing features: chat, streaming, routing, key stacking, quotas, skills, MCP, channels, doctor/update.
- Token/auth and secret handling stay server-side. Remote MCP credentials stay in gateway storage/KV, never in prompts or client logs.
- Workers have isolated stateless request contexts; state must be KV-backed or explicitly per-request. Filesystem/CLI execution is local-runtime only.
- The runtime must not silently differ by platform: capability discovery and clear errors are required.

## 5. Chosen approach

Build a clean core agent loop in `gateway/src/core/` and use it as the single implementation. Reuse, do not rewrite:

- `skills.js` for skill manifests, custom skills, imports, versions, and remote MCP registration/discovery/call.
- `agent-tools.js` for built-in tool definitions, JSON parsing, output caps, and the KV/file runtime adapters.
- `router.js` / `routeChatCompletion` for model selection, key stacking, quota cooldowns, and failover per step.
- Existing protocol adapters and OpenAI/Anthropic response shaping where possible.

New/changed pieces:

- `core/agent-runtime.js` (or a focused extension of `core/agent.js`): loop, tool registry, policy, trace, cancellation, and response shaping.
- A tool registry that merges built-ins, allowed MCP tools, and explicitly allowed client/tool definitions, with namespacing and permissions.
- One canonical `POST /v1/agent` route. Keep `/v1/agent/run` as a temporary compatibility alias that delegates to it, then remove after clients migrate.
- Mount `/mcp`, `/v1/skills`, and `/v1/admin/mcps` (or the minimal subset the UI/tests need) so the Studio and built-in MCP server work against the current Worker.
- Update web and Android clients to the canonical response shape and tool trace.
- Migrate channels behind a flag after web/Android parity; keep the older loop available for rollback.

The old advanced loop is a reference and fallback, not the target. Its useful behavior (skills, remote MCP, namespacing, grounding, trace) is carried into the core loop; its inconsistent tool names and response shapes are corrected.

## 6. Runtime design

### 6.1 Request flow

1. Authenticate with the existing gateway token/paid token.
2. Resolve model/alias and skill:
   - `skill` selects a built-in/custom skill, or `auto`/none.
   - Skill supplies system prompt, tool allowlist, required MCP IDs, and permission constraints.
   - `use_mcps` selects enabled remote MCP connectors; empty/none means none.
3. Discover MCP tools once per run (cache up to 5 minutes per connector), filter by trust/permission/skill allowlist, and namespace them (`mcp_<id>__<tool>`).
4. Build the tool list: built-ins + allowed MCP tools + any explicitly allowed client tools. Unknown tool names are not executable.
5. Loop up to `max_steps` (default 5, hard cap 6):
   - Call the router with the current messages/tools.
   - If the model returns tool calls, execute each allowed tool, append a tool result, and continue.
   - If the model returns a final answer, return it with the trace.
   - If a step limit is reached, ask the model to answer with results so far, then return.
6. Enforce caps: max tool calls, output chars per tool, total trace size, wall-clock/step deadline, and provider timeouts.
7. Return an OpenAI-compatible completion plus `gateway_steps` and `gateway_tool_events`; set `X-Sentient-Agent: true`.

Agent mode is non-streaming in phase 1 so the tool trace is atomic. Normal `/v1/chat/completions` streaming stays unchanged. A streaming agent event format is a follow-up only if clients need live tool progress.

### 6.2 Tools

Built-ins (existing names): `web_search`, `web_fetch`, `file_read`, `file_write`, `file_edit`, `file_list`, `file_move`, `file_delete`, `store_get`, `store_put`, `store_delete`, and local-only `exec` where enabled.

Execution rules:

- Workspace paths are confined and symlink/realpath-checked; no traversal.
- Web fetch/search block private/link-local addresses and credentials in URLs; existing SSRF protections apply.
- Tool outputs are truncated/capped; large results are summarized or written to the workspace with a pointer.
- Remote MCP tools use `mcp_<connector>__<tool>`; original tool name is retained for the MCP call.
- Unknown/forbidden tools produce a tool result error, never a fabricated result. The loop can continue only if the model can recover; otherwise it stops with a clear error.
- Phase 1 has no client-supplied tool declarations. If a request includes a `tools` array, return `400 client_tools_unsupported`; do not advertise or execute them. A model-hallucinated tool name is different: it gets a recoverable tool-result error so the model can answer without it.
- Tool execution is never retried automatically. Each tool call is attempted once. A timeout/connection failure returns an error tool result; the model may choose another action, but the gateway does not replay the call. Non-idempotent tools (`file_write`/`file_edit`/`file_delete`, `store_put`/`store_delete`, `exec`, MCP mutations) are never retried. If a tool may have executed but its response was lost, the result is an unknown-outcome error, not a success and not a retry.
- Provider/model failover re-runs only the next model call with the existing messages/tool results. It never re-executes tools already appended to the conversation.

### 6.3 Skills

Reuse the skill manifest model: id, name, version, group, description, triggers, system prompt/execution procedure, required permissions/tools/MCPs, input/validation/error/security metadata, and version history.

Behavior:

- Skill prompt is injected as a system message before the user turn.
- `requiredTools` is an allowlist when present: only listed built-in/MCP tool names are exposed. When absent, all built-ins and tools from the effective MCP set are available. `requiredMcps` is mandatory: those connectors are included even if the client omitted them; client-listed connectors may add to the set unless the skill defines an explicit MCP allowlist (phase 1: union, with client-listed unknown/disabled connectors rejected).
- `requiredPermissions` constrains execution but does not auto-approve consequential tools. In phase 1, a skill that requires consequential permissions still runs read-only; attempting a mutating tool returns a permission-denied tool result.
- Imported skills keep the existing least-privilege cap: `consequential` is stripped, so an imported skill cannot grant write/exec approval. If the stripped skill then needs a mutating tool, that tool is unavailable.
- Missing required skill: `400 unknown_skill`. Client-listed unknown/disabled MCP: `400`/`409`. Skill-required MCP that is not configured/healthy: `503 capability_unavailable`, not a silent unskilled run.
- Per-chat skill selection works in web and Android; channels keep their existing skill behavior during migration.

### 6.4 MCP

Supported phase 1:

- Remote Streamable HTTP/JSON-RPC MCP endpoints over HTTPS, with optional bearer token or OAuth2 client-credentials/refresh configuration already present in `skills.js`.
- Local Node/self-hosted stdio MCP servers via a command, only where the runtime can spawn processes. Workers do not support stdio; the API returns a clear capability error.
- Tool discovery, namespacing, permission filtering, caching, and calls through the existing MCP transport.
- Trust tiers and tool risk levels: read/auto, reversible/auto, consequential/approval-required.

Not in phase 1: marketplace install, auto-update of remote server manifests, arbitrary local commands on Workers, or multi-user authorization beyond the existing gateway token/admin model.

Risk is server-declared where available, with conservative built-in defaults. Phase 1 defaults:

- Auto (read-only): `web_search`, `web_fetch`, `file_read`, `file_list`, `store_get`.
- Denied by default (mutating/destructive): `file_write`, `file_edit`, `file_delete`, `store_put`, `store_delete`, `exec`, and any MCP mutation. A missing/unknown MCP risk is treated as consequential/denied; connector trust alone does not downgrade an undeclared tool risk.
- `requiredPermissions: ['consequential']` in a skill does not auto-approve anything. It only records intent; phase 1 still denies the mutating tool.

There is no approval/resume flow in phase 1. A denied mutating tool returns a permission-denied tool result and the agent can answer without it; the run does not pause with a pending approval. Phase 2 may add a separate approval endpoint and stored approval/partial-run state, with per-tool/per-skill/per-connector policy (not a global blanket) and explicit idempotency keys for any resume. The old admin/local “auto-approve” idea is out of scope for phase 1.

### 6.5 Storage/runtime capability matrix

- Cloudflare Worker: KV for skills/MCP metadata, agent store, and checkpoints; no filesystem/CLI; remote HTTP MCP only.
- Node/Docker/Render/Termux local: filesystem workspace and allowlisted CLI via the existing local runtime; KV or local storage for durable state; optional stdio MCP.
- The runtime reports capabilities (`filesystem`, `exec`, `stdioMcp`) and degrades with explicit errors, not silent no-ops.

### 6.6 API contract

Canonical:

```
POST /v1/agent
Authorization: Bearer <gateway token or paid token>
Content-Type: application/json

{
  "model": "auto" | "agent" | "gateway-agent",
  "messages": [{"role":"user","content":"..."}],
  "skill": "code-review" | null,
  "use_mcps": ["docs-mcp"],
  "max_steps": 5,
  "stream": false
}
```

Response (OpenAI-compatible, with agent metadata):

```
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "model": "...",
  "choices": [{"index":0,"message":{"role":"assistant","content":"final answer"},"finish_reason":"stop"}],
  "gateway_steps": 3,
  "gateway_tool_events": [
    {"step":1,"tool":"web_search","args":{...},"ok":true,"durationMs":42,"outputPreview":"..."}
  ],
  "gateway_provider": "...",
  "gateway_model": "...",
  "gateway_attempts": [
    {"step":1,"provider":"...","model":"...","ok":true}
  ]
}
```

Errors:

- `400` invalid/missing skill, unknown client-listed MCP/tool, unsupported runtime capability, or client-supplied `tools` (`client_tools_unsupported`).
- `403` permission denied (e.g. a mutating tool attempted while phase 1 denies it).
- `499` cancelled.
- `502` upstream/model failure after failover.
- `503` no available model/capability (e.g. a skill-required MCP is not configured).

There is no `409 approval_required` or resume endpoint in phase 1; denied mutations are reported as tool results/errors, and the client can start a new run. `/v1/agent/run` keeps the current web request shape (`group`, `skill`, `use_mcps`, `max_steps`) and returns the current web shape (`reply`, `provider`, `model`, `steps`, `toolTrace`) during migration. It delegates to the core runtime and has the same phase-1 restrictions; it is removed after clients update. `/v1/agent/run` keeps the current web response shape during migration and has the same phase-1 restrictions.

### 6.7 Quota/cost and run limits

- Quota/cost is metered per model attempt/step by the existing router/key accounting, not as one flat charge for the whole run. Failover attempts are recorded; the final successful step determines the reported provider/model.
- Mid-run quota exhaustion/key cooldown uses the existing per-step failover. If no candidate remains, stop and return `502`/`503` with the partial tool trace and a clear error; do not invent a final answer. If the model already produced a final answer, return it normally.
- Phase-1 caps: `max_steps` default 5, hard cap 6; `max_tool_calls` default 12, hard cap 20; per-tool output caps from the existing policy; 90-second wall-clock cap for non-streaming agent runs (below Android's 240s timeout and safe for Workers request limits). Exceeding a cap stops cleanly with a trace/error; it does not retry tools.
- `auto` uses task classification; `agent`/`gateway-agent` force the agent group. The top-level `gateway_provider`/`gateway_model` is the final successful step; `gateway_attempts` records failover.
- Streaming/progress is not phase 1. Normal chat streaming is unchanged. A streaming agent event format is phase 1.1 only if clients need live tool progress.

### 6.8 Client migration

Web:

- Change Agent mode to `POST /v1/agent` (or the compatibility alias during rollout) and parse `gateway_tool_events`.
- Add a collapsible tool trace to the assistant message; keep normal chat streaming unchanged.
- Studio MCP/Skills panels use the mounted routes; verify save/list/inspect/execute against the Worker.

Android:

- Add an Agent mode that sends `/v1/agent` and renders the reply plus a tool trace.
- Phase 1: use gateway-configured skills/MCPs and expose a basic skill/connector selector. Phase 1.1: add an in-app MCP/skill manager using the same APIs if the user wants phone-side configuration.
- Keep direct-provider chat working; agent mode requires a gateway with the runtime.

Channels:

- Keep the older loop behind `AGENT_RUNTIME=legacy` initially.
- Switch channels to the core runtime when web/Android parity and tests pass; compare tool traces and skill/MCP behavior.
- Remove the legacy path after a stable period.

### 6.9 Rollout/rollback

- Add the core runtime and routes behind `AGENT_RUNTIME=core|legacy` (default `legacy` during rollout, then `core`).
- Canary by route/client (web agent, Android agent, channels) with logs of tool trace, step count, failures, and latency.
- Keep the old advanced loop available for channels until parity; rollback is a flag change, not a redeploy of data.
- Document migration order and removal of `/v1/agent/run` only after clients no longer use it.

## 7. Testing

Existing harness: fake upstream server, no network; `test-core`, `test-agent`, `test-channels`, `test-update`; bundle/setup checks.

New `test-agent-runtime.mjs` coverage:

1. Skill injection and tool restriction; `requiredTools` is an allowlist; missing required MCP/tool returns a clear 400/503.
2. MCP discovery + namespaced tool call + sanitized result; disabled/forbidden tool not exposed; unknown/missing MCP risk is denied.
3. Unknown/hallucinated tool is not executed and returns a recoverable tool result; a request containing client `tools` returns 400 `client_tools_unsupported`.
4. Max steps and max tool calls produce a final answer/bounded trace; no infinite loop.
5. Mutating built-ins and MCP mutations are denied by default; no approval-required/409 path in phase 1; denied tool result is returned and the model can answer without it.
6. Tool timeouts/connection drops are not retried; a lost response is an unknown-outcome error, never a silent success/retry; provider failover re-runs only the model call and never re-executes appended tool results.
7. Quota/429/500 failover between agent steps; exhaustion returns 502/503 with partial trace, not a fabricated answer; per-step metering and `gateway_attempts` are correct.
8. Cancellation/abort, provider timeouts, and the 90-second run cap.
9. Path traversal, SSRF/private addresses, secret redaction, output caps.
10. Platform capability matrix: Worker KV/no exec/no stdio; local workspace/exec/stdio; clear capability errors.
11. Regression: normal streaming chat, router auto-loop, quota parking, skills/MCP admin routes.
12. Web/Android integration smoke with a fake gateway (or manual smoke) proving the new response/trace is consumed.

No new dependencies; tests run offline with fake upstream.

## 8. Size and sequencing

Project-sized: shared runtime + API + web + Android + channel migration + tests/rollout. Likely several sessions, not a single patch.

- Phase 1: core runtime + canonical API + routes + web migration + read-only tools + tests.
- Phase 2: Android agent mode/trace and basic skill/MCP selection; approval/resume for mutating tools if the user requires writes.
- Phase 3: channel migration/flag removal, streaming agent events, marketplace/registry only if requested.

## 9. Decisions and open product question

Decisions made from the builder check:

- Phase 1 is read-only: mutating tools (`file_write`/`file_edit`/`file_delete`, `store_put`/`store_delete`, `exec`, MCP mutations) are denied by default. No approval/resume flow in phase 1; phase 2 can add a separate approval endpoint with per-tool/per-skill/per-connector policy and idempotency keys.
- No client-supplied tool declarations in phase 1; a `tools` array returns 400. Hallucinated/unknown tool names get a recoverable tool-result error.
- No automatic tool retries. A lost tool response is an unknown-outcome error; provider failover re-runs only the model call, never appended tool results.
- Skill `requiredTools` is an allowlist when present; `requiredMcps` is mandatory and auto-included; imported skills cannot grant `consequential`.
- Quota is metered per model attempt/step; the 90-second cap and non-streaming phase 1 are deliberate. `gateway_provider/model` is the final successful step, with `gateway_attempts` for failover.

Open product question (only the user can answer):

- Is read-only phase 1 acceptable, or do you need mutating tools (file writes/edits/deletes, exec, MCP writes) in phase 1? If writes are required now, the approval/resume design must be built before the runtime, because replay/duplicate side effects are the main risk.