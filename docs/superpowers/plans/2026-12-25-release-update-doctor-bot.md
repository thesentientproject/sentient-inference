# Release Update System with Doctor Bot (GitHub Releases)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the deployed companion (Android direct-APK/enterprise, web static, and gateway Worker/self-hosted) check GitHub Releases in a separate companion repo, report updates through a doctor bot, and apply self-hosted gateway updates only after explicit admin approval with checksum verification, backup/rollback, and audit.

**Architecture:** Each installation runs the backend locally (in the app or on the host); there is no per-platform central server. The separate companion repo is the release source of truth and publishes `update-manifest.json` plus platform artifacts in GitHub Releases. The gateway (this repo) exposes a public, rate-limited update-check endpoint and a doctor bot in both chat (Telegram first, Discord/Slack later) and the local web page. It verifies the manifest/asset, keeps a short-lived single-use approval, and applies updates only where a safe local swap/restart exists (Node/Docker backend). The Android/APK client gets a version/link prompt and user-confirmed install; the web client gets a version prompt/reload after the static build is deployed; a Cloudflare Worker deployment gets an approved CI/deploy workflow, not a runtime code swap. Applies are admin-gated, checksum-verified, audited, dry-run by default, and roll back on health-check failure.

**Pilot matrix:** CLI (operator/self-hosted backend), local host web page (chat + doctor panel), and third-party client app (Android APK/direct). The backend is inbuilt/local; no per-platform server deployment. Doctor bot in both chat and the local web page.

**Tech Stack:** Node 18+/20+ built-in `fetch`/`crypto`, existing ESM gateway modules, Cloudflare Workers-compatible check paths, GitHub REST API, Kotlin/Android and React/TS client contracts in the separate companion repo, SQLite/KV/JSON for approval/audit state.

**Spec:** `docs/research/cross-channel-agent-plan.md` (sections 7.7 and 10) and the user's 2026-12-25 request: all three targets, direct APK/enterprise, check + approval, separate companion repo.

## Global Constraints

- No new runtime dependencies; use built-in `fetch`/`crypto`; keep check paths Workers-compatible.
- GitHub token, if needed for a private repo, is server-side only; never in client code, chat replies, or logs.
- Applies require explicit admin approval; dry-run is the default; every apply is audited and rollback-capable.
- Verify SHA-256 (and minisign/signature when the companion repo provides one) before use; reject mismatches.
- Android cannot silently update under direct-APK/enterprise policies; require user confirmation or the installed package manager.
- Cloudflare Workers cannot swap code at runtime; use an approved CI/deploy workflow.
- Existing suites must stay green: core 612, agent 22/22, channels 12/12.

## Review Focus

1. Forged/stale/tampered release or manifest (wrong repo/tag, bad checksum, downgrade/min-version) → reject, no apply; pin tests with wrong repo/tag and checksum mismatch.
2. Approval abuse (non-admin, replay, expiry, parallel applies) → single-use TTL, bind to admin/target, global lock; tests for each.
3. Failed swap/restart/health check → backup/rollback and no half-deployed state; tests with injectable download/swap/command/health adapters.
4. Wrong platform/architecture or missing asset → clear error, no fallback to an incompatible build; manifest fixture tests.
5. Token/secret leakage in replies, logs, or client code → redaction, admin-only apply, public check returns minimal data; tests assert no token in output.

---

### Task 1: Release manifest and release-workflow contract

**Files:**
- Create: `docs/ops/companion-update.md`
- Create: `docs/ops/companion-release-workflow.yml` (template for the separate companion repo)
- Create: `gateway/scripts/fixtures/update-manifest.json`
- Test: `gateway/scripts/test-update.mjs` (manifest/version cases added here)

**Interfaces:**
- Consumes: nothing.
- Produces: manifest schema `{ schemaVersion, repo, tag, publishedAt, minVersion, platforms: [{ id, name, version, url, sha256, size, notes, assetKind }] }`, and a workflow that builds/publishes artifacts and this manifest, then creates a GitHub Release with generated checksums.

- [ ] **Step 1: Write the failing test**

```js
import { parseManifest, compareVersions } from '../src/core/update-check.js';
const manifest = parseManifest(fixture);
assert.equal(compareVersions('1.0.0', '1.1.0'), 1);
assert.throws(() => parseManifest({ ...fixture, platforms: [] }), /at least one platform/);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node scripts/test-update.mjs`
Expected: FAIL with cannot find module `update-check.js`.

- [ ] **Step 3: Implement `parseManifest`/`compareVersions` in `gateway/src/core/update-check.js`**

Semver-ish comparison supporting `v` prefixes and prerelease suffixes; reject duplicates/missing sha256/url; keep the schema strict but forward-compatible.

