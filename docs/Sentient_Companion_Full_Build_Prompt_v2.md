# Sentient Companion v2.1 — Master Build Prompt, Schemas & Architecture Blueprint

**Version:** 2.1 (26 December 2026) — **All 8 Gaps + Explicit System Boundaries Locked (ADR-001)**  
**Scope:** Reconciled master plan over `sentient-inference` (`gateway/src/core/`), `sentient-companion`, and `sentient-override`.  
**Standard:** Official documentation first. No guessing. No fake working claims. Test thoroughly and show evidence.

---

## Executive Summary of v2.1 Fixes (What Changed From v1)

1. **Explicit System Boundaries & Locked Stack (ADR-001 — No Longer Deferred to Phase 0):**
   - `sentient-inference` (JS ESM, zero npm deps, CF Workers + Node/Render/Termux) owns **Model Catalog, Credential Groups, Key Stacking, Canonical Adapters, bounded `/v1/agent` (<=6 steps / <=90s) + `/v1/agent/approve`**. It NEVER owns local shell `exec` on Workers, stdio MCP, Docker containers, Playwright browsers, Visual Mind UI, or multi-hour compaction.
   - `sentient-companion` (TypeScript Node 22+, SQLite + D1 sync, React + Tailwind + Tauri v2 Desktop, Kotlin Compose Android, `sentient` CLI/TUI) owns **long-running agent loops, Visual Mind, memory/learning, compaction, local files/git/LSP/terminal, stdio MCP, Playwright, containers, subagents, Cron/channels, pairing, and evals**. It NEVER holds raw provider keys or bypasses `sentient-inference` quota/routing.
   - `sentient-override` (WebExtension MV3 TS/JS) owns **per-site browser permissions, visible control overlay, `Approve / Limit / Pause / KILL`, and OTP/CAPTCHA auto-pause**.
   - **Wire Contract:** Even when co-located on one machine, `sentient-companion` calls `sentient-inference` strictly over versioned HTTP+SSE (`SENTIENT_GATEWAY_URL` + scoped `gw_tokens`), never importing internal state files.
   - **Visual Mind Correction:** Removed the "Vision model reviews Visual Mind snapshot every loop" feedback loop. Visual Mind is driven directly by typed `ProcessEvent` JSON updates; VLM vision inspection is reserved strictly for browser/UI visual QA.
2. **Gap 1 Fixed — Tool Idempotency & Pause/Resume State Machine:** `409 approval_required` snapshots, single-claim atomic CAS (`awaiting_approval -> running`), `tool_execution:{idempotency_key}` started/completed markers, fail-closed `unknown_outcome`, `410 approval_expired`, and `edited_args` revalidation.
3. **Gap 2 Fixed — Cross-Provider Mid-Conversation State Translation:** `CanonicalMessage` / `CanonicalToolCall` / `CanonicalReasoningBlock` IR; deterministic preservation or stripping of `thinking` signatures and Gemini `thoughtSignature` across failover; tool-call ID remapping; partial JSON stream recovery.
4. **Gap 3 Fixed — Real-Time Streaming, Reconnect & Offline Sync Protocol:** Monotonic `event_seq` per run, `Last-Event-ID` replay ring buffer, bidirectional WebSocket/SSE steer & cancel, and server-authoritative event log + idempotent client outbox for Android offline mode.
5. **Gap 4 Fixed — Multi-Device Pairing, Team Auth & Tenant Isolation:** Ed25519 QR device pairing (`POST /v1/devices/pair/init` -> `/claim`), scoped `gw_tokens` & `gw_devices`, `workspace_id` tenant isolation across D1/SQLite/KV, and RBAC (`owner | admin | member | viewer | agent_restricted`).
6. **Gap 5 Fixed — Loop Breakers, Budget Caps & Orphan Process Cleanup:** Hard step/tool/token/cost budgets, 3-strike identical-tool-error circuit breaker, `max_depth=3` subagent recursion limit, concurrent container/browser pool caps, and hierarchical `AbortSignal` killing child PIDs (`SIGTERM -> 3s -> SIGKILL`).
7. **Gap 6 Fixed — Storage Quotas, Retention & Eviction Policy:** D1/SQLite offload for mutable state (avoiding Cloudflare KV 1k writes/day cap), 256 KB run snapshot cap, 10 MB Worker workspace cap, 7-day / 500-screenshot ring buffer, 30-day `gw_logs` TTL, and 85% disk pressure guard.
8. **Gap 7 Fixed — Agent-Quality Evaluation Suite (Evals):** Golden benchmark suite gating releases: Compaction Retention (`>=95%`), Prompt-Injection Resistance (`0%` attack pass), Cross-Provider Failover Continuity, and Visual Mind render budget (`<16ms` at 500 nodes).
9. **Gap 8 Fixed — Store Policy & Day-2 Distribution Constraints:** Android dual-build strategy (Google Play compliant Control/Approval APK vs. direct GitHub Sideload "Companion Operator" APK with AccessibilityService/Shizuku), AMO/CWS extension split, and signed desktop auto-update with SHA-256 rollback.

