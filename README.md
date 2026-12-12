<div align="center">

<img src="gateway/assets/logo-mark.png" alt="The Sentient Project" width="96" />

<h1>The Sentient Project</h1>

<h3>One repository for resilient, zero-cost, edge-native AI infrastructure.</h3>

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

**The Sentient Project** builds zero-cost, edge-native AI infrastructure and coding-agent tooling.
This repository is the home of the whole stack: the gateway, the web frontend, and the mobile
client, versioned, reviewed, and released together.

The core idea: eliminate single-provider bottlenecks so tools like **OpenCode**, **Claude Code**,
**Codex CLI**, and **MCP clients** stay fast, autonomous, and resilient on free tiers.

---

## Packages

| Package | Path | Stack | Description |
|---|---|---|---|
| **Gateway** | [`gateway/`](gateway/) | JavaScript · Cloudflare Workers · Node ≥18 | Zero-pause free AI inference API & coding-agent router. OpenAI / Anthropic / Responses / MCP compatible across 20+ free providers, on Workers, Docker, Linux, macOS, Windows, Raspberry Pi & Termux. |
| **Web** | [`web/`](web/) | React 18 · TypeScript · Vite · Tailwind | Chat, workspace & agent-studio frontend that streams from the gateway (OpenAI-compatible chat + MCP). |
| **Mobile** | [`mobile/`](mobile/) | Expo · React Native · TypeScript | Cross-platform iOS/Android client for the gateway, with voice, notifications and Bluetooth device support. |
| **Android** | [`android/`](android/) | Kotlin · Jetpack Compose · Material 3 | Native `Sentient AI` app ported from the Sentient Operator front end: streaming chat, provider switching, memory, voice input/output and a local activity log. |

---

## Repository Structure

```text
sentient/
├── gateway/     # Cloudflare Worker + Node runtime + deploy tooling
├── web/         # React + Vite + Tailwind web client
├── mobile/      # Expo / React Native app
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
git clone https://github.com/xyro-nyx/sentient.git
cd sentient
```

### Gateway — run locally

```bash
cd gateway
npm run setup      # creates .env with a generated GATEWAY_TOKEN
npm run serve      # starts on http://127.0.0.1:8787
```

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

### Mobile — run locally

```bash
cd mobile
pnpm install
pnpm start         # Expo dev server (or: pnpm android / pnpm ios)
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

Ready-to-copy, secret-free templates live in [`config/`](config/):

- `config/.env.example` — every environment variable, with placeholders only
- `config/wrangler.toml.example` — Cloudflare Workers bindings (KV, D1, AI, cron)
- `config/render.yaml.example` — optional Render companion for probe offload
- `config/docker-compose.yml` — self-hosted Docker stack

Copy a template, fill in your own values, and keep the filled file out of git.

---

## Deployment

| Package | Target | Notes |
|---|---|---|
| **Gateway** | Cloudflare Workers, Docker, Render, Linux/systemd, Termux | See `gateway/README.md` for the full "deploy anywhere" matrix. |
| **Web** | Cloudflare Pages / any static host | `pnpm build` then serve `web/dist`. |
| **Mobile** | Expo EAS / app stores | Configure in `mobile/app.json`. |
| **Android** | GitHub Actions / local Gradle | JDK 17 + Android SDK 35; APK uploaded as a workflow artifact. |

---

## Ecosystem

- **Project Portal** — [thesentientproject.github.io](https://thesentientproject.github.io/)
- **Organization** — [github.com/thesentientproject](https://github.com/thesentientproject)
- **Security Policy** — see each package's `SECURITY.md`
- **Contributing** — see each package's `CONTRIBUTING.md`
- **Maintainer** — [@xyro-nyx](https://github.com/xyro-nyx)

> The private credentials/source mirror (`sentient-config`) is intentionally **not** part of this
> public repository. It holds secrets and stays private.

---

## License

[MIT](LICENSE) — free to use, self-host, modify, and build upon.