- [ ] **Step 4: Run test to verify it passes**

Run: `node scripts/test-update.mjs`
Expected: PASS for the manifest/version assertions.

- [ ] **Step 5: Commit**

```bash
git add docs/ops gateway/src/core/update-check.js gateway/scripts/fixtures/update-manifest.json gateway/scripts/test-update.mjs
git commit -m "feat(update): define release manifest and version comparison"
```

---

### Task 2: GitHub release checker and public check endpoint

**Files:**
- Modify: `gateway/src/core/update-check.js`
- Modify: `gateway/src/worker.js`
- Modify: `gateway/openapi.json` (then `node scripts/sync-openapi.mjs`)
- Test: `gateway/scripts/test-update.mjs`

**Interfaces:**
- Consumes: `parseManifest`/`compareVersions` from Task 1.
- Produces: `checkForUpdate({ repo, currentVersion, platform, arch, token, fetchImpl, now, cacheTtlMs }) -> UpdateStatus` and `GET /v1/update/check?platform=&arch=&current=` returning `{ updateAvailable, version, url, sha256, notes, minVersion }` without internal tokens.

- [ ] **Step 1: Write failing tests**

Mock fetch: latest release with manifest asset; assert selected platform asset, `updateAvailable`, and that a stale version returns false; assert prerelease/min-version rejection and checksum mismatch rejection.

- [ ] **Step 2: Run to verify fail**

Run: `node scripts/test-update.mjs`
Expected: FAIL (checker missing).

- [ ] **Step 3: Implement `checkForUpdate` and the GET route**

Fetch `/repos/{repo}/releases/latest` (or pinned tag), read the manifest asset, select by `platform`/`arch`, verify SHA-256, cache briefly. Add the Worker route with public minimal data and admin-only apply kept separate.

- [ ] **Step 4: Run to verify pass**

Run: `node scripts/test-update.mjs && npm run test:unit`
Expected: update tests pass; core 612 still passes.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/core/update-check.js gateway/src/worker.js gateway/openapi.json gateway/src/openapi-json.js gateway/scripts/test-update.mjs
git commit -m "feat(update): add release checker and public check endpoint"
```

---

### Task 3: Doctor bot commands and single-use approvals

**Files:**
- Create: `gateway/src/core/doctor-bot.js`
- Modify: `gateway/src/core/channels.js` (intercept `/doctor`, `/update`, `/update approve <id>` before the agent loop)
- Modify: `gateway/scripts/test-channels.mjs` (doctor cases)
- Test: `gateway/scripts/test-update.mjs` (bot/approval cases)

**Interfaces:**
- Consumes: `checkForUpdate`, `parseManifest`.
- Produces: `parseDoctorCommand(text)` and `createDoctorBot({ checker, isAdmin, store, fetchImpl, now, audit }) -> { handle(message) }`; reply includes version, notes, checksum, and either an apply prompt (self-hosted) or a download link (app clients).

Approval record: `{ id, releaseTag, assetName, sha256, target, requestedBy, adminChatId, expiresAt, consumed }` in the existing KV/store, TTL 15 minutes, single-use, bound to the approving admin chat.

- [ ] **Step 1: Write failing tests**

Non-admin `/update` is refused; admin `/update` creates a pending approval and replies with a prompt; `/update approve <id>` applies/consumes once; second approve is rejected; expired approval is rejected; reply never contains the GitHub token.

- [ ] **Step 2: Run to verify fail**

Run: `node scripts/test-update.mjs`
Expected: FAIL (doctor bot missing).

- [ ] **Step 3: Implement commands/approval store**

Intercept commands in `channels.js` before `runAgentLoop`; use the existing `store.memoryKv`/KV; support Telegram first and keep the normalizer contract for Discord/Slack.

- [ ] **Step 4: Run to verify pass**

Run: `node scripts/test-update.mjs && node scripts/test-channels.mjs`
Expected: update tests pass; channels 12/12 still pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/core/doctor-bot.js gateway/src/core/channels.js gateway/scripts/test-update.mjs gateway/scripts/test-channels.mjs
git commit -m "feat(update): add doctor bot with single-use approvals"
```

---

### Task 4: Safe apply/rollback for self-hosted gateway

**Files:**
- Create: `gateway/src/core/update-apply.js`
- Modify: `gateway/src/core/doctor-bot.js` (call the updater)
- Modify: `gateway/scripts/test-update.mjs`
- Test: `gateway/scripts/test-update.mjs`

**Interfaces:**
- Consumes: approved manifest/asset from Task 3.
- Produces: `createUpdater({ fetchImpl, download, replace, runCommand, checkHealth, now, logger }) -> { dryRun(manifest), apply({ approvalId, adminToken }) -> ApplyResult }`; default `dryRun`, apply only with a valid unused approval and admin token.

