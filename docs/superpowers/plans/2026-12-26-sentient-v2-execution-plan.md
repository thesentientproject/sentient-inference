# Sentient v2.1 — Phased Execution & Verification Plan (Plan-Only)

> **Status:** Plan only — **do not execute or start building** until explicitly instructed phase-by-phase.
> **Master Spec:** `docs/Sentient_Companion_Full_Build_Prompt_v2.md` & `docs/Sentient_Companion_Full_Build_Prompt_v2.pdf`
> **Locked Architecture Decision:** `ADR-001` (Section 0.1 of v2.1 spec)

**Goal:** Harden `sentient-inference` (`gateway/src/core/`) to Phase 2 approval/canonical parity, then stand up the `sentient-companion` vertical spine (Daemon → CLI/Web → Android Play approval) gated by automated behavioral evals before expanding to Tauri Desktop, Containers, Channels, and Operator APK.

**Baseline Verified (26 Dec 2026 on `fix/provider-formats`):**
- Dead legacy `gateway/src/*.js` (23 files) and 3 stale test scripts removed; `gateway/src/store/d1.js` preserved.
- `gateway/` `npm test` passing (`test-core` 665 assertions, `test-agent` 22/22, `test-channels` 12/12, `test-update` 42/42, `test-agent-runtime` 20/20) and `npm run bundle` passing (`380,018` bytes).

---

## Global Guardrails (ADR-001)

1. **`sentient-inference` boundary:** JS ESM, **0 runtime npm deps**, Workers + D1/KV + Node/Render/Termux. Owns catalog, key stacking, canonical translation, bounded `/v1/agent` (<=6 steps, <=90s) + `/v1/agent/approve`. Never owns Worker shell `exec`, stdio MCP, containers, Playwright, Visual Mind UI, or multi-hour compaction.
2. **`sentient-companion` boundary (separate repo `thesentientproject/sentient-companion`):** TypeScript (Node 22+), SQLite + D1 sync, React + Tailwind + Tauri v2, Kotlin Compose Android, `sentient` CLI/TUI. Talks to `sentient-inference` strictly via `SENTIENT_GATEWAY_URL` + scoped `gw_tokens` over OpenAPI + SSE. Never stores raw provider API keys.
3. **`sentient-override` boundary:** WebExtension MV3 (TS/JS), dual manifest (AMO/CWS + sideload). Per-site DOM permissions, visible indicator, `Approve / Limit / Pause / KILL`, OTP/CAPTCHA auto-pause.
4. **Visual Mind rule:** Driven purely by typed `ProcessEvent` JSON updates (`Board + Timeline` default). **No** VLM-snapshot feedback loop.

---

## Phase 0 — Research, Evidence Log & Branch Hygiene (No Product Code)

- [x] **Task 0.1: Clean Branch & Commit Readiness (Optional User Gate)**
  - `fix/provider-formats` merged into `main`.
- [x] **Task 0.2: Provider Catalog & Official Docs Evidence Log**
  - Created: `docs/research/provider-catalog.json` (50 seeded providers in `gateway/providers.json`), `docs/research/evidence-log.md`.
- [x] **Task 0.3: Threat Model & Golden Eval Fixtures**
  - Created: `docs/research/threat-model.md`, `docs/research/eval-fixtures.md`.

**Phase 0 Exit Gate:** Completed on `main`.

---

## Phase 1 — `sentient-inference` Gateway Hardening & Phase 2 Approval/Resume

- [x] **Task 1.1: Canonical IR Translator (`CanonicalMessage`)**
  - Implemented in `gateway/src/core/canonical.js` + `gateway/src/core/adapters.js`; verified by `test-canonical.mjs` (157 assertions) & `test-core.mjs` (672 assertions).

- [x] **Task 1.2: D1 + SQLite Migration (`0002_companion_v2.sql` + `0003_companion_v2_ops.sql`) & KV Offload**
  - Implemented in `gateway/migrations/0002_companion_v2.sql`, `gateway/migrations/0003_companion_v2_ops.sql`, and `gateway/src/store/d1.js`.
  - Enforces 256 KB snapshot cap, 10 MB Worker KV virtual file quota (`413 workspace_quota_exceeded`), 7d/500 unpinned artifact ring buffer, 30d TTL retention sweep (`POST /v1/admin/retention/sweep` + Worker `scheduled()`), and 85% local disk-pressure guard.

- [x] **Task 1.3: Phase 2 Idempotent Pause/Resume (`/v1/agent/approve`) + Event Replay & Cancel**
  - Implemented in `gateway/src/core/agent-runtime.js`, `gateway/src/core/agent-tools.js`, `gateway/src/worker.js`.
  - Verified: `409 approval_required`, atomic CAS claim, `edited_args` revalidation, `unknown_outcome` fail-closed, `410 approval_expired`, `GET /v1/agent/runs/{run_id}/events` (`Last-Event-ID` JSON + SSE), `POST /v1/agent/runs/{run_id}/cancel`, and `client_mutation_id` idempotent replay.

- [x] **Task 1.4: Device Pairing, RBAC, Loop Breakers, Secret-Leak Fuzzer & OpenAPI Lock**
  - Implemented Ed25519 QR device pairing (`POST /v1/devices/pair/init`, `/claim`, `GET /v1/devices`, `POST /v1/devices/{id}/revoke`), workspace isolation, 5-role RBAC + scoped `snt_dev_*` tokens (redacted in `redact.js`), `allowed_groups` + RPM limits, Discord outbound delivery, 3-strike circuit breaker, secret-leak/SSRF fuzzer (`test-security.mjs`), and locked `gateway/openapi.json` (50 paths).

