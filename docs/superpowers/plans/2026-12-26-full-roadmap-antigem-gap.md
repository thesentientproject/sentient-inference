# Sentient Companion — Full Roadmap (AntiGem Gap Closure)

> **Status:** Planning document. Each phase requires its own brainstorm → spec → plan → build cycle.
>
> **Correction (2026-12-26):** Earlier versions of this doc claimed "Android SDK missing" and "no Android app". Both were wrong — verified via `android-setup.sh status` and `android/` in this repo.

**Verified toolchain (`bash $PREFIX/share/antigem-android/android-setup.sh status`):**
`container=yes base=yes java=yes sdk=yes launcher=yes flutter=yes flutter-release=yes node=yes ndk=yes adb=yes` · Ubuntu 24.04.5 LTS · SDK platforms android-35/36/37 · Flutter 3.50.3 · Node v24.23.0 · JDK 17 · Gradle 8.9 wrapper · NDK · 3 hello-world APKs already built (Compose, Flutter, RN).

**Verified code already in this repo:**
- `android/` — full Kotlin + Jetpack Compose app (`com.sentient.operator`): SSE chat, model picker, connection settings, provider catalog, generation params, memory, voice (speech recognizer + TTS), activity log, branding, `.github/workflows/android-build-apk.yml`. `ChatClient.kt` already calls `/v1/agent/run`.
- `gateway/src/core/channels.js` — inbound Telegram/Discord/Slack/generic webhook, secret verification, outbound Telegram + Slack delivery.
- `gateway/src/store/d1.js` — `gw_workspaces`, `gw_devices` (Ed25519 pubkey, RBAC role, revoked), `createWorkspace`/`createDevice`; migrations `0001_init.sql`, `0002_companion_v2.sql`.
- `web/` — React Studio; `gateway/` — production Cloudflare Worker; `sentient-override` — browser extension.

---

## What we are ACTUALLY lacking

### Toolchain note
No local toolchain blocker. `rustc`/`cargo` (needed for Tauri) is absent on the phone, but **Tauri desktop builds will run on the Instabox stack VPS** and the Tauri phase is scheduled **last**. All other stacks (Kotlin/Compose, Flutter, RN, NDK, C/C++, Node) are ready locally.

### Code gaps (what the PDFs/AntGem expect, not yet built)
| # | Gap | Existing base | Work needed |
|---|-----|---------------|-------------|
| 1 | **Phase 2 web UI + README docs** | Backend 409/approve/runs done + tested | `resumeAgentApproval`, `pendingApproval` UI, README section (already planned) |
| 2 | **Android Phase 2 approval + agent UI** | `android/` app calls `/v1/agent/run`, throws on non-2xx | Handle `409 approval_required`, call `/v1/agent/approve`, show Approve/Deny/Edit card; migrate to canonical `/v1/agent` |
| 3 | **Android terminal on phone** | Android app + Termux packages available | Integrate Termux execution / terminal screen |
| 4 | **Android code editor + Git client** | Android app | File editor + commit/push UI |
| 5 | **Android dual flavors (Play vs Operator)** | Single `com.sentient.operator` app | Dual productFlavors + dual manifests + SHA-256 signed self-updates; Accessibility operator features |
| 6 | **Auth/pairing wiring** | D1 `gw_workspaces`/`gw_devices` schema + helpers exist | QR pairing endpoint, scoped `gw_tokens`, worker auth enforcement, RBAC checks |
| 7 | **Automation** | `channels.js` + webhook secrets + Telegram/Slack outbound | Cron/heartbeat triggers, completion/failure notifications, Discord outbound, quiet hours, channel approval-queue policy |
| 8 | **Desktop — PWA first, Tauri LAST** | Web build; Instabox stack VPS with Rust for Tauri | PWA from the web build; Tauri v2 later on the VPS |
| 9 | **Connect to PC** | None | LAN device discovery + agent sharing between phone and desktop |
| 10 | **Community ecosystem** | None | Plugin API/store, mini apps, translations, pets |
| 11 | **Visual Mind, memory/learning, containers, subagents, evals** | None | Separate later phases per PDF |

### Product decisions (user, 2026-12-26)