Production adapters: download to temp, verify SHA-256, backup current bundle/container, atomic swap, restart via configured systemd/Docker command, health-check `/health`, rollback on failure, hold an update lock, write audit JSON/KV. Cloudflare Workers return the approved deploy workflow instead of runtime swapping.

- [ ] **Step 1: Write failing tests**

Dry-run performs no changes; apply without approval/with wrong token/with checksum mismatch fails; successful apply swaps and health-checks; failed health check restores backup and reports rollback; concurrent applies are locked.

- [ ] **Step 2: Run to verify fail**

Run: `node scripts/test-update.mjs`
Expected: FAIL (updater missing).

- [ ] **Step 3: Implement updater with injectable adapters**

No destructive default; all side effects go through adapters so tests run without touching the real gateway.

- [ ] **Step 4: Run to verify pass**

Run: `node scripts/test-update.mjs`
Expected: all apply/rollback/lock tests pass.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/core/update-apply.js gateway/src/core/doctor-bot.js gateway/scripts/test-update.mjs
git commit -m "feat(update): add checksum-verified apply with rollback"
```

---

### Task 5: Client contract and reference checker

**Files:**
- Create: `tools/update-check.mjs` (standalone, zero-dependency checker/CLI)
- Modify: `docs/ops/companion-update.md`
- Create: `web/update-panel.js` or equivalent local panel snippet (doctor/update status + approval handoff)
- Test: `gateway/scripts/test-update.mjs` (CLI/contract cases)

**Interfaces:**
- Produces: `node tools/update-check.mjs --platform android --arch arm64 --current 1.0.0 --json` printing update/link/checksum or "up to date"; CLI/local-web/third-party-app notes: Android direct-APK checks versionCode/signature and opens the download for user confirmation (no silent install); the local web page calls the public check and shows a reload/update prompt; the CLI checks the local backend/release and can print the apply/rollback plan.

The separate companion repo owns the actual Android/web code; this task supplies the contract, CLI, and reference implementation to port or embed.

- [ ] **Step 1: Write failing test**

Run the CLI against a fixture manifest served by a local HTTP server; assert it reports the newer Android APK and prints the verified URL/SHA-256, and exits non-zero on checksum mismatch.

- [ ] **Step 2: Run to verify fail**

Run: `node scripts/test-update.mjs`
Expected: FAIL (CLI missing).

- [ ] **Step 3: Implement the CLI and document the client contract**

Use the same `checkForUpdate`/manifest code; keep tokens server-side only.

- [ ] **Step 4: Run to verify pass**

Run: `node scripts/test-update.mjs`
Expected: CLI contract tests pass.

- [ ] **Step 5: Commit**

```bash
git add tools/update-check.mjs docs/ops/companion-update.md gateway/scripts/test-update.mjs
git commit -m "docs(update): define Android/web update contract and CLI"
```

---

### Task 6: End-to-end pilot, docs, and green suites

**Files:**
- Modify: `gateway/scripts/test-update.mjs` (pilot with a local fixture release server)
- Modify: `gateway/package.json` (`test:update`, include in `test`)
- Modify: `README.md` / `gateway/README.md` (doctor commands, security, limitations)
- Modify: `gateway/openapi.json` if routes were added later

**Interfaces:**
- Consumes: all prior tasks.
- Produces: a repeatable pilot: local fixture GitHub release + manifest + artifact, local gateway, chat and local-web doctor bot (`/doctor`, `/update`, admin approval), dry-run apply, and a simulated failed health check that rolls back. Existing 612/22/12 suites stay green.

- [ ] **Step 1: Write the pilot test**

Serve a fixture manifest/artifact on localhost; point the checker at it; run the bot flow with an injected updater that fails health on the first attempt and succeeds after rollback; assert final version/rollback/audit.

- [ ] **Step 2: Run to verify fail**

Run: `node scripts/test-update.mjs`
Expected: FAIL (pilot missing).

- [ ] **Step 3: Implement pilot wiring and docs**

Document the separate companion repo workflow, admin allowlist env, approval TTL, apply scope (self-hosted only), Worker deploy path, Android/web limits, and the fact that this is not Hermes/OpenClaw parity.

- [ ] **Step 4: Run all suites**

Run: `npm test && node scripts/setup.mjs --check`
Expected: core 612, agent 22/22, channels 12/12, update tests green; setup check passes.

- [ ] **Step 5: Commit and push**

```bash
git add -A
git commit -m "feat(update): add doctor-bot release updates with approvals and rollback"
git push origin main
```