<div align="center">

<img src="assets/logo-mark.png" alt="Sentient — The Sentient Project" width="84" />

<h1>Sentient Gateway</h1>

<picture>
  <img src="assets/banner.svg" alt="Sentient Gateway — Zero-Pause Free AI Inference API on Cloudflare Workers" width="100%" />
</picture>

<h3>Zero-Pause Free AI Inference API &amp; Coding-Agent Router (<code>OpenAI</code> · <code>Anthropic</code> · <code>MCP</code>)</h3>

<p>
  <a href="https://github.com/thesentientproject/sentient-inference/actions/workflows/gateway-ci.yml"><img src="https://github.com/thesentientproject/sentient-inference/actions/workflows/gateway-ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/thesentientproject/sentient-inference/releases"><img src="https://img.shields.io/github/v/release/thesentientproject/sentient-inference?color=7c3aed" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-f59e0b.svg" alt="License: MIT" /></a>
  <a href="https://workers.cloudflare.com"><img src="https://img.shields.io/badge/Edge-Cloudflare%20Workers-f38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers" /></a>
  <a href="#deploy-anywhere"><img src="https://img.shields.io/badge/Platforms-Linux%20%7C%20macOS%20%7C%20Windows%20%7C%20Docker%20%7C%20RPi%20%7C%20Termux-0ea5e9" alt="Cross-Platform" /></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/Policy-100%25%20Free--Only-10b981" alt="100% Free-Only" /></a>
  <a href="https://thesentientproject.github.io/"><img src="https://img.shields.io/badge/Portal-thesentientproject.github.io-6366f1" alt="Project Portal" /></a>
</p>

<p>
  <a href="#why-sentient-gateway">Why Sentient Gateway</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#coding-agents">Coding Agents</a> ·
  <a href="#virtual-models--endpoints">Virtual Models &amp; API</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#deploy-anywhere">Deploy Anywhere</a> ·
  <a href="https://github.com/thesentientproject/sentient-inference/tree/main/web">Web UI</a>
</p>

</div>

---

## Why Sentient Gateway?

Single free-tier API keys break long coding sessions with `429` rate limits, context overflows, or truncated code blocks. **Sentient Gateway** acts as a resilient routing plane on **Cloudflare Workers** that keeps **OpenCode**, **Claude Code**, **Codex**, **Cline**, **Cursor**, **Aider**, and **MCP** clients running smoothly across 20+ zero-cost inference tiers.

| Capability | How It Keeps Coding Sessions Unbroken |
|---|---|
| **Zero-Pause Model Auto-Swap** | Transparently swaps exhausted pinned models to healthy equivalents with `X-Gateway-Model-Swapped`, `X-Gateway-Swapped-From`, and `X-Gateway-Swap-Reason` headers. |
| **Warm-Baton Headroom Spreader** | Reads `x-ratelimit-*` headers and balances dispatches across healthy free provider keys *before* hitting `429` exhaustion. |
| **10-Min Cron Canary Healer** | Cloudflare Cron (`*/10 * * * *`) probes parked providers with 1-token pings and automatically restores refilled quota buckets. |
| **Adaptive Runway Stretcher** | Dynamically tightens middle-turn compaction and tool selection caps (`selectEffectiveTools`) when pool headroom drops to `conserving` or `critical`. |
| **Mid-Stream Continuation Shield** | Stitches non-tool SSE responses across `finish_reason: "length"` or premature drops cleanly up to 2 continuations. |
| **Coding-Agent Native Protocols** | Serves OpenAI `/v1/chat/completions`, Anthropic `/v1/messages`, OpenAI `/v1/responses`, and MCP `/mcp` (`18` tools) from one worker. |
| **Zero-Touch Client Sync** | `GET /v1/sync/clients` and `scripts/model-autopilot.mjs --ensure` keep local agent configs synchronized automatically. |
| **Built-In Agent Infrastructure** | Ships Deep Research (`/v1/research`), Subagents (`/v1/agent/subagent`), Async Jobs &amp; Checkpoints (`/v1/agent/jobs`), Repo-Map (`/v1/context/outline`), and Artifacts Canvas (`/app`). |

