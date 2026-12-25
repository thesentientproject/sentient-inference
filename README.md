<div align="center">

<img src="gateway/assets/logo-mark.png" alt="The Sentient Project" width="96" />

<h1>Sentient Inference</h1>

<h3>Zero-cost, edge-native AI inference gateway, web client, and Android app.</h3>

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

**Sentient Inference** is the gateway package of The Sentient Project: an inference API and
coding-agent router, its web frontend, and its Android app, versioned together.
The browser extension lives in its own repository, [sentient-override](https://github.com/thesentientproject/sentient-override).

The core idea: eliminate single-provider bottlenecks so tools like **OpenCode**, **Claude Code**,
**Codex CLI**, and **MCP clients** stay fast, autonomous, and resilient on free tiers.

---

## Packages

| Package | Path | Stack | Description |
|---|---|---|---|
| **Gateway** | [`gateway/`](gateway/) | JavaScript · Cloudflare Workers · Node ≥18 | Zero-pause free AI inference API & coding-agent router. OpenAI / Anthropic / Responses / MCP compatible across 20+ free providers, on Workers, Docker, Linux, macOS, Windows, Raspberry Pi & Termux. |
| **Web** | [`web/`](web/) | React 18 · TypeScript · Vite · Tailwind | Chat, workspace & agent-studio frontend that streams from the gateway (OpenAI-compatible chat + MCP). |
| **Android** | [`android/`](android/) | Kotlin · Jetpack Compose · Material 3 | Native `Sentient AI` app ported from the Sentient Operator front end: streaming chat, provider switching, memory, voice input/output and a local activity log. |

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
- `config/wrangler.toml.example` — Cloudflare Workers bindings (KV, D1, AI, cron)
- `config/render.yaml.example` — Render Blueprint for the optional companion (`rootDir: gateway`; repo root also ships a ready `render.yaml`)
- `config/docker-compose.yml` — self-hosted Docker stack (builds `../gateway`; canonical: `gateway/docker-compose.yml`)

Copy a template, fill in your own values, and keep the filled file out of git. Per-platform service files are in [`gateway/deploy/`](gateway/deploy/) (systemd + install script, macOS launchd + installer, Windows Task Scheduler PowerShell, Termux:Boot script).

---

## Deployment

| Package | Target | Notes |
|---|---|---|
| **Gateway** | Cloudflare Workers, Docker/Compose, Render (optional companion), Linux/Raspberry Pi (systemd), macOS (launchd), Windows (Task Scheduler), Android/Termux (Termux:Boot), local Node | See `gateway/README.md` for the full "deploy anywhere" matrix with per-platform install commands. |
| **Web** | Cloudflare Pages / any static host | `pnpm build` then serve `web/dist`. |
| **Android** | GitHub Actions / local Gradle | JDK 17 + Android SDK 35; APK uploaded as a workflow artifact. |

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
