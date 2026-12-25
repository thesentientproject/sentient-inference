<div align="center">

<img src="assets/logo-mark.png" alt="Sentient — The Sentient Project" width="80" />

<h1>Sentient Web</h1>

<picture>
  <img src="assets/banner.svg" alt="Sentient Web — React + TypeScript Frontend for Sentient Gateway" width="100%" />
</picture>

<h3>Modern Chat, Workspace &amp; Agent Studio Frontend for <a href="https://github.com/thesentientproject/sentient-inference/tree/main/gateway">Sentient Gateway</a></h3>

<p>
  <a href="https://github.com/thesentientproject/sentient-inference/actions/workflows/web-ci.yml"><img src="https://github.com/thesentientproject/sentient-inference/actions/workflows/web-ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-f59e0b.svg" alt="License: MIT" /></a>
  <a href="https://github.com/thesentientproject/sentient-inference/tree/main/gateway"><img src="https://img.shields.io/badge/Backend-sentient--gateway-7c3aed" alt="Backend" /></a>
  <a href="https://thesentientproject.github.io/"><img src="https://img.shields.io/badge/Portal-thesentientproject.github.io-06b6d4" alt="Portal" /></a>
</p>

</div>

---

## Features

- **Streaming AI Chat & Virtual Models**: Real-time SSE completion client (`streamChatCompletion`) supporting zero-pause virtual aliases (`auto`, `gateway-coder`, `gateway-agent`, `gateway-fast`, `gateway-assistant`) with syntax-highlighted Markdown (`react-markdown`, `remark-gfm`, `highlight.js`).
- **Agentic Loop, Skills & Canary Healer**: Multi-step tool execution (`runAgentLoop`), skill loading (`fetchSkills`), live model discovery (`fetchModels`), and on-demand quota recovery (`runQuotaCanaryHealer`).
- **Built-In Studio & Soul Planner**: Integrated **Studio Modal**, **Soul Planner Panel**, and **Workspace Context Panel** for managing personas, global project context, schedules, and bridge devices.
- **Image Generation**: Connects cleanly to the gateway's free-tier image pipeline (`generateImage`).
- **Multi-Theme Interface**: Ships with multiple built-in themes (`Claude Warm`, `ChatGPT Slate`, `Midnight Aurora`, `Kawaii Sakura`, and more).

---

## Tech Stack

- **UI**: React 18 · TypeScript · Tailwind CSS 3 · Lucide Icons
- **Build & Tooling**: Vite 5 · pnpm · GitHub Actions CI + Cloudflare Pages workflow

---

## Quick Start

```bash
git clone https://github.com/thesentientproject/sentient-inference.git
cd sentient/web

pnpm install
pnpm dev
```

Point the in-app **Gateway URL** setting to your deployed **`sentient-gateway`** worker URL and enter your bearer token.

### Available Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Start Vite local development server |
| `pnpm typecheck` | Run TypeScript static check (`tsc --noEmit`) |
| `pnpm build` | Build production static bundle into `dist/` |
| `pnpm preview` | Preview the built production bundle locally |

---

## Ecosystem

- **Backend Router**: [sentient/gateway](https://github.com/thesentientproject/sentient-inference/tree/main/gateway)
- **Project Portal**: [thesentientproject.github.io](https://thesentientproject.github.io/)
- **Organization**: [@thesentientproject](https://github.com/thesentientproject)

## License

[MIT](LICENSE)