---

## Architecture

```mermaid
flowchart LR
  Clients["Coding Agents\nOpenCode · Claude Code · Codex\nCline · Aider · Web UI"]
  Gateway["Cloudflare Worker (sentient-gateway)\nWarm-Baton Spreader · Auto-Swap\nAdaptive Compaction · Stream Shield\nMCP Server (18 Tools) · /app UI"]
  KV[("Cloudflare KV + D1\nQuota Telemetry · Skills · Backups")]

  P1["Groq / Cerebras\nLow-Latency Free Pool"]
  P2["Gemini / NVIDIA / OpenRouter :free\nReasoning · Tool Calling · Vision"]
  P3["Cloudflare Workers AI\n10,000 Free Neurons / Day"]

  Clients -->|"/v1/chat/completions · /v1/messages\n/v1/responses · /mcp"| Gateway
  Gateway <--> KV
  Gateway --> P1
  Gateway --> P2
  Gateway --> P3
```

---

## Coding Agents

| Client | Protocol Surface | Recommended Model | Setup Helper |
|---|---|---|---|
| **OpenCode** | OpenAI `/v1/chat/completions` | `gateway-coder` | `GET /v1/sync/clients` / `npm run autopilot -- --sync-opencode` |
| **Claude Code** | Anthropic `/v1/messages` | `gateway-coder` | `ANTHROPIC_BASE_URL=https://YOUR-WORKER.workers.dev` |
| **Codex CLI** | OpenAI `/v1/responses` | `gateway-agent` | `GET /v1/sync/clients` |
| **Cline / Roo Code / Cursor** | OpenAI `/v1` | `gateway-coder` | Point base URL to `https://YOUR-WORKER.workers.dev/v1` |
| **Aider** | OpenAI `/v1` | `gateway-coder` | `OPENAI_API_BASE=https://YOUR-WORKER.workers.dev/v1` |
| **AntiGem / MCP Clients** | JSON-RPC `POST /mcp` | `18` native tools | Connect remote MCP endpoint `/mcp` |

---

## Virtual Models &amp; Endpoints

Use stable virtual model IDs so client configs never break when individual free-tier upstream models rotate or cool down:

| Virtual Alias | Intended Workload | Behavior |
|---|---|---|
| `auto` | Mixed chat &amp; agent workflows | Task-aware classifier (`coding`, `agent`, `text`, `assistant`) |
| `gateway-coder` / `coding` | Multi-file edits &amp; tool calling | Prioritizes strong tool-calling coding models |
| `gateway-agent` / `agent` | Architecture &amp; deep planning | Prioritizes reasoning and long-context models |
| `gateway-fast` / `text` | Summaries &amp; quick utilities | Routes to lowest-latency free inference providers |
| `gateway-assistant` | General assistant Q&amp;A | Balanced quality and headroom across pools |

<details>
<summary><strong>Discovery, Quota &amp; Agent API Endpoints</strong></summary>

- `GET /v1/models` — Live catalog of verified free models with availability visibility
- `GET /v1/quota/recommend?group=coding&tools=1` — Best healthy model, ordered fallbacks, and live runway status
- `GET /v1/sync/clients` — Copy-ready configuration payloads for OpenCode, Claude Code, Codex, Cline, Aider, and MCP
- `POST /v1/admin/quota/canary` — Probe parked models on demand and restore recovered capacity
- `POST /v1/research` — Multi-source deep research synthesis
- `POST /v1/context/outline` — Compact repository symbol/outline mapper for coding agents
- `POST /v1/agent/subagent` &amp; `/v1/agent/jobs` — Background agent orchestration &amp; checkpointing
- `GET /` (browsers) &amp; `GET /app` — Sentient Command Center web interface (same page locally and on Workers)
- `GET /dashboard` — Legacy Studio &amp; Artifacts Canvas shell

</details>

---

## Quick Start

### 1. Chat &amp; Coding Completion