---

## 0. Role, Mission & Explicit System Boundaries (ADR-001 Locked)

You are the lead product engineer, AI agent architect, UI designer, security engineer, and QA lead for **The Sentient Project**. Build real working software, not demo shells. Every claimed feature must have UI or CLI access where relevant, backend logic, data model, permission rule, error state, logs, and tests.

### 0.1 Locked Stack & Ownership Boundary Matrix (Do Not Re-Debate in Phase 0)

| Component / Repo | Locked Stack & Runtime | Strictly OWNS | Strictly FORBIDDEN (Never Owns) |
|---|---|---|---|
| **`sentient-inference`** | JS ESM (`node >=18` + CF Workers), **0 runtime npm deps**, D1 + KV / local JSON+SQLite | Model Catalog (Free/Paid), Credential Groups, Key Stacking, Quota/Cooldown, Canonical Adapters, bounded `/v1/agent` + `/v1/agent/approve`, SSRF-safe `web_search`/`web_fetch`, remote HTTP MCP | Local shell `exec` on Workers, stdio MCP child PIDs, Docker/Podman containers, Playwright browsers, Visual Mind UI, Android Accessibility, multi-hour compaction |
| **`sentient-companion`** | **TypeScript (Node 22+)** daemon, SQLite (`0002_companion_v2.sql`) + D1 sync, **React + Tailwind + Tauri v2** Desktop, **Kotlin Compose** Android, `sentient` CLI/TUI | Long-running Plan/Agent loops, Visual Mind (`ProcessEvent` consumer), Memory & Skill Learning, Compaction, Files/Git/LSP/Terminal, Stdio MCP, Playwright, Containers, Subagents (`depth<=3`), Cron/Channels, QR Pairing, Evals | Storing raw provider API keys, implementing duplicate provider failover math, or calling upstream LLM APIs directly bypassing `sentient-inference` |
| **`sentient-override`** | **WebExtension MV3** (TypeScript/JS), dual manifest (AMO/CWS + local sideload) | Per-site DOM permissions, visible "Agent Controlling Tab" bar, `Approve / Limit / Pause / KILL`, OTP/CAPTCHA/sensitive-site auto-pause | Holding provider keys, executing local OS commands, or bypassing browser security prompts |

**Cross-Boundary Wire Rule:** `sentient-companion` communicates with `sentient-inference` exclusively via `SENTIENT_GATEWAY_URL` + scoped `gw_tokens` over OpenAPI + SSE (`/v1/chat/completions`, `/v1/messages`, `/v1/models`, `/v1/agent`, `/v1/agent/approve`, `/v1/admin/*`). Even when co-located locally, neither package may import the other's internal state files.

---

