<div align="center">

<img src="gateway/assets/logo-mark.png" alt="The Sentient Project" width="96" />

<h1>Sentient Inference</h1>

<h3>Clean, resilient multi-provider AI inference gateway — and companion app sources.</h3>

<p>
  <a href="https://thesentientproject.github.io/"><img src="https://img.shields.io/badge/Portal-thesentientproject.github.io-6366f1.svg" alt="Project Portal" /></a>
  <a href="https://github.com/thesentientproject"><img src="https://img.shields.io/badge/Org-thesentientproject-7c3aed.svg" alt="Organization" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-f59e0b.svg" alt="License: MIT" /></a>
  <a href="#packages"><img src="https://img.shields.io/badge/Packages-4-10b981.svg" alt="4 packages" /></a>
</p>

<p>
  <a href="#packages">Packages</a> ·
  <a href="#repository-structure">Structure</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#deployment">Deployment</a> ·
  <a href="#ecosystem">Ecosystem</a>
</p>

</div>

---

## What is this?

**Sentient Inference** is the clean routing engine of The Sentient Project: a small gateway with a
Free/Paid model catalog, credential groups and stacked-key failover, OpenAI/Anthropic/Gemini protocol
adapters, admin APIs, and a minimal built-in Command Center. It runs the same way on Cloudflare
Workers, local Node, Docker, Render, Raspberry Pi, and Termux.