```bash
curl https://YOUR-WORKER.workers.dev/v1/chat/completions \
  -H "Authorization: Bearer YOUR_GATEWAY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gateway-coder",
    "messages": [
      {"role": "user", "content": "Write a TypeScript retry helper with exponential backoff."}
    ]
  }'
```

### 2. Sync OpenCode &amp; Check Live Runway

```bash
node scripts/model-autopilot.mjs --canary --sync-opencode
```

---

## Deploy Anywhere

Zero third-party npm dependencies (`Node.js 18+`). Deploy on Cloudflare's edge or self-host across **Linux, macOS, Windows, Docker, Raspberry Pi (`arm64`/`armv7`), and Termux (Android)** with persistent file-backed KV state (`.data/gateway-kv.json`) and built-in 10-minute canary recovery.

```bash
git clone https://github.com/thesentientproject/sentient-inference.git
cd sentient-inference/gateway
npm run setup   # Creates .env with auto-generated GATEWAY_TOKEN & verifies bundle
npm run serve   # http://127.0.0.1:8787/ (Command Center at / and /app)
```

The Command Center is served by the gateway itself in every mode: open `http://127.0.0.1:8787/` locally or `https://YOUR-WORKER.workers.dev/` on Cloudflare, then log in with `GATEWAY_TOKEN`. The token is kept only in `sessionStorage` and cleared when the tab closes. API clients and `curl` still get JSON health from `GET /`; `/app` always returns the Command Center, and `/dashboard` keeps the legacy Studio UI.

### Cloudflare Workers (Edge Serverless)

```bash
# Option A: Cross-platform API deployer (reads .env / env vars — no wrangler binary required)
npm run deploy:cf   # or npm run deploy

# Option B: Wrangler CLI (requires a platform Wrangler supports, e.g. desktop OS or CI)
cp wrangler.toml.example wrangler.toml
# replace REPLACE_WITH_YOUR_KV_NAMESPACE_ID (npx wrangler kv namespace create GATEWAY_KV)
npx wrangler deploy
```

### Docker &amp; Docker Compose (`x86_64`, Apple Silicon `arm64`, Raspberry Pi `arm64/armv7`)

```bash
npm run setup                 # ensures .env exists with a token (or copy .env.example -> .env)
docker compose up -d --build  # optional .env via env_file (Compose 2.24+); state in sentient_data volume
```

Docker loads `.env` automatically when present (optional `env_file`), maps host `${PORT:-8787}` to container `8787`, and persists KV state in the `sentient_data` volume. If you did not run `npm run setup`, the gateway generates a token into the volume and prints it in `docker compose logs sentient-gateway`.

### Linux &amp; Raspberry Pi (Bare-Metal + `systemd`)

```bash
# Run directly on port 8787 (bind 0.0.0.0 for LAN access)
HOST=0.0.0.0 PORT=8787 npm run serve

# Or install as a boot-time systemd service (generates a unit for your user + checkout path)
npm run setup
sudo sh deploy/systemd/install.sh
# If node is only on your user's PATH (nvm/asdf): sudo NODE_BIN="$(command -v node)" sh deploy/systemd/install.sh
systemctl status sentient-gateway
journalctl -u sentient-gateway -f
```

The `EnvironmentFile` is optional (`-` prefix), so the service still starts without `.env` and writes a generated token to `.data/.gateway-token`.

### macOS &amp; Windows

```bash
# macOS (Terminal): run in foreground, or install a launchd agent for login startup
cd gateway
npm run setup && npm run serve
sh deploy/macos/install-launchd.sh
# logs: ~/Library/Logs/sentient-gateway.{out,err}.log
```

```powershell
# Windows (PowerShell)
cd gateway
npm run setup
npm run serve
# Optional: start at logon via Task Scheduler
powershell -ExecutionPolicy Bypass -File deploy\windows\install-task.ps1
# Status: Get-ScheduledTask -TaskName SentientGateway | Get-ScheduledTaskInfo
```

On Windows PowerShell, override settings with `$env:HOST="0.0.0.0"; $env:PORT="8787"; npm run serve`.

### Render (Optional Companion Service)