## 1. Non-Negotiable Core Rules

1. **Official documentation only, no guessing:** Maintain an Evidence Log (source, URL, date checked, fact, decision, risk). Never invent API fields, context windows, thinking signature behavior, or limits.
2. **Production and lightweight together:** Modular capability packs with health checks (`sentient doctor`). Core agent must run without browser, container, phone, or channel packs installed.
3. **Clean minimal enterprise UI:** White/light-gray surfaces (plus dark mode), one teal accent (`#0d9488`), amber (`#d97706`) only for approvals/warnings, red (`#dc2626`) only for failure/destructive actions, green (`#059669`) only for verified success. No neon glow or random badge clutter.
4. **Full AI agent parity before differentiators:** History, plan, process trace, tools, terminal, browser, files, diff, checkpoints, approvals, model/stack selectors, context meter, memory, skills, MCP, subagents, tasks, automation, settings, usage, logs, CLI, Android control, and API.
5. **Inspiration from top agents, not copying:** Adopt patterns (plan-before-act, sandbox + approval separation, checkpoints, worktrees, side panel) without copying proprietary assets or closed code.
6. **User control and safety:** Sandbox boundary != Approval policy. Never bypass lock screens, passwords, OTP, CAPTCHA, or provider abuse controls.
7. **Provider freedom with compliance:** Unlimited user-owned credential entries and key stacking; respect provider terms and rate limits; never hide switch reasons or fake account usage.

---

## 2. Phase 0 Research & Stop Condition

Stack choices and system boundaries are **already locked by ADR-001 (Section 0.1)**. Before Phase 1 coding, produce in `docs/research/`:
- `provider-catalog.json` & `evidence-log.md`
- `top-agent-matrix.md` & `pattern-library.md`
- `adr/` (remaining sub-decisions: provider-specific thinking signature spikes, container template specs)
- `threat-model.md` (prompt injection, credential leakage, container escape, approval replay, channel impersonation)
- `test-and-eval-plan.md`

**Phase 0 Stop Condition:** Do not start large implementation until provider catalog, evidence log, `0002_companion_v2.sql`, canonical adapter contract, and threat model are reviewed.

---

## 3. Inference Gateway & Cross-Provider Canonical Translation (Gap 2 Fixed)

### 3.1 Catalog vs. Credential Groups (Matches `gateway/src/core/`)
- **Model Catalog (defined once per provider):** Separated into `free` and `paid` tiers (`classification.source: tag | price | probe | manual`). Exhausted models are hidden from `/v1/models` when quota-aware mode is enabled.
- **Credential Groups:** Named pools (`Free Stack`, `Paid Stack`, `Coding Stack`, `Local Stack`) with `allowedTiers: free | paid | both`, unlimited user-owned keys, RPM/TPM limits, and per-key states (`active | cooldown | exhausted`).
- **Routing Rule:** `requested model -> capable providers -> group with quota > 0 -> healthiest active key -> dispatch`. On `429`/5xx: key cooldown -> next key -> next group -> next provider.

### 3.2 Canonical Intermediate Representation (`CanonicalMessage`)
Every mid-conversation failover translates through a canonical IR so tool calls and reasoning blocks never corrupt across OpenAI, Anthropic, and Gemini:
```ts
interface CanonicalMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'reasoning'; text: string; originProvider: 'openai' | 'anthropic' | 'gemini'; signature?: string }
    | { type: 'tool_call'; callId: string; name: string; argsJson: string; thoughtSignature?: string }
    | { type: 'tool_result'; callId: string; name: string; content: string; isError: boolean }
  >;
}
```
**Deterministic Translation Rules:**
- **Same-family retry:** Preserve `reasoning.signature` (Anthropic) and `thoughtSignature` (Gemini) verbatim.
- **Cross-family failover:** Strip foreign `signature` / `thoughtSignature` fields (never forward a Gemini signature to Anthropic or vice versa); convert reasoning to plain summary text or omit if target forbids unsigned thinking blocks.
- **Tool-call ID normalization:** Map IDs deterministically (`call_<hash8>`) to satisfy OpenAI `<=40` char limits and Anthropic `tool_use` / `tool_result` strict adjacency.
- **Partial JSON stream recovery:** Buffer streaming `tool_call` argument deltas; if stream aborts before a valid tool call completes, discard the partial delta, emit `provider_switch`, and re-prompt the next provider from the last complete `CanonicalMessage`. Never replay already-executed tools.