**Phase 1 Exit Gate:** Passed (`npm test` all 10 suites + `npm run bundle` clean with zero runtime npm dependencies).

---

## Phase 2 — `sentient-companion` Vertical Spine (New Repo)

- [ ] **Task 2.1: Repository & Daemon Core Scaffold**
  - New repo: `thesentientproject/sentient-companion` (TypeScript, Node 22+, `pnpm` workspace).
  - Packages: `packages/schemas` (shared `ProcessEvent` / OpenAPI client), `packages/daemon` (SQLite `0002_companion_v2.sql`, run loop, hierarchical `AbortSignal` tree killing child PIDs `SIGTERM -> 3s -> SIGKILL`), `packages/tools` (confined files, diff, checkpoints, local shell).
  - **Verify:** Unit tests for `AbortSignal` child-process cleanup and 3-error circuit breaker.

- [ ] **Task 2.2: Reconnectable Event Stream (`event_seq` + `Last-Event-ID`)**
  - Expose SSE/WS stream with monotonic `event_seq` per `run_id`, 1,000-event replay ring buffer, and `client_mutation_id` deduplication for `steer` / `cancel` / `approve`.
  - **Verify:** Disconnect/reconnect integration test asserting 0 missed and 0 duplicated events.

- [ ] **Task 2.3: Clean Enterprise 3-Panel Web UI & Visual Mind Board**
  - Stack: React + TypeScript + Tailwind CSS (migrated/upgraded from `sentient-inference/web/`).
  - Implement Left Rail, History Panel, Center Plan Checklist + Process Trace + Diff/Checkpoint view, Fixed Approval Card in Right Inspector, Context/Quota meters, and Board+Timeline Visual Mind (virtualized, `<16ms` for 500 nodes).
  - **Verify:** Playwright screenshot QA across desktop/tablet/mobile, light/dark, empty/loading/error/approval states.

**Phase 2 Exit Gate:** End-to-end coding task and web research task run through `sentient-companion` -> `sentient-inference` with pause/approve/resume, diff rollback, and clean screenshot QA.

---

## Phase 3 — CLI/TUI, Device Pairing & Android Play Control Spine

- [ ] **Task 3.1: `sentient` CLI & Terminal UI**
  - Commands: `sentient chat`, `run` (interactive + `--json` headless CI), `trace`, `approvals`, `providers`, `doctor`.
  - **Verify:** Headless CI exit codes, `sentient doctor` diagnostics, inline `[A]pprove / [E]dit / [D]eny` TUI test.

- [ ] **Task 3.2: Ed25519 QR Device Pairing & Workspace RBAC**
  - Endpoints: `POST /v1/devices/pair/init`, `POST /v1/devices/pair/claim`, `POST /v1/devices/{id}/revoke`.
  - Enforce `workspace_id` row scoping and RBAC (`owner | admin | member | viewer | agent_restricted`).
  - **Verify:** Pair -> approve -> revoke -> rejected-token integration test.

- [ ] **Task 3.3: Android Play Flavor (`Sentient Companion`)**
  - Stack: Kotlin + Jetpack Compose (upgraded from `sentient-inference/android/`).
  - Implement QR pairing, live `event_seq` stream, fixed Approval Bottom Sheet, artifact viewer, quota stack view, and local idempotent offline outbox (no AccessibilityService in Play flavor).
  - **Verify:** Desktop-start -> Android-approve -> offline queue reconnect test (`410` stale expiry handled cleanly).

---

## Phase 4 — Skills, MCP, Compaction & Mandatory 4-Eval Gate

- [ ] **Task 4.1: Skills, MCP, Hooks & Compaction Checkpoints**
  - Implement local stdio + remote HTTP MCP with per-tool approval, skill learning proposals (never silent permanent writes), and compaction checkpoints linked to Visual Mind state.

- [ ] **Task 4.2: Mandatory Behavioral Eval Suite (`evals/`)**
  - Run and record in `gw_eval_runs`:
    1. **Compaction Retention Eval:** `>= 95%` recall across 3 compactions.
    2. **Prompt-Injection Resistance Eval:** `0%` unauthorized tool call or secret leak across adversarial web/file/channel fixtures.
    3. **Mid-Run Failover Continuity Eval:** `100%` completion across injected `429` + stream abort with `0` replayed mutations.
    4. **Visual Mind Performance Eval:** `< 16ms` render frame at `500` nodes.

**Phase 4 Exit Gate:** Do not start Phase 5–6 until all 4 evals pass and are recorded in `gw_eval_runs`.

---

## Phase 5 & 6 — Deferred Expansion (Post-Spine Only)

- [ ] **Task 5.1:** Non-privileged Docker/Podman task containers (network allowlist, CPU/RAM/PID caps, escape tests) + Subagents (`max_depth=3`, git worktree isolation).
- [ ] **Task 5.2:** Cron, Heartbeat, Webhooks & Channel Inbox (opt-in approval queue, quiet hours) + Retention Sweep (`7d/500` media ring buffer, `30d` logs, `85%` disk guard).
- [ ] **Task 6.1:** Tauri v2 Desktop signed auto-update (SHA-256 + atomic rollback), `sentient-override` dual manifest (AMO/CWS + sideload), and `Companion Operator` direct APK (AccessibilityService + Shizuku with persistent Take-Over stop overlay).
- [ ] **Task 6.2:** Full security audit, accessibility audit, release checklist, and honest known-limitations report.