Render Blueprints must live at the repository root (`render.yaml`). This repo's root `render.yaml` sets `rootDir: gateway` and runs `node render/server.mjs`; `gateway/render.yaml` is the equivalent for a standalone gateway checkout. The Render service is the optional probe/pipeline companion (requires `GATEWAY_URL`, `GATEWAY_TOKEN`, and a matching `RENDER_SHARED_SECRET` in both Render and the Worker). Render free instances spin down on idle and have an ephemeral filesystem, so deploy the main gateway on Cloudflare Workers or a persistent self-hosted host and point the companion at it. The Command Center itself is served by the main gateway.

### Android / Termux (Zero-Root, Pure Node Deploy)

```bash
pkg install -y nodejs git
git clone https://github.com/thesentientproject/sentient-inference.git
cd sentient-inference/gateway

# Initialize .env, resolve Termux $PREFIX/tmp safely, and start local gateway
npm run setup && npm run serve

# Optional: run OpenCode quota auto-sync daemon & deploy to Cloudflare without wrangler native binaries
npm run autopilot -- --ensure
npm run deploy:cf

# Optional: auto-start at device boot with Termux:Boot (install the Termux:Boot app and open it once)
mkdir -p ~/.termux/boot
cp deploy/termux/start-sentient-gateway.sh ~/.termux/boot/
chmod +x ~/.termux/boot/start-sentient-gateway.sh
```

The boot script uses Termux's `sh` shebang, takes `termux-wake-lock`, and auto-detects common clone paths (`~/sentient-inference/gateway`, `~/sentient/gateway`, `~/projects/...`, etc.). If your checkout is elsewhere, edit `GATEWAY_DIR` at the top of the copied boot script. Logs go to `$TMPDIR/sentient-gateway.log` (usually `$PREFIX/tmp`).

<details>
<summary><strong>Repository Layout</strong></summary>

```text
gateway/
├── assets/                 # Vector banner and documentation visuals
├── command-center/         # Localhost Material 3 management console
├── deploy/
│   ├── systemd/            # Linux / Raspberry Pi unit template + install.sh
│   ├── macos/              # LaunchAgent template + install-launchd.sh
│   ├── windows/            # Task Scheduler logon installer (PowerShell)
│   └── termux/             # Android Termux:Boot startup script
├── render/                 # Optional Render companion runner
├── scripts/
│   ├── bundle.mjs          # Zero-dependency Worker module bundler
│   ├── sync-command-center.mjs # Generates src/command-center-html.js from command-center/index.html
│   ├── deploy-cf.mjs       # Cross-platform Cloudflare Workers + KV/D1 deployer
│   ├── local-kv.mjs        # File-backed Cloudflare KV shim for self-hosting
│   ├── local-server.mjs    # Standalone HTTP/SSE server + 10m canary cron
│   ├── model-autopilot.mjs # Headroom monitor & OpenCode auto-sync daemon
│   ├── prepare-github.mjs  # Sanitised public build + hard secret scanner
│   ├── setup.mjs           # Cross-platform bootstrapper & syntax verifier
│   └── test-research-upgrades.mjs
├── src/                    # Modular Cloudflare Worker runtime
├── Dockerfile              # Multi-arch Alpine container image
├── docker-compose.yml      # One-command container stack with persistent KV volume
├── render.yaml             # Render Blueprint for a standalone gateway checkout
└── wrangler.toml.example   # Wrangler deployment template
```

</details>

---

## Ecosystem

- **Project Portal**: [thesentientproject.github.io](https://thesentientproject.github.io/)
- **Web Frontend**: [sentient-inference/web](https://github.com/thesentientproject/sentient-inference/tree/main/web) — React + TypeScript + Vite + Tailwind web client
- **Security Policy**: [SECURITY.md](SECURITY.md)
- **Contributing**: [CONTRIBUTING.md](CONTRIBUTING.md)
- **Maintainer**: [@thesentientproject](https://github.com/thesentientproject)

## License

[MIT](LICENSE) — free to use, self-host, modify, and build upon.
