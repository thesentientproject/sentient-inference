> **The Sentient Project (`sentient-gateway`)** — a 100% free-tier Cloudflare Workers AI gateway built for coding agents (**OpenCode**, **Claude Code**, **Codex**, **Cline**, **Cursor**, **Aider**) and **MCP**. Zero credit cards, automatic quota auto-swapping, per-key rate tracking, and sub-second failover across 20+ free AI providers.

# The Sentient Project (`sentient-gateway`)

### Zero-Pause Free AI Gateway for Coding Agents, MCP & Cloudflare Workers

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Platform: Cloudflare Workers](https://img.shields.io/badge/Platform-Cloudflare%20Workers-orange)](https://workers.cloudflare.com)
[![Free Only](https://img.shields.io/badge/Policy-100%25%20Free--Only-brightgreen)](https://github.com/kashyap-digital/sentient-gateway)
[![Website](https://img.shields.io/badge/Website-thesentientproject.github.io-purple)](https://thesentientproject.github.io/)
[![Web UI](https://img.shields.io/badge/Frontend-sentient--web-blue)](https://github.com/kashyap-digital/sentient-web)
[![PRs Welcome](https://img.shields.io/badge/PRs-Welcome-brightgreen)](CONTRIBUTING.md)
[![Releases](https://img.shields.io/github/v/release/kashyap-digital/sentient-gateway)](https://github.com/kashyap-digital/sentient-gateway/releases)

---

## Why Sentient Gateway?

Single free-tier API keys break coding sessions with `429` rate limits, context errors, or truncated responses. **Sentient Gateway** acts as a resilient routing brain on Cloudflare's edge:

| Capability | What it does |
|---|---|
| **Zero-Pause Model Auto-Swap** | Transparently swaps exhausted pinned models to healthy equivalents with `X-Gateway-Model-Swapped` headers — no interrupted coding loops |
| **Warm-Baton Headroom Spreader** | Reads `x-ratelimit-*` headers and rotates traffic across healthy free pools *before* hitting `429` |
| **Cron Canary Healer** | Every 10 minutes (`*/10 * * * *`), probes parked models with 1-token pings and un-parks refilled quota buckets automatically |
| **Adaptive Runway Stretcher** | Automatically tightens middle-turn compaction & tool selection (`selectEffectiveTools` cap) when pool headroom gets tight |
| **Mid-Stream Continuation Shield** | Stitches non-tool SSE responses across `finish_reason: "length"` or premature drops cleanly up to 2 continuations |
| **Coding Agent Native** | Speaks **OpenAI `/v1/chat/completions`**, **Anthropic `/v1/messages`**, **OpenAI `/v1/responses`**, and **MCP `/mcp`** (`18` tools) |
| **Client Auto-Config Sync** | `GET /v1/sync/clients` generates ready-to-use configs for OpenCode, Claude Code, Codex, Cline/Cursor, Aider & MCP |
| **Agent Infrastructure** | Includes **Deep Research** (`/v1/research`), **Subagents** (`/v1/agent/subagent`), **Async Jobs & Rewind Checkpoints** (`/v1/agent/jobs`, `/v1/agent/sessions/:id/checkpoints`), **Repo-Map** (`/v1/context/outline`), and **Artifacts Canvas** (`/app`) |
| **KV Persistence & Disaster Recovery** | Telemetry, quotas, skills, pipelines, and backups live cleanly in Cloudflare KV |

---

## Architecture

```
Coding Agents (OpenCode / Claude Code / Codex / Cline / Aider / Web UI)
                         │
   /v1/chat/completions  │  /v1/messages  │  /v1/responses  │  /mcp
                         ▼
        ┌────────────────────────────────────────────┐
        │   Cloudflare Worker (sentient-gateway)     │
        │  • Warm-Baton Headroom & Multi-Key Pool    │
        │  • Zero-429 Auto-Swap + Hedge Stream Race  │
        │  • Adaptive Compaction & Tool Compression  │
        │  • Stream Continuation Shield              │
        │  • MCP Server (18 tools) & /app Studio UI  │
        └────────────────────┬───────────────────────┘
                             │ routes across free tiers only
        ┌──────────┬─────────┴─┬──────────┬──────────┐
        ▼          ▼           ▼          ▼          ▼
      Groq      Gemini    OpenRouter   NVIDIA   Workers AI
     (free)     (free)     (:free)     (free)  (10k/day free)
```

---

## Virtual Models & API Endpoints

Use stable virtual model IDs so client configs never need manual updates when upstream models rotate:

- **`auto`**: Task-aware classifier (`coding`, `agent`, `text`, `assistant`)
- **`gateway-coder`** / **`coding`**: Coding & multi-file tool calling pool
- **`gateway-agent`** / **`agent`**: Deep planning & multi-step reasoning pool
- **`gateway-fast`** / **`text`**: Low-latency summarization & lightweight chat
- **Discovery & Autopilot**:
  - `GET /v1/models` — Free verified catalog with live quota visibility
  - `GET /v1/quota/recommend?group=coding&tools=1` — Live best model, backups, and runway status
  - `GET /v1/sync/clients` — Copy-ready client configurations
  - `POST /v1/admin/quota/canary` — Probe & un-park recovered models on demand
  - `POST /v1/research`, `POST /v1/context/outline`, `POST /v1/agent/subagent`, `GET/POST /v1/artifacts`

---

## Quick Start

### 1. Chat & Coding Completion
```bash
curl https://YOUR-WORKER.workers.dev/v1/chat/completions \
  -H "Authorization: Bearer YOUR_GATEWAY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gateway-coder",
    "messages": [{"role": "user", "content": "Write a TypeScript retry helper with exponential backoff."}]
  }'
```

### 2. Connect OpenCode / Claude Code / Codex
Fetch pre-built snippets directly from your deployed gateway:
```bash
curl https://YOUR-WORKER.workers.dev/v1/sync/clients \
  -H "Authorization: Bearer YOUR_GATEWAY_TOKEN"
```

### 3. Check Live Quota & Auto-Sync Locally
```bash
node scripts/model-autopilot.mjs --canary --sync-opencode
```

---

## Deploy Your Own Copy

```bash
git clone https://github.com/kashyap-digital/sentient-gateway.git
cd sentient-gateway

# Configure free provider keys (Groq, Gemini, OpenRouter, NVIDIA, Cohere, Mistral, etc.)
cp .env.example .env

# Bundle modules and run unit tests
npm run bundle
npm run test:unit

# Deploy to Cloudflare Workers + KV backup
node scripts/deploy-and-backup.mjs
```

---

## Related Repositories

- 🌐 **Landing Page**: [thesentientproject.github.io](https://thesentientproject.github.io/)
- 💬 **Web Frontend**: [kashyap-digital/sentient-web](https://github.com/kashyap-digital/sentient-web) (React + Vite + Tailwind chat UI)
- 👤 **Author Profile**: [github.com/kashyap-digital](https://github.com/kashyap-digital)

## License

[MIT](LICENSE) — free to use, self-host, modify, and build upon.