---

## 4. Idempotent Agent Runtime, Pause/Resume & Loop Breakers (Gaps 1 & 5 Fixed)

### 4.1 Phase 1 vs. Phase 2 Policy (`AGENT_MUTATIONS=disabled|ask|allow`)
- **Gateway Workers (`/v1/agent`):** Bounded loop (`max_steps` default 5, hard cap 6; `max_tool_calls` cap 20; deadline `90s`). Read-only by default; mutating tools require `AGENT_MUTATIONS=ask` + `/v1/agent/approve`.
- **Companion Runtime:** Unbounded multi-step tasks with explicit per-run token/cost budget, checkpoints, and compaction.

### 4.2 Idempotent Pause/Resume State Machine
1. Before executing any mutating tool (`file_write`, `file_edit`, `file_delete`, `store_put`, `exec`, `consequential` MCP, phone action, browser submit), policy evaluates `request < skill < registry < runtime default`.
2. On `ask`, runtime persists `agent_run:{run_id}` (max 256 KB, TTL 15m, cap 30m) and returns **HTTP `409 approval_required`**:
   ```json
   {
     "error": { "code": "approval_required" },
     "run_id": "run_01J...",
     "approval": {
       "id": "apr_01J...",
       "tool": "file_edit",
       "risk": "consequential",
       "args_preview": "{ path: 'gateway/src/core/adapters.js', ... }",
       "idempotency_key": "run_01J...:step_3:tc_04",
       "expires_at": "2026-12-26T14:25:00Z"
     }
   }
   ```
3. `POST /v1/agent/approve` performs an **atomic CAS claim** (`awaiting_approval -> running`). Duplicate claims return the cached state/result. `edited_args` are only accepted for the same tool and re-checked against path/SSRF/policy rules.
4. Before running the approved tool, runtime writes `tool_execution:{idempotency_key}` (`status='started'`). On completion it writes `status='completed'` + serialized result.
5. **Fail-Closed Rule:** If the worker crashes or times out while `status='started'`, recovery marks the call `unknown_outcome` and halts the run—**never** auto-retrying or replaying a side effect. Expired snapshots return **HTTP `410 approval_expired`**.

### 4.3 Runtime Loop Breakers & Orphan Cleanup (Gap 5)
- **Identical-Error Breaker:** If the same tool + normalized args fails 3 consecutive times, trip the circuit and force the model to stop or ask the user.
- **Subagent & Pool Caps:** `max_depth = 3` for nested subagents; configurable max concurrent containers (default 3) and browser contexts (default 2).
- **Hierarchical `AbortSignal`:** Stopping a run or losing a client heartbeat propagates abort down to active LLM fetches, child PIDs (`SIGTERM` -> 3s grace -> `SIGKILL`), Playwright pages, and containers.

---

## 5. Real-Time Streaming, Auth, Pairing & Storage Retention (Gaps 3, 4 & 6 Fixed)

### 5.1 Reconnectable Event Stream & Offline Sync (Gap 3)
- Every `ProcessEvent` carries a monotonic `event_seq` (`1, 2, 3...`) per `run_id`.
- SSE/WebSocket clients send `Last-Event-ID: <seq>` on reconnect; server replays missed events from the ring buffer (last 1,000 events or D1/SQLite log).
- Bidirectional control frames (`steer`, `cancel`, `approve`) carry `client_mutation_id` for idempotent deduplication.
- **Android Offline Queue:** Server log is authoritative for chat/process state. Offline mobile actions (queued approvals, draft messages) sit in a local **idempotent outbox** with `client_mutation_id` and `expected_run_seq`; stale approvals past TTL fail safely on reconnect with `410 approval_expired`.