Companion product features — chat, agents, memory, local tools, research, web, Android, and identity —
live in the separate Sentient Companion project. The `web/` and `android/` directories remain here as
legacy companion sources during the split and are not served by the gateway. The browser extension
lives in its own repository, [sentient-override](https://github.com/thesentientproject/sentient-override).

---

## Packages

| Package | Path | Stack | Description |
|---|---|---|---|
| **Inference** | [`gateway/`](gateway/) | JavaScript · Cloudflare Workers · Node ≥18 | Clean multi-provider routing gateway: Free/Paid catalog, credential groups with failover, OpenAI/Anthropic/Gemini adapters, admin APIs, minimal Command Center. Runs on Workers, Docker, Render, Linux/macOS/Windows, Raspberry Pi & Termux. |
| **Web** | [`web/`](web/) | React 18 · TypeScript · Vite · Tailwind | Companion chat/workspace frontend sources (legacy; not part of the Inference gateway). |
| **Android** | [`android/`](android/) | Kotlin · Jetpack Compose · Material 3 | Companion native app sources (legacy; not part of the Inference gateway). |

---

## Repository Structure

```text
sentient-inference/
├── gateway/     # Cloudflare Worker + Node runtime + deploy tooling
├── web/         # React + Vite + Tailwind web client
├── android/     # Kotlin + Jetpack Compose native app
├── config/      # Sanitized self-hosting templates
├── LICENSE
└── README.md
```

Each package keeps its own `package.json`, lockfile, and build/deploy configuration, so you can
work on one package without touching the others.

---

## Quick Start

Clone the repository, then work inside the package you need.

```bash
git clone https://github.com/thesentientproject/sentient-inference.git
cd sentient-inference
```

### Gateway — run locally

```bash
cd gateway
npm run setup      # creates .env with a generated GATEWAY_TOKEN
npm run serve      # http://127.0.0.1:8787/ (Command Center at / and /app)
```

Log in to the Command Center with the `GATEWAY_TOKEN` from `gateway/.env`; the browser keeps it only in `sessionStorage`.

Deploy to the edge:

```bash
npm run deploy:cf  # Cloudflare Workers (reads .env)
```

### Web — run locally

```bash
cd web
pnpm install
pnpm dev           # Vite dev server
```

### Android — build the native APK

```bash
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk   # optional
```

> Requires JDK 17 and Android SDK 35. The Gradle wrapper is included.

> Each package is independently installable. There is no shared root dependency tree — open the
> package directory and use its own package manager.

---

## Configuration

Ready-to-copy, secret-free templates live in [`config/`](config/) (canonical gateway templates also live in [`gateway/`](gateway/)):

- `config/.env.example` — environment variables mirror, with placeholders only (canonical: `gateway/.env.example`)
- `config/wrangler.toml.example` — Cloudflare Workers bindings (KV)
- `gateway/.env.example` — single environment file with a plug slot for every provider credential group (generated from `providers.json`)
- `gateway/openapi.json` — OpenAPI 3.1 description of the gateway HTTP API (also served at `/openapi.json`)
- `config/render.yaml.example` — Render Blueprint running the gateway directly (`rootDir: gateway`; repo root also ships a ready `render.yaml`)
- `config/docker-compose.yml` — self-hosted Docker stack (builds `../gateway`; canonical: `gateway/docker-compose.yml`)

Copy a template, fill in your own values, and keep the filled file out of git. Per-platform service files are in [`gateway/deploy/`](gateway/deploy/) (systemd + install script, macOS launchd + installer, Windows Task Scheduler PowerShell, Termux:Boot script).

---

## Agent mode and channels

`POST /v1/agent` runs the same routing/failover/quota path as chat with tools: web_search/web_fetch, confined workspace file read/write/edit/list/move/delete, KV key/value storage, and allowlisted exec on local runtimes (default read-only: pwd, ls, cat, head, tail, wc, grep, jq, echo). Cloudflare Workers get web tools + KV files/stores but no exec; local runtimes get the real workspace. Set `AGENT_STEP_DELAY_MS` when a free provider rate-limits consecutive calls.

`POST /v1/channels/:channel` (`telegram`, `discord`, `slack`, `webhook`) verifies the channel webhook secret, normalizes the native payload, runs the agent, and delivers the reply through the platform API when its bot token is configured; otherwise the JSON response contains the reply. Sessions are per channel + peer. Secrets come from env (`TELEGRAM_WEBHOOK_SECRET`/`TELEGRAM_BOT_TOKEN`, `SLACK_SIGNING_SECRET`/`SLACK_BOT_TOKEN`, `DISCORD_CHANNEL_SECRET`, `WEBHOOK_CHANNEL_SECRET`); never commit them. WhatsApp/Signal/SMS/email adapters are not implemented yet. See `gateway/src/core/channels.js`.

### Core agent runtime (phase 1, read-only)

`AGENT_RUNTIME=core|legacy` selects the runtime for `POST /v1/agent` (`core` is the phase-1 default; `legacy` is an instant rollback to the older loop). `/v1/chat/completions` and channels stay on the legacy loop during phase 1.

The core runtime is **read-only**: mutating built-ins (`file_write`, `file_edit`, `file_delete`, `file_move`, `store_put`, `store_delete`, `exec`) and consequential MCP tools are withheld from the model and denied if requested; the model receives a recoverable tool-result error and can answer without them. There is no approval/resume flow in phase 1. Client-supplied `tools` declarations return `400 client_tools_unsupported`, and `stream: true` returns `400`. Runs are non-streaming with a default of 5 steps (hard cap 6), 12 tool calls (hard cap 20), and a 90-second wall-clock cap (`AGENT_RUN_TIMEOUT_MS` overrides the default deadline). Tools are never retried automatically; a lost tool response is an unknown-outcome error, and provider failover only re-runs the model call.

Responses carry `gateway_tool_events`, `gateway_attempts`, `gateway_provider`, and `gateway_model` (final successful step). `POST /v1/agent/run` is a compatibility alias returning the web/Android shape (`reply`, `provider`, `model`, `steps`, `toolTrace`); remove it once all clients call `/v1/agent` directly. Skills and remote MCPs are managed via `/v1/skills*` and `/v1/admin/mcps*` (admin token required).

### Phase 2 — Agent Approval & Resume

Phase 2 adds human-in-the-loop approval for mutating agent actions, gated by `AGENT_MUTATIONS` (default `disabled`):

- `AGENT_MUTATIONS=disabled` — phase-1 read-only behavior (default). Mutating built-ins and consequential MCP tools are withheld/denied.
- `AGENT_MUTATIONS=ask` — mutating tools pause with `409 approval_required`; the client calls `POST /v1/agent/approve` to approve/deny/edit; the run resumes from the stored snapshot. Android and unattended channels remain read-only.
- `AGENT_MUTATIONS=allow` — explicitly allowed tools execute without a prompt (never blanket allow-all; policy precedence: request override > skill > MCP/tool registry > runtime default).

Endpoints:
- `POST /v1/agent` — may return `409 approval_required` with `run_id`, `approval` (tool, risk, redacted args, idempotency key, expiry).
- `POST /v1/agent/approve` — `{ run_id, approval_id, decision: approve|deny, edited_args? }`. Atomically claims the pending approval; executes the tool once using the stored idempotency key; repeated approve returns the stored result.
- `GET /v1/agent/runs/{run_id}` — authenticated (redacted) run view for recovery/polling.

Safety rules:
- Tool side effects are never retried automatically. Unknown outcome (timeout after `started`) → `unknown_outcome`, run fails closed, no replay.
- Provider failover reruns only the model call; approved tool results are preserved.
- Snapshot size cap 256 KB (`approval_state_too_large` on overflow); approval TTL default 10 min (max 30 min) → `410 approval_expired`; missing run → `404 run_not_found`; wrong approval id → `409 approval_mismatch`.
- All client-facing payloads, authenticated run views, and audit entries redact args with the existing secret-redaction rules; env tokens are never stored in snapshots.
- Imported skills (`trustSource === 'imported'`) cannot grant `allow`; downgraded to `ask`.
- Invalid `AGENT_MUTATIONS` values fall back to `disabled`.

---

## Deployment

| Package | Target | Notes |
|---|---|---|
| **Inference** | Cloudflare Workers, Docker/Compose, Render, Linux/Raspberry Pi (systemd), macOS (launchd), Windows (Task Scheduler), Android/Termux (Termux:Boot), local Node | See `gateway/README.md` for the full "deploy anywhere" matrix with per-platform install commands. |
| **Web** | Any static host (companion) | `pnpm build` then serve `web/dist`. |
| **Android** | GitHub Actions / local Gradle (companion) | JDK 17 + Android SDK 35; APK uploaded as a workflow artifact. |

---

## Self-updates

The separate companion repository publishes GitHub Releases containing
`update-manifest.json`, platform artifacts, and SHA-256 checksums. This repo
provides the checker, doctor bot, CLI, and self-hosted apply/rollback engine:

- Doctor bot (chat; Telegram first, plus the read-only `web/update-panel.js`
  reference panel): `/doctor`, `/update`, `/update approve <id>`, `/update ignore
  <id>`. Admin-only; approvals are single-use, 15-minute, bound to the admin/chat.
- Apply is off by default and only for the local Node runtime
  (`UPDATE_APPLY=1`, `UPDATE_TARGET`, restart/health commands). Cloudflare Workers
  get a deploy workflow, not a runtime swap. Android and web updates require
  user-confirmed installs/reloads.
- `node tools/update-check.mjs --repo owner/companion --platform android
  --arch arm64 --current 1.0.0 --json --download` checks any platform and
  verifies a download.
- Manifest schema, workflow template, configuration, and limits:
  `docs/ops/companion-update.md`.

No update is applied by a check. This is not a parity or security-equivalence
claim for Hermes, OpenClaw, or other frameworks.

---

## Related repositories

In order:

1. [xyro-nyx](https://github.com/xyro-nyx) — profile and project index
2. [thesentientproject.github.io](https://github.com/xyro-nyx/thesentientproject.github.io) — project website
3. **This repository** — AI inference gateway, web, Android
4. [sentient-override](https://github.com/thesentientproject/sentient-override) — browser extension for AI agents
5. [netmoat](https://github.com/xyro-nyx/netmoat) — no-root Android firewall

Security policy and contributing guides live in each package (`SECURITY.md`, `CONTRIBUTING.md`).
Maintainer: [@thesentientproject](https://github.com/thesentientproject).

> The private credentials/source mirror (`sentient-config`) is intentionally **not** part of this
> public repository. It holds secrets and stays private.

---

## License

[MIT](LICENSE) — free to use, self-host, modify, and build upon.