**Locked UI/UX design system** — see `docs/superpowers/specs/2026-12-26-sentient-companion-ui-design-lock.md` (Status: Locked).
- Web: **Next.js + shadcn/ui + Tailwind CSS**. Android: **Expo + React Native Reusables + NativeWind**. Desktop: **PWA first, Tauri later** (Tauri on Instabox stack VPS, last). **No Tamagui**, no default zinc shadcn dashboard look.
- Visual tokens: deep navy `#070B1A`, glass cards, violet → cyan gradient accents, Inter, Lucide, 16px card radius, 24px rounded glowing composer.
- Layout: left history sidebar, top model pill with quota ring, center chat, agent process timeline card, suggestion cards.

**Cross-channel coverage — every social/messenger app.**
Goal is to cover all social media messenger apps, not just the current four. Existing base: `gateway/src/core/channels.js` handles `telegram`, `discord`, `slack`, `webhook` (inbound normalization + webhook secret verification; outbound delivery for Telegram and Slack). Planned additions: **Line, WeChat, KakaoTalk, Signal**, and others as adapters are added. Each adapter needs inbound payload normalization, signature/secret verification, and outbound delivery; channels stay read-only/deny for mutations unless an explicit approval policy is later granted.

**Provider coverage — all by default, custom endpoint fallback.**
Goal is to cover all providers by default. Existing base: **50 seeded providers** in `gateway/providers.json` → generated `gateway/src/core/providers-seed.js` (groq, gemini, openrouter, nvidia, mistral, github, cohere, cerebras, sambanova, together, hyperbolic, huggingface, ollama, anthropic, **cloudflare**, etc.) plus custom provider support in `gateway/src/worker.js` (`PUT /v1/admin/providers` with `baseUrl`, key env/group, custom `headers`, model list, protocol). Any provider not in the seed catalog is supported by the user adding a custom endpoint with base URL + API key + any other required fields (headers, protocol, timeout, model overrides). Cloud custom endpoints require `https://` unless `ALLOW_INSECURE_CUSTOM=1`.

**Cloudflare provider (added 2026-12-26, official docs verified):**
`id: cloudflare`, protocol `openai`, `baseUrlEnv: CLOUDFLARE_BASE_URL` (placeholder `https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1` — user sets their account ID), key groups `CLOUDFLARE_KEYS` (free) / `CLOUDFLARE_PAID_KEYS` (paid), header `cf-aig-gateway-id: default` (required for Workers AI `@cf/` models). Seeded models: `@cf/google/gemma-4-26b-a4b-it` (free), `@cf/deepseek-ai/deepseek-v4.1-flash-1214` (paid). Sources: `developers.cloudflare.com/ai-gateway/usage/rest-api/`, `developers.cloudflare.com/workers-ai/get-started/rest-api` (checked 2026-12-26).

### Note on stale client code
`web/src/lib/gateway.ts` calls `/v1/admin/schedules`, but `gateway/src/worker.js` has no such route — dead/unimplemented scheduling UI.

---

## Recommended execution order (ponytail — smallest working slice first)

1. **Phase 2 web UI + docs** (plan ready) — finish the approved Phase 2 spec.
2. **Android approval client** — small addition to `android/` (`409` handling + Approve/Deny).
3. **Android terminal + editor/Git** — share the existing app scaffold.
4. **Auth/pairing wiring** — activates the existing D1 schema.
5. **Automation** — cron/heartbeat + notifications on top of `channels.js`.
6. **Dual Android flavors + community ecosystem**.
7. **Visual Mind / memory / containers / evals** (PDF later phases).
8. **Desktop — PWA first, then Tauri v2 LAST** on the **Instabox stack VPS** (Rust lives there, not on the phone). Connect to PC follows once desktop exists.

## Bottom line
Toolchain is **ready**. The Android app, channel webhooks, and D1 device/pairing schema already exist. What's lacking is **feature wiring and product completion** — most importantly Phase 2 approval UI (web + Android), auth/pairing endpoints, automation triggers, and the terminal/editor/flavor features that make it match AntiGem. Tauri desktop is deliberately last and will be built on the Instabox stack VPS.