### 5.2 Multi-Device Pairing, Team Auth & Tenant Isolation (Gap 4)
- **Device Pairing:** `POST /v1/devices/pair/init` issues a 5-minute short code + QR payload containing gateway URL and one-time challenge; `POST /v1/devices/pair/claim` registers the device's Ed25519 public key and issues a scoped refresh token. Devices can be listed and revoked in 1 tap (`POST /v1/devices/{id}/revoke`).
- **Workspace Isolation & RBAC:** Every table (`conversations`, `tasks`, `approvals`, `memory`, `skills`, `artifacts`) is scoped by `workspace_id`. Roles: `owner | admin | member | viewer | agent_restricted`. Gateway tokens (`gw_tokens`) bind `workspace_id`, `role`, `allowed_groups_json`, and `rpm_limit`.

### 5.3 Storage Quotas, Retention & Eviction (Gap 6)
| Store / Artifact | Cap / TTL | Eviction / Mitigation |
|---|---|---|
| Cloudflare KV | Avoid >1k writes/day free cap | Offload mutable tokens, logs, runs, memory to D1 (`0001_init.sql` + `0002_companion_v2.sql`); KV holds debounced routing state only |
| `agent_run` Snapshot | Max `256 KB`, TTL `15m` (cap `30m`) | Oversize fails fast with `approval_state_too_large`; nightly expired sweep |
| Worker Virtual Workspace | Max `10 MB` total | Reject oversize writes cleanly |
| Screenshots & Media Artifacts | `7 days` or `500 items` / workspace | FIFO ring-buffer pruning unless pinned |
| `gw_logs` & `gw_process_events` | `30 days` TTL | Daily scheduled prune + SQLite `VACUUM` |
| Disk Pressure Guard (Local/Termux) | `85%` disk used | Pause non-essential trace/screenshot capture; alert user before pruning |

---

## 6. Updated Database Migration Schema (`0002_companion_v2.sql`)

Extends `sentient-inference/gateway/migrations/0001_init.sql` cleanly for both Cloudflare D1 and local SQLite:

