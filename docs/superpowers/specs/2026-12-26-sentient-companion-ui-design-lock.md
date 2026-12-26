# Sentient Companion — Locked UI/UX Design Decision

Date: 2026-12-26
Status: **Locked** (by user)
Applies to: all Sentient Companion client surfaces (Web, Android, Desktop)
Reference mockup: `Sentient Companion — Dark Aurora` (desktop + Android, provided by user 2026-12-26)

## Intent

One premium, unmistakably branded visual system across web, Android, and desktop: dark aurora, high-contrast glass surfaces, violet → cyan accent. No generic default dashboard look.

## Locked stack

| Surface | Stack | Notes |
|---------|-------|-------|
| **Web** | **Next.js + shadcn/ui + Tailwind CSS** | Primary experience |
| **Android** | **Expo + React Native Reusables + NativeWind** | Compact version of the same system |
| **Desktop** | **PWA first, Tauri later** | PWA ships from the web build; Tauri v2 is last, built on the Instabox stack VPS |
| **Forbidden** | **Tamagui** | Do not use. Do not use default zinc shadcn dashboard look. |

## Visual tokens (locked)

| Token | Value |
|-------|-------|
| Background | Deep navy `#070B1A` |
| Surface | Glass cards (translucent dark navy with subtle border + blur) |
| Accent gradient | Violet → Cyan |
| Font | **Inter** |
| Icons | **Lucide** |
| Card radius | **16px** |
| Composer | **24px rounded glowing composer** |
| Color discipline | Violet/cyan for accent; green for free/ healthy/idle; amber for approvals/warnings; red for failure/destructive |

## Layout (locked)

- **Left history sidebar** — brand mark, "New Chat" (gradient CTA), chat search, Recent list, Workspace nav (Agents / Providers / Models / Settings), plan card, user footer
- **Top bar** — model pill with **quota ring** (e.g. `72%` + `1,280 / 1,800 credits`), Free/Paid badge, Agent status pill (`Idle` / `Live`), notifications
- **Center chat** — greeting pill, hero headline, canvas with aurora glow
- **Suggestion cards** — 4-column grid on desktop (Plan my week, Research & summarize, Build something, Automate a task), 2-column on Android
- **Agent process timeline card** — "Agent process" card with Live badge, step rows (Thinking / Searching / Calling tool), source chips, duration, progress, inline assistant response
- **Composer** — 24px rounded glowing bar with `+`, `/ for commands`, mic, mode toggle, send
- **Android** — same system, compact: top model pill + quota ring, 2×2 suggestion cards, compact process card, bottom tab bar (Chat / Agents / Models / Providers / Settings)

## Anti-goals

- No default zinc shadcn dashboard appearance.
- No Tamagui.
- No glow/decoration clutter beyond the aurora backdrop and glowing composer; keep alignment, spacing, and hierarchy calm.
- No divergence between web and Android design language (same tokens, same components conceptually).

## Relationship to existing code

- Current `web/` is a Vite + React + Tailwind Studio. Migration to Next.js + shadcn/ui is a separate planned effort; the locked tokens above govern that migration and all new UI work from this date.
- Current `android/` is Kotlin + Jetpack Compose (`com.sentient.operator`). The locked Android stack is Expo + React Native Reusables + NativeWind; migrating the Android client to that stack is a separate planned effort.
- Backend (`gateway/`) is unaffected — clients consume OpenAPI + SSE strictly.

## Decision log

- 2026-12-26 — User locked Web, Android, Desktop stacks; visual tokens; layout; anti-goals; PWA-first desktop with Tauri last on Instabox stack VPS; no Tamagui.