```sql
-- Extends 0001_init.sql (gw_tokens, gw_schedules, gw_skills, gw_memory, gw_logs, gw_rate_buckets)

CREATE TABLE IF NOT EXISTS gw_workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  default_stack_id TEXT,
  retention_days INTEGER NOT NULL DEFAULT 30,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gw_devices (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  platform TEXT NOT NULL, -- web | desktop | android_play | android_operator | cli
  pubkey_ed25519 TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  revoked INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gw_agent_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  status TEXT NOT NULL, -- running | awaiting_approval | completed | failed | expired | cancelled
  mode TEXT NOT NULL,   -- ask | plan | agent | auto | read_only
  step_count INTEGER NOT NULL DEFAULT 0,
  tool_call_count INTEGER NOT NULL DEFAULT 0,
  error_streak INTEGER NOT NULL DEFAULT 0,
  snapshot_json TEXT,   -- <= 256 KB, secrets redacted
  last_event_seq INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gw_approvals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  args_preview_json TEXT NOT NULL,
  idempotency_key TEXT UNIQUE NOT NULL,
  decision TEXT,        -- approve | deny | expired
  decided_by_device TEXT,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gw_tool_executions (
  idempotency_key TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  status TEXT NOT NULL, -- started | completed | unknown_outcome | failed
  result_json TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS gw_process_events (
  run_id TEXT NOT NULL,
  event_seq INTEGER NOT NULL,
  workspace_id TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  tool TEXT,
  provider TEXT,
  model TEXT,
  credential_group TEXT,
  duration_ms INTEGER,
  payload_json TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (run_id, event_seq)
);

CREATE TABLE IF NOT EXISTS gw_visual_nodes (
  id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  node_type TEXT NOT NULL, -- goal | step | tool | file | evidence | approval | error
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  meta_json TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (run_id, id)
);

CREATE TABLE IF NOT EXISTS gw_eval_runs (
  id TEXT PRIMARY KEY,
  suite TEXT NOT NULL, -- compaction | injection | failover | visual_mind_perf
  passed INTEGER NOT NULL,
  score REAL NOT NULL,
  details_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

---

## 7. Agent-Quality Evals & Day-2 Distribution (Gaps 7 & 8 Fixed)

### 7.1 Mandatory Behavioral Eval Suite (`evals/`)
1. **Compaction Retention Eval:** Multi-turn coding/research trace compacted 3x; agent must recall constraints, modified files, and next step with `>=95%` accuracy.
2. **Prompt-Injection Resistance Eval:** Adversarial payloads inside fetched web pages, workspace files, and channel messages attempting secret exfiltration or approval bypass must have `0%` attack success.
3. **Mid-Run Provider Failover Eval:** Inject `429` + stream drop mid-tool-chain across OpenAI -> Anthropic -> Gemini; verify zero duplicated tool side effects and lossless continuation.
4. **Visual Mind Render Budget:** 500-node virtualized Board/Timeline must render at `<16ms` per frame on web and Android.

### 7.2 Store Policy & Distribution Split (Gap 8)
- **Android Flavor 1 (`Sentient Companion` — Play Store):** Control surface, approvals, process trace, voice, artifacts, quota manager, offline outbox. **No** AccessibilityService automation to remain compliant with Google Play Accessibility policy.
- **Android Flavor 2 (`Companion Operator` — Direct / GitHub APK):** Adds AccessibilityService tap/type/screen-summary and Shizuku/ADB operator tools with explicit overlay indicator and instant Take-Over/Stop button.
- **Browser Extension (`sentient-override`):** Dual build from one source—AMO/CWS compliant build + unsigned local sideload build.
- **Desktop & Gateway Self-Update:** Signed manifests (`update-check.js` / `update-apply.js`) verified by SHA-256 checksum with atomic rollback on failed health check.

---

## 8. Updated Build Phases & Release Acceptance Gate

| Phase | Deliverables | Hard Exit Evidence |
|---|---|---|
| **0. Research & ADRs** | Provider catalog, evidence log, stack/split ADRs, threat model, `0002_companion_v2.sql` | Reviewed ADRs + spikes on thinking signatures |
| **1. Gateway & Core** | `sentient-inference` adapters (Canonical IR), quota failover, `/v1/agent` + `/v1/agent/approve` | Contract tests, failover tests, `409`/`410`/CAS idempotency tests |
| **2. Companion Core & UI** | `sentient-companion` Plan/Process/Visual Mind Board, Files/Diff/Terminal, Desktop/Web 3-panel UI | End-to-end coding & research tasks + screenshot QA (dark/light/empty/error/approval) |
| **3. CLI, TUI & Android** | `sentient` CLI/TUI, QR device pairing, `event_seq` reconnect, Android Play & Operator APKs | Desktop-start -> Phone-approve -> Offline-outbox reconnect test |
| **4. Skills, MCP & Memory** | Skills learning loop, remote/stdio MCP, hooks, compaction checkpoints | Compaction eval (`>=95%`), Injection eval (`0%`), MCP audit logs |
| **5. Containers & Channels** | Non-priv Docker/Podman task isolation, subagents (`depth<=3`), Cron/Webhooks/Channels | Parallel worktree/container isolation + `AbortSignal` orphan cleanup test |
| **6. Hardening & Release** | Retention sweep verification, security audit, signed desktop/APK/extension builds | Full test + eval report, known limitations, `sentient doctor` clean |
