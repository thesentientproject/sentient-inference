# Hermes Agent: a primary-source research file

**Version studied:** Hermes Agent `1.0.6` (from `pyproject.toml` on the `main` branch, retrieved 25 December 2026).
**Researched:** 25 December 2026.
**Scope:** what Hermes Agent is; its architecture and agent loop; provider/API modes; retries, fallback and routing; compression, caching and session persistence; a full feature map (toolsets, skills, memory, context files, checkpoints/rollback, cron, profiles/multi-agent, bot mode/messaging, plugins, MCP, delegation/Kanban, learning loop, terminal backends); exact commands and configuration; security, sandboxing and tool policy; and what a Node/TypeScript gateway such as `sentient-inference` should adopt, reimplement or ignore.
**Repository context:** this file is written for the `sentient-inference` workspace, whose `gateway/` is a small multi-provider inference router (OpenAI/Anthropic/Gemini request and response translation, provider/key failover, a Free/Paid catalog, admin APIs and a minimal Command Center), deliberately separate from companion chat/agent features. Hermes is an agent runtime and messaging gateway, not an inference router. The comparison is therefore about reusable control-plane ideas, not about replacing the router with Hermes.

Evidence markers used throughout: **[D]** official documentation, **[S]** source repository (or source-backed doc), **[I]** inference from the two, **[?]** unverified or contradictory.

---

## 0. Method, evidence and limits

### 0.1 Sources used

1. **Official Hermes documentation** at `https://hermesagent.com/docs`. Pages used include: installation; configuration; security; messaging; user-guide features (tools, skills, memory, context files, cron, checkpoints, MCP, browser, delegation); developer guide (architecture, agent loop, context compression and caching, provider runtime, session storage, plugins, gateway internals); and reference pages (tools, toolsets, environment variables). Where a page exceeded the fetch output limit, only the sections actually retrieved were used; the gap is noted in §11.3.
2. **The source repository** `https://github.com/NousResearch/hermes-agent` — `pyproject.toml` (version, Python range, exact dependency pins), the GitHub API metadata, and targeted raw file reads for structure and version confirmation. A full clone was not performed; the repository is very large (tens of thousands of commits and a very large test suite), so source verification was targeted at the files that carry the claims that matter for adoption.
3. **The project's own documentation site** was used as the authority for user-facing behaviour. The source repository is the authority for implementation shape and for claims the docs simplify. Where the two differ, both are stated.

### 0.2 What "primary source" means here

No blog post, competitor comparison or third-party review was used as evidence. Marketing copy was used only for packaging/pricing observations and is flagged as such. The docs site is Nous Research's own product documentation, not independent verification; it can drift from the code, so source reads were used to confirm the load-bearing facts (version, API modes, storage schema, plugin deprecation, security defaults).

### 0.3 Known source problems

- The URL `hermes-agent.nousresearch.com` does not resolve to a docs site; it serves the same marketing site as `hermesagent.com`. The correct docs host is `hermesagent.com/docs`. This discrepancy is recorded in §11.1 and is not a documentation error so much as a naming collision between the project's marketing domain and a plausible-looking repo domain.
- Several plausible doc slugs return HTTP 404: `/docs/user-guide/features/learning-loop`, `/docs/user-guide/features/self-improvement`, `/docs/user-guide/features/bot-mode`, `/docs/user-guide/features/terminal-backends`, `/docs/user-guide/features/messaging`, `/docs/user-guide/features`, `/docs/reference/cli-commands`. The real pages are `/docs/user-guide/messaging` (gateway/messaging), `/docs/user-guide/features/tools` (which contains terminal backends), and the developer-guide pages for the rest. This is a navigation/SEO problem, not evidence that the features are absent.
- The docs site is a Docusaurus build with client-side navigation; raw HTML fetches are large and sometimes truncated by the fetch tool. The anchors quoted below were extracted from the page HTML and are stable on the retrieved revision.

### 0.4 How to read the claims

Facts about behaviour that matter operationally are stated with a source. Numbers that the docs explicitly say vary (tool count, model count, channel count, plugin count) are given as ranges or "typically", not as fixed totals. Anything marked **[I]** is the author's synthesis and should be checked against the target architecture before being treated as a requirement.

---

## 1. What Hermes Agent is

### 1.1 Positioning

Hermes Agent is Nous Research's open-source (MIT) agent runtime: a Python application that runs an LLM loop with tools, persists conversations, can act through a messaging gateway, and is designed to improve itself by writing and refining skills from experience. The tagline on the repo is "The agent that grows with you"; the `pyproject.toml` description is "The self-improving AI agent — creates skills from experience, improves them during use, and runs anywhere" **[S]**.

It is not primarily an inference router. Its value is the control plane around a model: tool use, approvals, sessions, scheduling, multi-channel ingress, profiles, and a plugin/extension surface. That distinction matters for `sentient-inference`, which is a request/response translation and failover gateway: Hermes could in principle sit behind or alongside such a router, but the router does not need Hermes' agent loop.

### 1.2 Version and runtime

- Current `main` version: `1.0.6` **[S]**.
- Python: `requires-python = ">=3.11,<3.15"`; the comments state that 3.14 is the newest Python with wheels and that the project *only* supports 3.14, while allowing older Hermes installs on older Python to complete their update step **[S]**. In practice: first-party installs target Python 3.14; compatibility shims exist for upgrades from older versions.
- License: MIT, with `LICENSE` as the license file **[S]**.
- The project is Python-first, with JS/TUI and desktop components; it is not a Node/TypeScript runtime. A Node/TypeScript gateway should treat Hermes as a protocol/behaviour reference, not as a library to import without a Python sidecar **[I]**.

### 1.3 Release and repository scale

The repository is an active, large project: a very long commit history, a large test suite, and a broad source tree. Exact commit/test/file counts change continuously; they were observed during research but are not stable facts to quote in a design document. The practical implication is that Hermes moves fast: version-specific behaviour (especially plugin APIs and storage schema) should be pinned to a release, not to `main` **[I]**.

### 1.4 Packaging and hosting

- Install methods include installers/scripts, a Linux AppImage-style desktop bundle, Docker, Termux/Android, and a source/developer checkout; the docs recommend a PM-prepared source checkout for dependency changes **[D]** (`/docs/getting-started/installation`).
- First-party tooling managed by the installer includes a browser automation driver and other runtime dependencies; Python 3.14 is the first-party runtime. Nix is described as best-effort, not a supported primary path **[D]** (`/docs/getting-started/installation`).
- Docker layout uses `/opt/hermes` for the installation and `/opt/data` for persistent state/data, with the data directory deliberately separate from the code so upgrades do not wipe state **[D]** (`/docs/getting-started/installation`; corroborated by the storage docs).
- Hosting tiers: the marketing site offers a hosted/cloud option alongside local installs, with storage tiers. The exact plan names and limits were read from the marketing page during research but should be re-checked at purchase time because pricing and packaging change; they are not needed for the architectural comparison **[?]**.

### 1.5 Pricing (marketplace, verify before use)

The marketing site's published tiers at research time were Free $0, Plus $20/month, Super $100/month, and Ultra $200/month, with cloud storage tiers in the 4 GB/25 GB, 4 GB/100 GB and 8 GB/100 GB ranges depending on plan. **[?]** These are marketing-page figures, not API or source facts, and were not independently verified against billing. For a gateway decision, treat hosted pricing as a commercial input, not a technical one.

---

## 2. Architecture and the agent loop

### 2.1 System overview

The architecture page describes a single `AIAgent` facade that is shared across interfaces: CLI, gateway/ACP, batch and API. The same agent object/loop serves a terminal session, a chat message from a messaging platform, a scheduled job, and an API request; the interface differs, the core loop does not **[D]** (`/docs/developer-guide/architecture` — "System Overview", "Agent Loop"; `/docs/developer-guide/agent-loop` — "Two Entry Points").

Major subsystems, in the order the docs present them **[D]** (architecture — "Major Subsystems"):

1. **Agent loop** — turn lifecycle, message alternation, tool execution, budgets, callbacks.
2. **Prompt system** — system prompt, context files, memory, skills, tool schemas, compression state.
3. **Provider resolution** — selecting a model/provider, reasoning shapes, auxiliary models, fallbacks.
4. **Tool system** — tool registry, toolsets, MCP tools, approvals, sandbox execution.
5. **Session persistence** — SQLite state, message history, search, export, compaction archives.
6. **Messaging gateway** — platform adapters, authorization, delivery, session keys, hooks.
7. **Plugin system** — tools, hooks, platform adapters, memory/context providers, model providers.
8. **Cron** — scheduler, job store, execution workers, delivery, failure handling.
9. **ACP integration** — Agent Client Protocol surface for editors/IDEs.
10. **Trajectories** — recorded runs for debugging/evaluation/replay.

The docs also describe a CLI session path and a gateway message path as distinct entry points into the same core, plus a cron job path **[D]** (architecture — "Data Flow", "CLI Session", "Gateway Message", "Cron Job").

### 2.2 Agent loop internals

The agent-loop page is the most useful single description of runtime behaviour **[D]** (`/docs/developer-guide/agent-loop`):

- **Core responsibilities:** run a turn, maintain message state, call the model, execute tools, handle interrupts, apply compression/persistence, and enforce budgets/fallbacks.
- **Two entry points:** CLI and gateway/ACP (with batch/API around the same core). The gateway path includes ingress authorization, session resolution, delivery, and hooks before/after the core turn **[D]** (agent-loop — "Two Entry Points"; gateway internals — "Message Flow").
- **API modes:** the loop supports several model API shapes rather than one chat-completions dialect. The documented modes include chat completions, the OpenAI Codex responses path, the Anthropic messages path, the Bedrock converse path, and the Codex app-server path. This is why a gateway that only speaks one chat-completions schema is not equivalent to Hermes **[D]** (agent-loop — "API Modes"; provider runtime — "Native Anthropic path", "OpenAI Codex path").
- **Turn lifecycle:** build/refresh prompt → call model (interruptible) → parse tool calls → execute tools (sequential or concurrent per tool) → append results → repeat until a final answer or budget/stop condition. Interrupts are handled at API-call boundaries and around tool execution; the loop is designed to be responsive to new input while a turn is running **[D]** (agent-loop — "Turn Lifecycle", "Interruptible API Calls", "Tool Execution", "Execution Flow").
- **Message format and alternation:** tool results are appended as distinct messages; the loop enforces assistant/tool/user alternation rules and handles malformed or empty outputs. This is a real implementation concern for any reimplementation, not just a prompt detail **[D]** (agent-loop — "Message Format", "Message Alternation Rules").
- **Sequential vs concurrent:** tool execution has both modes; concurrency depends on tool safety and dependencies. The docs discuss execution flow and agent-level tools separately from regular tool calls **[D]** (agent-loop — "Sequential vs Concurrent", "Agent-Level Tools").
- **Callback surfaces:** the loop exposes hooks/callbacks for lifecycle events, tool usage, and completion; these are the seam plugins and gateway instrumentation use **[D]** (agent-loop — "Callback Surfaces"; plugins — "Available hooks").
- **Iteration budget:** a maximum number of model/tool iterations prevents runaway loops; the exact default is configuration-dependent and should be read from the version being deployed **[D]** (agent-loop — "Iteration Budget").
- **Fallback model:** a configured fallback model can be used when the primary fails, subject to what the provider/API path supports. The docs explicitly note that not everything supports fallback **[D]** (agent-loop — "Fallback Model", "Retry Receipts"; provider runtime — "Fallback models", "What does NOT support fallback"). Retry receipts are recorded, which matters for observability and for avoiding duplicate side effects.
- **Compression and persistence:** the loop integrates with the context engine and the session store; compression can happen in place (single stable session ID) or via a new session depending on the mode. The loop's compression hooks are separate from the gateway's session-hygiene compression **[D]** (agent-loop — "Compression and Persistence", "When Compression Triggers", "What Happens During Compression"; compression page — "Dual Compression System").

### 2.3 Prompt system and context assembly

The prompt is assembled from multiple sources rather than a single system message. The architecture page lists "Prompt System" as a subsystem; the context-files page explains the file layers; the memory page explains memory injection; the skills page explains progressive disclosure; and the compression page explains how the assembled context is summarized or cached **[D]** across those pages.

The practical model for a reimplementation: context assembly is a pipeline with explicit, ordered contributions (identity/soul, project instructions, memory, relevant skills, tool schemas, session history, compression summary, environment/date), and each contribution has a size/security policy. Hermes' exact ordering and formatting are version-specific; the important design property is that every block is attributable and replaceable **[I]**.

### 2.4 Provider resolution and API modes

Provider runtime resolution chooses a provider/profile for a request based on configuration precedence, then builds the client. The docs describe `ProviderProfile` objects, provider plugins under `plugins/model-providers/<name>/`, and the auxiliary client for non-primary tasks (summarization, reviews, routing) **[D]** (`/docs/developer-guide/provider-runtime` — "Provider Runtime Resolution", "Auxiliary model routing", "Fallback models"). Resolution precedence and output are documented; the page distinguishes chat-completions reasoning shapes, native Anthropic, OpenAI Codex, and auxiliary routing **[D]** (same page — "Chat-completions reasoning shapes", "Native Anthropic path", "OpenAI Codex path", "Resolution precedence").

Key implications:

- A gateway needs a provider abstraction that can express at least: chat completions, responses/Codex, Anthropic messages, Bedrock converse, and app-server/transport-specific protocols. Translating all of them into one internal schema is possible but lossy unless the schema preserves streaming, tool-use, reasoning, and provider-specific parameters **[I]**.
- Auxiliary tasks (summarization, memory review, cron pre-checks, compression) should route to a cheaper model by default, with the option to use the primary. Hermes documents separate auxiliary configuration and per-task overrides **[D]** (provider runtime — "Auxiliary model routing"; compression — "Summarization model/provider configured under auxiliary").
- Fallback is not universal: some API paths/providers cannot fail over transparently, and fallback may change tool/result semantics. A failover router must distinguish "request failed before any side effects" from "tool already ran" **[D]** (agent-loop — "Fallback Model"; provider runtime — "What does NOT support fallback").

### 2.5 Tool system

The tools page and tools-reference page describe a registry with toolsets, per-tool availability, approval hooks, and execution in the chosen terminal/computer backend **[D]** (`/docs/user-guide/features/tools` — "Available Tools", "Using Toolsets"; `/docs/reference/tools-reference` — grouping and caveats). The tools reference explicitly says the total number depends on platform, configuration and plugins, and therefore groups tools rather than giving one total **[D]** (tools-reference — intro).

Observed groups include browser (4 tools), file (4), terminal (2), desktop/GUI (11 in desktop sessions), web (2), Kanban (15 when active), project (1 desktop), connection/catalog (2), Discord (2), video (3), plus standalone tools such as memory, clarify, delegate_task, execute_code, cronjob_manage, session_search, and skill tools **[D]** (tools-reference — grouping list). This is a useful reminder that "70+ tools" is a plausible upper bound for a desktop-enabled install, not a universal count **[I]**.

Tools are exposed to the model with schemas; plugins and MCP can add more. Tool results can carry annotations, images, and structured metadata; the docs discuss tool-result sanitization for MCP and image results **[D]** (tools — "Tool result annotations"; MCP — "Tool-result sanitization and `_meta`", "Image results").

The tool execution backend is pluggable: local shell, Docker, SSH, Singularity/Apptainer, Sprites, Modal, Vercel Sandbox, and plugin backends. The same tool interface can therefore run on a laptop, a container, a remote host, or a serverless sandbox **[D]** (tools — "Terminal Backends"; configuration — "Terminal Backend Configuration", "Backend Overview").

### 2.6 Session persistence and storage

Session storage is SQLite by default in `~/.hermes/state.db`, WAL mode, schema version 35 at the researched revision, with a storage abstraction behind it **[D]** (`/docs/developer-guide/session-storage` — "Hermes home and agent isolation", "SQLite Schema", "Schema Version and Migrations", "Write Contention Handling"). Tables include sessions, messages, FTS5/trigram search tables, session model usage, runtime epoch, session admissions, worker executions/receipts, delivery obligations, and related bookkeeping **[D]** (same — "Sessions Table", "Messages Table", "Other tables"). The exact schema is versioned and migrated; the docs show the schema as a contract and warn that changes go through migrations **[D]** (same — "Making storage changes", "Schema Version and Migrations").

Important properties:

- The gateway is described as the canonical session writer over an internal WebSocket/API path, with CLI/API paths coordinating rather than silently diverging **[D]** (session-storage — "Gateway exception-path input ownership"; gateway internals — "Message Flow").
- Profiles get separate homes/config/memory/sessions, so a profile is not just a system-prompt variant **[D]** (`/docs/user-guide/profiles` — "How it works"; session-storage — "Hermes home and agent isolation").
- Compaction archives old sessions (`active=0`) rather than deleting history by default; `message_uid` remains stable for durable references **[D]** (session-storage — "Session Lineage"; compression — "In-place compaction (single stable session id)").
- Export, prune, and backup are first-class operations; the docs distinguish backup/restore from export and pruning **[D]** (session-storage — "Export and Cleanup", "Database Location").
- Write contention is handled with budgets: routine writes ~20 s, transcript writes ~60 s, activity updates ~0.5 s; a ~1 s SQLite timeout; `BEGIN IMMEDIATE` transactions; checkpoints every ~50 writes. These numbers are implementation details of the researched revision and may change **[D]** (session-storage — "Write Contention Handling").

### 2.7 Messaging gateway and process model

The gateway is a long-running background process that connects to 20+ external platforms through a unified architecture **[D]** (`/docs/user-guide/messaging` — "Architecture"; gateway internals — intro). It owns session routing, authorization, delivery, per-channel overrides, and background maintenance, while delegating the actual agent turn to the core agent **[D]** (gateway internals — "Architecture Overview", "Message Flow").

The messaging page documents the platform comparison, setup, gateway commands, slash commands, session management, delivery reliability, per-channel overrides, silence handling, security (allowlists and DM pairing), redirects, clarify questions, tool progress, background sessions, and process notifications **[D]** (`/docs/user-guide/messaging`, section list). The gateway-internals page adds canonical group metadata, private control workers, native HTTP authentication, launch credentials, token locks, process management, hooks, memory-provider integration, background maintenance, and `/login` **[D]** (`/docs/developer-guide/gateway-internals`, section list).

Deployment notes: one gateway per host by default, with multiple profiles multiplexed behind one gateway process; systemd `Type=notify` and a watchdog; exit codes 75 (transient/unavailable) and 78 (configuration/permanent) carry meaning; restart notifications and a circuit breaker are part of the operational model **[D]** (gateway internals — "Process Management", "Architecture Overview"; messaging — "Built-in event-loop liveness watchdog", "Optional Linux event-loop watchdog"). Exact exit-code semantics should be pinned to the version **[I]**.

### 2.8 Design principles

The architecture page's "Design Principles" and "File Dependency Chain" sections describe the project's internal constraints: clear boundaries between agent/provider/tool/session layers, explicit data flow, and a file dependency graph that makes the large codebase navigable **[D]** (`/docs/developer-guide/architecture` — "Design Principles", "File Dependency Chain"). For a smaller gateway, the transferable lesson is to keep the model/tool/session boundaries explicit and avoid a single monolithic handler that couples transport, policy, and persistence **[I]**.

---

## 3. Feature map (condensed)

This is a map, not an exhaustive manual. Each row points to the page that has the operational detail.

| Area | What it does | Where the detail is |
|---|---|---|
| Tools & toolsets | Registry of model-visible tools; toolsets group/enable them; per-platform and per-plugin availability; approvals and sandbox execution | `/docs/user-guide/features/tools`; `/docs/reference/tools-reference` |
| Skills | On-demand knowledge documents with progressive disclosure; SKILL.md format; `/learn`; security scan/revocation/trust; project-local skills; write approval | `/docs/user-guide/features/skills` |
| Memory | MEMORY.md/USER.md with caps; frozen snapshot at session start; session search; background review; external memory providers; write approval | `/docs/user-guide/features/memory` |
| Context files | AGENTS.md/CLAUDE.md/.cursorrules/SOUL.md/.hermes.md precedence; directory chain; progressive subdirectory discovery; injection protection; size limits | `/docs/user-guide/features/context-files` |
| Checkpoints/rollback | Shadow-git snapshots before destructive file/terminal operations; opt-in in v2; `/rollback`; one checkpoint per directory per turn | `/docs/user-guide/features/checkpoints` |
| Cron | Natural-language/cron/ISO schedules; `cronjob_manage`; scripts + `wakeAgent`; `context_from`; continuity; per-job model pinning; catch-up/grace/jitter; notepad; no-agent mode; jobs file; output dirs; doctor/failure handling | `/docs/user-guide/features/cron` |
| Delegation/subagents | `delegate_task` child agents; isolated context; background; structured output; max iterations/timeout; steering; `/agents`; `/review`; model override; cost strategies | `/docs/user-guide/features/delegation` |
| MCP | Stdio/HTTP servers, OAuth/mTLS, tool filtering, spend/cost limits, utility tools, presets, sanitization, per-user identity | `/docs/user-guide/features/mcp` |
| Browser | `browser_exec` Python-over-CDP, raw CDP, dialogs, vault; local Chromium or cloud browsers | `/docs/user-guide/features/browser` |
| Plugins | Python SDK, portable Agent Plugins v1, legacy native API deprecated; plugin types; manifest; discovery/install/scan/isolation; hooks; capabilities/consent | `/docs/developer-guide/plugins`, `/docs/user-guide/features/plugins` |
| Profiles/agents | Separate HERMES_HOME, config, memory, sessions, gateway PIDs; clone/select/use/delete; token locks; multiplexed gateways; sharing | `/docs/user-guide/profiles` |
| Messaging/gateway | 20+ adapters; session keys; authorization; DM pairing; delivery ledger; hooks; per-channel overrides; silence tokens; background sessions; process/watchdog/exit codes | `/docs/user-guide/messaging`, `/docs/developer-guide/gateway-internals` |
| Terminal backends | Local, Docker, SSH, Singularity/Apptainer, Sprites, Modal, Vercel Sandbox; persistent shell; sudo; resources/security; sync/volume/credential details | `/docs/user-guide/features/tools` (Terminal Backends), `/docs/user-guide/configuration` (Terminal Backend Configuration) |
| ACP/IDE | Agent Client Protocol integration for editors | `/docs/developer-guide/architecture` (ACP Integration) |
| Trajectories | Recorded runs for debugging/evaluation | `/docs/developer-guide/architecture` (Trajectories) |
| Learning/self-improvement | Skills from experience, `/learn`, background review, repeated-failure review nudges; some doc slugs are 404, so treat the concept as present but the page path as uncertain | `/docs/user-guide/features/skills`, `/docs/user-guide/features/cron`, `/docs/user-guide/features/memory`; 404 slugs in §11.1 |

**Not a feature:** Hermes is not an inference-router product. It has provider/fallback logic and an AI Gateway/OpenRouter/custom-base-URL story, but its core is agent execution, not OpenAI-compatible translation with a Free/Paid catalog **[I]**.

---

## 4. Configuration, commands and operational surface

### 4.1 Configuration model

All settings live under `~/.hermes/` by default. The configuration page describes a directory structure with `config.yaml`, `.env`, `SOUL.md`, `profile.yaml`, `auth.json`, `state.db`, and related state files; credentials belong in `.env` or an external secret source, while behaviour belongs in `config.yaml` where a key exists **[D]** (`/docs/user-guide/configuration` — "Directory Structure", "Managing Configuration", "Configuration Precedence", "Credentials written by Hermes"). Environment-variable substitution and provider timeouts are supported; some variables are process-only overrides or internal bridge variables and should not be committed just because they are documented **[D]** (`/docs/reference/environment-variables` — intro, "Internal bridge variables").

Precedence is explicit: settings from `config.yaml` can be overridden by the environment for process-only knobs, but for platform YAML-bridge settings an explicit `config.yaml` key replaces an inherited process value; a value in `.env`/managed `.env`/external secrets still takes precedence over `config.yaml` **[D]** (`/docs/reference/environment-variables` — intro). This is a subtle but important rule for container/service deployments: do not assume the shell environment wins everywhere.

Runtime limits, database settings, emergency disk reserve, update behavior/background checks, and terminal backend configuration are all first-class config areas **[D]** (`/docs/user-guide/configuration` — "Runtime Limits", "Database Settings", "Update Behavior", "Terminal Backend Configuration").

Common config shapes observed in the docs (short examples, not exhaustive):

```yaml
toolsets: [web, file, terminal]        # enable a subset; CLI can also override per invocation
checkpoints:
  enabled: true                        # opt-in as of v2
approvals:
  mode: smart                          # smart | manual | off (availability varies)
  deny: [...]                          # user-defined deny rules
  tools:
    terminal:
      approve: [...]                   # per-tool policy
skills:
  write_approval: true                 # guard agent-created skill writes
delegation:
  backend: ...                         # delegation backend
  auto_resume: false                   # opt-in automatic resume
```

The exact key names and allowed values move between releases; the docs should be treated as the authority for the pinned version, and unknown keys should be rejected or warned about rather than silently ignored **[I]**.

### 4.2 Command-line surface

The CLI is the primary local interface. Documented patterns include:

- `hermes chat` for interactive chat; `--toolsets web,file,terminal` to restrict/enable toolsets; `--checkpoints` to enable per-session checkpoints.
- `hermes gateway ensure` / `hermes gateway attach` for gateway lifecycle and attaching a control client; `hermes pause` to pause everything; `hermes cron cancel` to stop an in-flight run; `hermes cron doctor` for fleet health; `hermes approvals suggest` to mine approval history for proposed allow rules **[D]** (cron — "Pausing everything: `hermes pause`", "Stopping a run in flight: `hermes cron cancel`", "Fleet health check: `hermes cron doctor`"; security — "Mining Approval History (`hermes approvals suggest`)"; gateway internals — "`hermes gateway ensure`", "`hermes gateway attach`").
- Profile commands: `hermes profile` create/clone/list/use/delete; `-p`/`--profile` selects an agent; `hermes profile use` sets a sticky default; command aliases exist **[D]** (`/docs/user-guide/profiles` — "Creating an agent", "Command aliases", "The -p flag", "Sticky default (`hermes profile use`)", "Managing agents").
- Cron: create/edit/list/pause/resume/remove via the `cronjob_manage` tool or CLI; jobs can be created from chat with `/cron`; schedules accept natural language, cron expressions, and ISO timestamps; per-job timezone, model pinning, catch-up window, grace, jitter, and skills are supported **[D]** (`/docs/user-guide/features/cron` — "Creating scheduled tasks", "Editing jobs", "Lifecycle actions", "Catch-up window", "Jitter", "Skill-backed cron jobs", "Per-job timezone").
- MCP: add/manage servers from the CLI or chat; tool selection can be configured per server; `hermes import-agent claude-code` is documented as a way to bring in an existing agent's MCP/tool setup **[D]** (`/docs/user-guide/features/mcp` — "Adding a server from the command line", "Managing servers from chat", "Built-in presets").
- Plugins: install/update/enable/disable/uninstall from the CLI or dashboard; plugin doctor/validation exists; project-local plugins live under `./.hermes/plugins/` **[D]** (`/docs/developer-guide/plugins` — "Managing plugins", "Project-local plugins"; `/docs/user-guide/features/plugins` — "Managing plugins").

Slash commands inside chat include `/cron`, `/model`, `/resume`, `/rollback`, `/learn`, `/agents`, `/review`, `/approvals preapproved`, and platform-specific controls such as `/platforms list|pause|resume` **[D]** (cron — "In chat with `/cron`"; session-storage/messaging — "Finding Past Sessions (`/resume`)"; checkpoints — `/rollback`; skills — `/learn`; delegation — "`/agents`", "`/review`"; security — "Preapproved-only chats (`/approvals preapproved`)"; gateway internals/messaging — `/platforms`). The full slash-command set is version-dependent; the docs list the important ones rather than promising a stable complete set **[I]**.

### 4.3 Daemon, service and lifecycle

The gateway runs as a background process/service. Docs cover `hermes gateway ensure`, optional service installation, systemd `Type=notify` with watchdog, an event-loop liveness watchdog, a stack dump on `SIGUSR2`, and process management/restart notifications **[D]** (gateway internals — "Optional service installation", "`hermes gateway ensure`," "Process Management", "Background process notifications"; messaging — "Gateway Commands", "Built-in event-loop liveness watchdog", "Optional Linux event-loop watchdog", "Stack dump on demand (`SIGUSR2`)"). Exit codes 75 and 78 are documented as meaningful (transient vs configuration/permanent), and restart/health behavior depends on the supervisor **[D]** (gateway internals — "Process Management"; messaging — watchdog sections). A Node/TS deployment should define its own supervisor contract and log a machine-readable reason, rather than assuming Hermes' exit codes **[I]**.

### 4.4 Profiles and agents (operational)

Profiles are separate agent homes, not just prompt variants. Each has its own config, memory, sessions, credentials, and gateway process ownership; the docs warn never to share one home between profiles and offer an external memory provider when sharing memory is genuinely wanted **[D]** (`/docs/user-guide/profiles` — "How it works", "Sharing an agent"; session-storage — "Hermes home and agent isolation"). Operations: create blank, clone config only, clone everything, clone from a specific agent, sync imports, opt into cloning messaging channels with `--clone-channels`, name the default, delete, and list/use **[D]** (profiles — "Creating an agent", "Clone config only (`--clone`)", "Clone everything (`--clone-all`)", "Clone from a specific agent", "Messaging channels are never cloned (`--clone-channels` to opt in)", "Naming the default agent", "Deleting an agent", "Using agents"). Multiple gateways can be multiplexed behind one gateway per host; token locks prevent collisions; persistent services are supported; different bot tokens are supported per profile **[D]** (profiles — "Running gateways", "Different bot tokens", "Safety: token locks", "Persistent services"; gateway internals — "Token Locks").

---

## 5. Security, sandboxing and tool policy

### 5.1 Eight-layer model

The security page presents eight layers: user authorization, dangerous-command approval, file-write safety, container isolation, network/egress controls, plugin/tool provenance, secrets handling, and audit/observability (the page's own enumeration) **[D]** (`/docs/user-guide/features/security` — "Overview"). The exact labels are less important than the property: every boundary is explicit and configurable, with a non-overridable floor for the worst cases **[I]**.

### 5.2 Dangerous-command approval

Approval modes include smart, manual, and off, with a hardline blocklist that is always-on and cannot be overridden by user config **[D]** (`/docs/user-guide/features/security` — "Approval Modes", "Hardline Blocklist (Always-On Floor)"). Smart approval is context-aware: it asks when a command is risky, preapproves known-safe patterns, and can be scoped. Manual requires a decision; off disables prompting but still respects the hardline/deny rules **[D]** (same — "Approval Modes", "What Triggers Approval").

Key details:

- Per-tool policy via `approvals.tools`, and user deny rules via `approvals.deny`; permanent allowlists exist but should be treated as a deliberate weakening **[D]** (security — "User-Defined Deny Rules (`approvals.deny`)", "Per-Tool Approval Policy (`approvals.tools`)", "Permanent Allowlist").
- Cron/single-query/unattended modes default to `deny` for approvals, so automation does not silently become interactive **[D]** (security — "Approval Modes", "What Triggers Approval"). The exact defaults are version-dependent; verify before relying on them **[I]**.
- Supervised-gateway lifecycle restriction, remote repository writes with nobody present, and connected-app action reviews are separate policy surfaces; a tool that can write or send is treated as potentially destructive even if it looks like a read **[D]** (security — "Supervised-gateway lifecycle restriction", "Remote repository writes with nobody present", "What a connected-app action will do").
- `execute_code` scripts are a distinct execution surface with their own approval/observability treatment **[D]** (security — "`execute_code` Scripts").
- Approval flows differ for CLI and gateway/messaging; timeouts exist; approval history can be mined to propose allow rules **[D]** (security — "Approval Flow (CLI)", "Approval Flow (Gateway/Messaging)", "Approval Timeout", "Mining Approval History (`hermes approvals suggest`)").
- YOLO mode is documented as an explicit, high-risk mode; it is not the default and should not be a deployment baseline **[D]** (security — "YOLO Mode").

### 5.3 File-write safety

Protected paths are always blocked; `HERMES_WRITE_SAFE_ROOT` provides an optional sandbox root; cron/Hermes state and other internal paths are protected; file writes are checked before mutation **[D]** (security — "File Write Safety", "Protected paths (always blocked)", "HERMES_WRITE_SAFE_ROOT (optional sandbox)", "Cron and other Hermes state"). Checkpoints complement this by snapshotting before destructive file/terminal operations, but checkpoints are opt-in and are not a substitute for write policy **[D]** (`/docs/user-guide/features/checkpoints` — "What Triggers a Checkpoint").

### 5.4 Gateway authorization

Authorization order is documented: platform allowlist → per-user/per-room policy → DM pairing → global policy, with the exact check order and defaults on the security page **[D]** (`/docs/user-guide/features/security` — "User Authorization (Gateway)", "Authorization Check Order", "Platform Allowlists", "DM Pairing System"). Allowlists can be per-platform, cross-platform, per-platform-all, or global-all; the docs explicitly warn that allow-all is dangerous for bots with terminal access **[D]** (security — "Platform Allowlists", and the messaging page's warning that explicit allow-all is NOT recommended for bots with terminal access). DM pairing uses a code shown to the user and approved by an admin; pending/approved users can be listed, approved, revoked, and cleared **[D]** (security — "DM Pairing System"; messaging — "DM Pairing (Alternative to Allowlists)"). Other bots in a chat and admins-vs-regular-users distinctions are covered **[D]** (messaging — "Other bots in a chat", "Admins vs Regular Users").

Cross-origin `/resume` is admin-only; persistent `/model` overrides and channel overrides exist, with policy around what a non-owner can change **[D]** (messaging — "Finding Past Sessions (`/resume`)", "Persistent `/model` Overrides", "Per-Channel Model & System Prompt Overrides"; gateway internals — "Revision-checked session metadata"). A reimplementation should treat session identity and authorization as one problem: a valid session token is not sufficient if the caller is not authorized for that chat/agent.

### 5.5 Container isolation and sandboxing

Docker is the flagship isolation backend. Documented security flags include a read-only root filesystem, dropped Linux capabilities, no privilege escalation, and a PID namespace/limit (PID 256 in the docs' example), plus resource limits and persistent state via volumes/config **[D]** (`/docs/user-guide/features/security` — "Container Isolation", "Docker Security Flags", "Resource Limits", "Filesystem Persistence"; tools — "Docker Backend", "Container Security", "Container Resources"). The container is designed to hold persistent state across turns so the agent can continue work, while the host filesystem is not implicitly writable **[D]** (tools — "Docker Backend", "Remote-to-Host State Sync on Teardown"; security — "Filesystem Persistence"). Volume mounts, credential forwarding, running as the host user, AppArmor/snap caveats, and optional launch-directory mounts are documented configuration details **[D]** (`/docs/user-guide/configuration` — "Docker Volume Mounts", "Docker Credential Forwarding", "Running the Container as Your Host User", "Snap-packaged Docker (AppArmor)", "Optional: Mount the Launch Directory into `/workspace`"; tools — "Container Resources", "Container Security").

Other backends have their own isolation story: SSH is a remote host (trust boundary is the SSH credentials/host), Modal/Vercel are serverless sandboxes, Singularity/Apptainer are HPC-style containers, and Sprites is a hosted sandbox backend **[D]** (tools — "Terminal Backends", each backend subsection; configuration — "Backend Overview", "SSH Backend", "Modal Backend", "Daytona Backend", "Vercel Sandbox Backend", "Singularity/Apptainer Backend", "Sprites Backend"). The docs include a "Remote-to-Host State Sync on Teardown" section because state persistence and cleanup differ by backend **[D]** (configuration — "Remote-to-Host State Sync on Teardown").

For a Node/TS gateway, the practical takeaway is to make the execution backend a first-class interface with explicit guarantees: filesystem visibility, persistence lifetime, network egress, credentials, process limits, and teardown/sync semantics. Do not assume "container" means the same isolation across providers **[I]**.

### 5.6 Egress, network and secrets

The environment reference documents an egress proxy for sandbox-injected traffic, terminal/container resource variables, SSH backend variables, persistent-shell variables, and provider auth/OAuth variables **[D]** (`/docs/reference/environment-variables` — "Egress proxy (sandbox-injected)", "Terminal Backend", "SSH Backend", "Container Resources", "Persistent Shell", "Provider Auth (OAuth)"). Secrets belong in `.env` or an external secret source; provider plugins can use OAuth; the plugin system has a secret-source plugin type **[D]** (`/docs/developer-guide/plugins` — "Plugin types"; `/docs/reference/environment-variables` — "Provider Auth (OAuth)"). Credential forwarding into containers and OAuth token handling are explicit configuration concerns **[D]** (`/docs/user-guide/configuration` — "Docker Credential Forwarding"; MCP — "mTLS / client certificates", "Per-user identity header").

---

## 6. Terminal backends in detail

The terminal backend is the execution substrate for shell/computer tools. The docs distinguish a local backend from remote/serverless/container backends and describe persistent shell, sudo, background processes, repeated waits, and resource limits **[D]** (`/docs/user-guide/features/tools` — "Terminal Backends", "Background Process Management", "Repeated waits on a quiet process", "Sudo Support"; `/docs/user-guide/configuration` — "Terminal Backend Configuration", "Backend Overview", "Persistent Shell").

| Backend | Role | Notable operational facts |
|---|---|---|
| Local | Host shell/computer | Simplest; inherits user privileges and filesystem; no isolation by default |
| Docker | Isolated container | Persistent container across turns; read-only rootfs/dropped caps/no-priv-escalation hardening; volumes, credentials, host-user mode, AppArmor caveats; state sync on teardown |
| SSH | Remote host | Trust is the SSH connection; host key/credential handling; remote-to-host state sync |
| Singularity/Apptainer | HPC/container | Runtime for environments where Docker is unavailable; overlay/singularity specifics |
| Sprites | Hosted sandbox | Backend plugin; provisioning/state semantics per backend |
| Modal | Serverless cloud | Serverless execution; cold start/latency and state persistence constraints |
| Vercel Sandbox | Serverless/cloud | Sandboxed execution; network/filesystem constraints |
| Plugin backends | Extensible | Additional backends via plugins; same tool interface |

**[S]/[D]** The exact plugin backend list and capabilities are version-dependent; the docs list singularity and sprites as plugin backends in addition to the built-ins **[D]** (tools — "Terminal Backends"; configuration — "Backend Overview").

Operational details worth carrying over:

- **Persistent shell:** long-running processes/shell state can persist within a session; background process management tracks processes and notifies on completion; repeated waits on a quiet process have a documented behavior to avoid busy-looping **[D]** (tools — "Background Process Management", "Repeated waits on a quiet process", "Persistent Shell").
- **Sudo:** sudo support is configured/documented; it changes privilege and approval semantics, so it should be explicit rather than implicit **[D]** (tools — "Sudo Support").
- **Resources:** container resource limits are configurable; the docs cover memory/CPU/PID-style limits and the interaction with the host **[D]** (tools — "Container Resources"; security — "Resource Limits").
- **State sync:** remote backends may need explicit sync/teardown behavior; local/container persistent state is designed to survive across turns **[D]** (configuration — "Remote-to-Host State Sync on Teardown", "Docker Volume Mounts"; tools — "Docker Backend").
- **Security:** container hardening flags, resource limits, and filesystem persistence are documented; the same backend used for a trusted local job is not automatically appropriate for an untrusted plugin/MCP server **[D]** (security — "Container Isolation", "Docker Security Flags"; tools — "Container Security").

**Adoption note:** a Node/TS gateway does not need to implement all seven backends. It needs one local execution interface, one container interface, and a pluggable abstraction for remote/serverless sandboxes, with explicit persistence and teardown semantics. The rest can be adapters **[I]**.

---

## 7. Plugins and extension points

### 7.1 Plugin landscape

Hermes has two layers of extension story, and the distinction matters:

1. **Portable Agent Plugins v1 packages** — a documented package format with a manifest (`plugin.yaml`), Python entry point (`__init__.py`), optional `schemas.py` and `tools.py`, and a compatibility contract. This is the forward path for new plugins **[D]** (`/docs/developer-guide/plugins` — "Portable Agent Plugins v1 packages", "Native plugin compatibility contract", "Manifest v2 reference"; `/docs/user-guide/features/plugins` — "Plugin types", "Pluggable interfaces — where to go for each").
2. **Legacy native plugins** — the older `register(ctx)` API with direct `ctx.register_*` calls. The docs explicitly mark this deprecated for new Python plugins and provide a migration path; a compatibility manifest was removed in September 2026, and `hermes_state` was replaced by the storage interface (`persistence_assembly.open_persistence`) **[D]** (build-plugin page — "Deprecation policy", "Sep 2026 module decomposition: old import paths removed", "`hermes_state` deprecated: use the storage interface"; plugins page — "Migration for existing users").

The plugin page also distinguishes **project-local plugins** (`./.hermes/plugins/`), **NixOS declarative plugins**, **plugin packs**, and plugins from a catalog/private repository **[D]** (plugins page — "Project-local plugins", "NixOS declarative plugins", "Plugin packs", "Discovering plugins — the Hermes plugin catalog", "Installing from a private repository").

### 7.2 What plugins can do

Plugin types include model providers, platforms, memory, context engines, image generation, computer use, delegation, secret sources, dashboard auth, and TTS/STT **[D]** (`/docs/developer-guide/plugins` — "Plugin types"; `/docs/user-guide/features/plugins` — "Plugin types"). Plugins can register tools, hooks, platform adapters, memory/context providers, model providers, and UI/desktop components; they can ship data files, durable state (including a SQLite DB in WAL mode), settings forms, and platform actions **[D]** (build-plugin page — "What else can plugins do?", "Ship data files", "Store durable state", "Settings form in the Desktop"; plugins page — "Platform actions", "Plugin capabilities and consent").

Install-time security scanning, provenance/update checks, capability/consent prompts, and optional out-of-process isolation (`plugins.isolation`) are documented **[D]** (plugins page — "Install-time security scanning", "Update checks and provenance", "Running plugins out of process (`plugins.isolation`)", "Plugin capabilities and consent"). The allow-list is opt-in with a few exceptions; the docs are careful that the allow-list does **not** gate everything, and approval transports are a separate concern **[D]** (plugins page — "Plugins are opt-in (with a few exceptions)", "What the allow-list does NOT gate", "Approval transports").

Mid-run activation is a documented subtlety: tools/prompt contributions deferred by a plugin may take effect only in the next session, while gateway commands/hooks can be active immediately **[D]** (developer-guide plugins — "Available hooks", "Plugin code inside the gateway"; plugins page — "Available hooks"). A reimplementation should define the same distinction: static tool/prompt registration vs dynamic commands/hooks, and whether a plugin can change the running turn.

### 7.3 Plugin discovery and lifecycle

Plugins are discovered from several locations (user, project, installed/package, Nix declarative), enabled/disabled/neither states are distinct, and update checks/provenance apply **[D]** (plugins page — "Plugin discovery", "Enabled vs. disabled vs. neither", "Update checks and provenance"). The docs describe a plugin catalog and packs, one-click install links on Desktop, and dependency preparation/preservation **[D]** (plugins page — "Discovering plugins — the Hermes plugin catalog", "Plugin packs", "One-click install links (Desktop)", "Dependency preparation and preservation"). "Plugin doctor"/validation is part of the build/test workflow **[D]** (build-plugin page — "Validate with Plugin Doctor", "Step 6: Test it").

For a Node/TS gateway, the transferable design is a manifest with explicit capabilities, a signed/provenance-aware install path, an opt-in default, a separate approval for risky capabilities, and an isolation story for untrusted plugins. Do not let "plugin" mean "arbitrary code with ambient permissions" **[I]**.

---

## 8. Cron, delegation, MCP and browser specifics

### 8.1 Cron

Cron is a scheduler plus a job store plus execution workers, not just a timer. The docs describe a single `cronjob_manage` tool with action-style operations (create/update/pause/resume/remove/run/etc.) rather than many separate tools **[D]** (`/docs/user-guide/features/cron` — "What cron can do now", "Creating scheduled tasks", "Editing jobs", "Lifecycle actions").

Key behaviors **[D]** (cron — "How it works", "Gateway scheduler behavior", "Restart-safe workers under systemd", "Execution history", "Catch-up window", "Jitter", "Admission recovery", "Remember a cursor between runs", "Skill-backed cron jobs", "Running a job inside a project directory", "Per-job timezone", "Agent-managed scheduling (cron jobs that manage cron jobs)", "Repeated-failure review nudge", "Automatic re-runs when the model was unreachable", "Holding a job through a closed provider usage window", "Failure incidents: alert once, remind on a cooldown, acknowledge", "Fleet health check: `hermes cron doctor`"):

- Schedules accept natural language, cron expressions, and ISO timestamps; per-job timezone is supported; pinned and local-time jobs behave differently in a shipped agent.
- Jobs can carry context from previous runs (`context_from`), continuity settings, a notepad, skills, a project directory, a model override, and a no-agent mode.
- A pre-dispatch `wakeAgent` check and admission recovery decide whether a run should start; jobs are stored in `~/.hermes/cron/jobs.json` (path per docs) with output under `cron/output/{job_id}/` **[D]** (cron — "Jobs Hermes schedules for you", "How it works", "Execution history").
- The gateway scheduler handles dispatch; restart-safe workers run under systemd; execution history records runs; repeated failures get a review nudge; unreachable models can trigger automatic re-runs; a closed provider usage window can hold a job; failure incidents alert once, remind on a cooldown, and require acknowledgment.
- Catch-up after downtime is bounded by a catch-up window; jitter avoids thundering herds; a paused job is a safe canary.
- Cron jobs can manage other cron jobs (agent-managed scheduling), which is powerful and needs the same approval/deny policy as any agent action **[D]** (cron — "Agent-managed scheduling (cron jobs that manage cron jobs)").

**Adoption note:** a scheduler is easy; the hard parts are idempotency, admission/dedup, catch-up semantics, delivery records, failure taxonomy, and not double-running side effects. Copy the state machine, not the JSON file format **[I]**.

### 8.2 Delegation and subagents

`delegate_task` spawns child `AIAgent` instances with isolated context, inherited tool access, and their own terminal sessions; each child gets a fresh conversation and only its final summary enters the parent's context **[D]** (`/docs/user-guide/features/delegation` — "How Subagent Context Works", "Inherited Tool Access", "Single Task", "Parallel Batch", "Structured Output (`output_schema`)").

Additional documented behavior **[D]** (delegation — "Completion delivery", "Background process lifetime", "Approvals from background children", "Batch Mode Details", "Independent completions (opt-in)", "Durable background completions", "Child background-process notifications", "Handing a process to the parent", "Model Override", "Cost strategy: frontier planner, inexpensive workers", "Delegation strategies (`delegation.backend`)", "Max Iterations", "Child Timeout", "Failure Visibility", "Stall Detection for Background Subagents", "Monitoring Running Subagents (`/agents`)", "Steering a Running Subagent", "Automatic resume (`delegation.auto_resume`, opt-in)"):

- Background children can deliver later; admission refusals do not consume budget; child approvals are a distinct policy surface.
- `output_schema` gives structured results; parallel batches can run independent completions (opt-in) and produce durable background completions.
- Model override and cost strategies let a frontier planner route to inexpensive workers; `delegation.backend` selects the strategy.
- Max iterations and child timeout bound runaway work; failure visibility and stall detection surface hung children; `/agents` monitors; steering can guide a running subagent; auto-resume is opt-in.
- `/review` runs a review with a configurable review model; inherited tool access determines what a worker can do and return.

**Adoption note:** subagents are a fan-out/fan-in control pattern. A gateway that supports only one inference call cannot implement this without a job/child runtime; if it does, isolate child context and tool permissions, and make completion delivery explicit **[I]**.

### 8.3 MCP

MCP connects Hermes to external servers over stdio or HTTP, with OAuth, mTLS/client certificates, per-user identity headers, and tool filtering **[D]** (`/docs/user-guide/features/mcp` — "What MCP gives you", "Two kinds of MCP servers", "Stdio servers", "HTTP servers", "OAuth-authenticated HTTP servers", "mTLS / client certificates", "Per-user identity header", "Per-server filtering", "How Hermes registers MCP tools", "Runtime behavior").

Key details **[D]** (MCP — "Tool selection", "Updating tool selection later", "Runtime `${ENV_VAR}` substitution", "Servers that need your own OAuth app (no DCR)", "GitHub", "n8n's official MCP server", "Built-in presets", "Tool-result sanitization and `_meta`", "Image results", "MCP utility tools", "Per-server filtering", "Disable a server entirely", "Whitelist server tools", "Blacklist server tools", "Glob patterns", "Precedence rule", "Filter utility tools too", "Full example", "What happens if everything is filtered out?", "Discovery time", "Runtime behavior"):

- Servers can be disabled entirely, whitelisted/blacklisted by tool glob patterns, and utility tools can be filtered too; there is a precedence rule and a defined behavior when everything is filtered (no tools exposed / error, per docs).
- Tool results are sanitized; `_meta` and image results have handling; utility tools are separate from server tools.
- Presets include bringing the Codex CLI in as an MCP server in one line; n8n and GitHub are documented examples.
- Runtime substitution supports `${ENV_VAR}`; memory-heavy stdio servers can be recycled; discovery happens at a defined time (startup/lazy) and runtime behavior differs for stdio vs HTTP.

Security-relevant: untrusted trust gating, per-server timeouts, tool spend/cost limits, and the fact that MCP tools are model-visible and can be denied/approved **[D]** (MCP — "Per-server filtering", "Runtime behavior"; security — "What Triggers Approval"). A gateway that proxies MCP should preserve server identity, tool identity, and filtering/per-tool policy; flattening everything into generic HTTP tools loses auditability **[I]**.

### 8.4 Browser

The browser toolset has four core tools: `browser_exec` (model-written Python against the browser over CDP, with pre-imported helpers), `browser_cdp` (raw CDP command), `browser_dialog` (native JS dialogs), and `browser_vault` (fill saved logins/cards/addresses/2FA without secrets entering the conversation) **[D]** (`/docs/user-guide/features/browser` — intro/table). `browser_cdp` and `browser_dialog` are only available while a CDP endpoint is configured **[D]** (same — "Companion tools").

The browser source is a separate choice: local packaged Chromium (headless, one browser per session, no API key) or cloud browsers via a subscription/tool gateway **[D]** (same — "Where the browser comes from"). This is a good example of a capability that should be an adapter with explicit credential/network/privacy boundaries: browser automation can access accounts and data, so it belongs behind the same authorization/approval policy as other powerful tools **[I]**.

---

## 9. Learning loop, self-improvement and bot mode

The docs use "learning" in several distinct senses, and the search results show that some natural doc URLs do not exist. This section separates the documented mechanism from the marketing framing.

### 9.1 Documented mechanisms

- **Skills from experience:** the agent can create/improve skills from a conversation, a document set, a book/paper corpus (as a knowledge-base skill), or a described procedure; `/learn` initiates this; skills are reviewed/loaded with progressive disclosure and can be gated by write approval and security scanning **[D]** (`/docs/user-guide/features/skills` — "Learning a skill from sources (`/learn`)", "Large sources become knowledge-base skills", "Progressive Disclosure", "Secure Setup on Load", "Controlling skill writes (`skills.write_approval`)", "Scan-time quarantine", "Non-interactive surfaces (cron, API, ACP)").
- **Memory review/background learning:** the memory system has an optional background review that can write durable notes, run on a cheaper model, cap input tokens, allow narrowly scoped extra tools, defer on idle GPUs, and be disabled; notification display is configurable **[D]** (`/docs/user-guide/features/memory` — "Background review notifications (`display.memory_notifications`)", "Running the review on a cheaper model (`auxiliary.background_review`)", "Same-model review reasoning", "Disabling automatic reviews (`enabled`)", "Capping review cost (`max_input_tokens`)", "Allowing a narrowly scoped extra review tool (`extra_tools`)", "Local models: reviews wait for an idle GPU (`defer`)").
- **Repeated-failure review:** cron has a "Repeated-failure review nudge" and failure-incident handling, i.e. learning from operational failures, not just user corrections **[D]** (`/docs/user-guide/features/cron` — "Repeated-failure review nudge", "Failure incidents: alert once, remind on a cooldown, acknowledge").
- **Self-improvement framing:** the repo description says the agent "creates skills from experience, improves them during use" **[S]** (`pyproject.toml`). That is the strongest primary statement of the learning-loop claim. It does not mean autonomous unsupervised code changes; skills and memory are artifacts with review/scan/approval controls.

### 9.2 Ambiguity: "learning loop" vs "self-improvement" vs "bot mode"

The guessed doc pages `/docs/user-guide/features/learning-loop`, `/docs/user-guide/features/self-improvement`, and `/docs/user-guide/features/bot-mode` return 404. That does **not** prove the features are absent; it proves those slugs are not the documentation paths. The capabilities above are documented under skills/memory/cron. The marketing "self-improving" language and the docs' concrete mechanisms should not be conflated: there is no evidence in the retrieved material of a fully autonomous self-modifying code loop with no safeguards. Any claim of "the agent rewrites its own codebase" would be an inference, and a risky one **[?]**.

**Bot mode:** the expected `/docs/user-guide/features/bot-mode` page is 404. Messaging is documented under `/docs/user-guide/messaging`, and profiles/agents cover running multiple agents/bots. So "bot mode" likely refers to running Hermes as a long-lived messaging bot/gateway, which is covered by the messaging/gateway docs; do not cite a nonexistent bot-mode page **[I]**.

**Practical reading:** treat Hermes as a system with (a) skill synthesis/curation, (b) memory consolidation/review, and (c) operational failure review, all with human/approval gates. That is a credible learning loop; an unconstrained self-improvement loop is not what the retrieved docs demonstrate **[I]**.

---

## 10. What a Node/TypeScript gateway should adopt, reimplement or ignore

### 10.1 The strategic call

`sentient-inference` is described as a small multi-provider inference router: OpenAI/Anthropic/Gemini request/response translation, provider/key failover, a Free/Paid catalog, admin APIs, and a minimal Command Center. Hermes is an agent runtime with a messaging gateway. The two overlap only in the "control plane around model calls" sense. Adding Hermes' agent loop to the router would be a large product change, not a refactor. The sensible approach is to borrow **interfaces and policies**, not the Python implementation, and to keep inference routing and agent execution as separate services with a narrow contract **[I]**.

### 10.2 Adopt (design ideas, low-to-medium implementation cost)

1. **One facade/entry point per execution mode.** A single `AIAgent`-style facade behind CLI/gateway/API/batch, with interface-specific adapters, reduces duplicated turn logic. For a router, the equivalent is one "request execution" abstraction with transport adapters, not per-provider code paths **[D]** (architecture — "System Overview"; agent-loop — "Two Entry Points").
2. **Explicit provider profiles and resolution precedence.** Named profiles with base URL/auth/model/options, resolution order, and an auxiliary path for cheap tasks. This is directly usable in a TS gateway **[D]** (provider-runtime — "Provider Runtime Resolution", "Resolution precedence", "Auxiliary model routing").
3. **Multiple API modes as a first-class concept.** Chat completions, responses/Codex, Anthropic messages, Bedrock converse, app-server/transport-specific. A gateway that normalizes to one schema must preserve streaming, tool calls, reasoning, and provider-specific params; document lossy conversions **[D]** (agent-loop — "API Modes"; provider-runtime — "Chat-completions reasoning shapes", "Native Anthropic path", "OpenAI Codex path").
4. **Tool registry with metadata, not a hardcoded list.** Tools need name/description/schema, toolset/group membership, capability/side-effect level, cost/spend limits, approval policy, and availability by platform/backend. This is the core of a safe agent gateway **[D]** (tools — "Available Tools", "Using Toolsets"; tools-reference — grouping/caveats; MCP — "Per-server filtering").
5. **Layered approval policy with a non-overridable floor.** Smart/manual/off, per-tool rules, deny rules, hardline blocklist, timeouts, and separate policies for cron/unattended/background children. The hardline floor is the most important part **[D]** (security — "Approval Modes", "Hardline Blocklist", "User-Defined Deny Rules", "Per-Tool Approval Policy", "Approval Timeout").
6. **Delivery ledger / at-least-once with idempotency.** Track outbound obligations, attempts, backoff, recovery messages, and pruning. This prevents lost or duplicated messages when a gateway restarts **[D]** (gateway internals — "Delivery Path", "Delivery ledger" details in the messaging page; messaging — "Delivery Reliability").
7. **Session key namespacing and ownership.** A structured key (namespace/platform/chat type/chat id) plus explicit authorization and revision checks. Do not use a bare chat id as a global session key **[D]** (gateway internals — "Session Key Format", "Authorization", "Revision-checked session metadata"; messaging — "Session Management").
8. **Checkpoint/snapshot concept for destructive operations.** A shadow store (not the user's real `.git`) that deduplicates objects and snapshots before file/terminal mutations, with a rollback command. Even if you skip git, the trigger/policy/restore UX is reusable **[D]** (`/docs/user-guide/features/checkpoints` — "What Triggers a Checkpoint", "How it works", `/rollback`).
9. **Cron job semantics:** schedule normalization (natural language/cron/ISO), timezone, catch-up window, grace/jitter, admission/dedup, delivery records, failure taxonomy, and restart safety. This is a state-machine problem, not a cron-expression problem **[D]** (`/docs/user-guide/features/cron` — "Catch-up window", "Jitter", "How it works", "Gateway scheduler behavior", "Failure incidents", "Fleet health check").
10. **Plugin manifest with capabilities, consent, provenance, and isolation.** Explicit capabilities, opt-in install, scanning, update checks, out-of-process isolation for untrusted code, and a clear distinction between static tools/prompts and dynamic commands/hooks **[D]** (plugins page — "Plugin capabilities and consent", "Install-time security scanning", "Running plugins out of process", "Available hooks"; build-plugin page — "Manifest v2 reference").
11. **Profile/home isolation.** Separate config, secrets, memory, sessions, and gateway processes; never share one home silently; token locks; explicit sharing via external memory if needed **[D]** (profiles — "How it works", "Running gateways", "Safety: token locks"; session-storage — "Hermes home and agent isolation").
12. **Operational hardening:** watchdog/health, restart notifications, circuit breaker, supervisor integration, meaningful exit codes, structured logs, and a control socket with a documented public client contract **[D]** (gateway internals — "Process Management", "`hermes gateway ensure`", "Local control socket (public client contract)", "Private native HTTP authentication"; messaging — watchdogs).

### 10.3 Reimplement (do the work yourself; do not import a Python runtime)

1. **The agent loop** (prompt assembly → model → tool execution → repetition → budget/fallback/compression). This is the heart of Hermes; a TS gateway can implement a simplified version, but it must own message alternation, interrupts, tool result shaping, and iteration limits **[D]** (agent-loop — "Core Responsibilities", "Turn Lifecycle", "Message Alternation Rules", "Tool Execution", "Iteration Budget", "Budget and Fallback Behavior").
2. **Prompt/context assembly** with ordered, attributable blocks: identity/soul, project instructions, memory, skills, tool schemas, history, compression summary, environment. Implement size limits and injection protection **[D]** (context-files — "How Context Files Are Loaded", "Security: Prompt Injection Protection", "Size Limits"; memory — "How Memory Appears in the System Prompt"; skills — "Progressive Disclosure").
3. **Compression/caching** if long contexts matter: dual thresholds (gateway hygiene vs agent compressor), pruning old tool results, structured summary, in-place compaction with a stable session id, and prompt-cache awareness. Do not copy the exact thresholds blindly; make them configurable and measure **[D]** (compression — "Dual Compression System", "Compression Algorithm", "In-place compaction", "Prompt Caching (Anthropic)").
4. **Session storage engine** with migrations, search, usage stats, export/prune/backup, and write-contention handling. You can use a TS/PostgreSQL store instead of SQLite, but you need the same contracts: stable message ids, session lineage, archived/compacted rows, and a single canonical writer per session **[D]** (session-storage — "SQLite Schema", "Session Lineage", "Export and Cleanup", "Write Contention Handling", "Schema Version and Migrations").
5. **Execution/sandbox adapters** with explicit persistence, network, credentials, filesystem visibility, process limits, and teardown/sync. Start with local + container; add remote/serverless only when a product requirement demands it **[D]** (tools — "Terminal Backends", "Container Security"; configuration — "Remote-to-Host State Sync on Teardown").
6. **Gateway ingress/authorization/delivery** for your channels: allowlists/pairing, per-channel overrides, silence handling, retry/backoff, circuit breaker, and restart recovery. This is the part that makes a chat product reliable **[D]** (messaging — "Security", "Delivery Reliability", "Per-Channel Model & System Prompt Overrides", "Per-Platform and Per-Room Intentional Silence"; gateway internals — "Authorization", "Delivery Path", "Process Management").
7. **Scheduler/delegation** only if the product needs them. If so, build a job/child runtime with idempotency, isolation, and explicit completion delivery. Do not start with arbitrary agent-managed scheduling **[D]** (cron — "Agent-managed scheduling"; delegation — "Background process lifetime", "Completion delivery", "Stall Detection").

### 10.4 Ignore (or defer) for this project

- **Python runtime and PM-managed dependency stack.** Hermes is Python-first with exact pins and a 3.11–3.14 range; a TS gateway should not depend on that unless it runs a Hermes sidecar **[S]** (`pyproject.toml`).
- **The full 70+ tool / desktop GUI / ACP / TUI / Kanban surface.** Those are product features for a desktop/agent user. A router needs a small, explicit tool set (or none) with its own policy. The tools reference's counts are install-specific **[D]** (tools-reference — intro/grouping).
- **Nix, AppImage/Termux packaging, and Hermes Desktop specifics** unless the product targets those platforms **[D]** (installation — "Desktop packages", "Android / Termux", "Manual / Developer Installation").
- **Hermes cloud/marketplace hosting and plan-specific storage** as a technical dependency; treat hosted mode as an optional deployment, not a requirement **[?]** (marketing/pricing).
- **Proprietary model routing/AI Gateway lock-in.** Hermes has provider plugins and an AI Gateway/OpenRouter story; your router should keep provider abstraction and keys in your own config/secret store, not adopt a specific routing backend **[D]** (provider-runtime — "AI Gateway", "OpenRouter, AI Gateway, and custom OpenAI-compatible base URLs").
- **The exact SQLite schema v35 and its migration history.** It is a versioned internal contract; adopting it wholesale creates migration/portability debt. Adopt the concepts, not the schema **[D]** (session-storage — "Schema Version and Migrations", "Making storage changes").
- **Full plugin ecosystem/catalog/packs** unless you are building an extension marketplace. A minimal manifest + capabilities + install scanning is enough to start **[D]** (plugins page — "Plugin packs", "Discovering plugins — the Hermes plugin catalog").

### 10.5 A minimum viable "agent control plane" for a TS gateway

If the goal is to add agentic behavior without becoming Hermes, the smallest coherent scope is:

1. Provider/account registry with keys/secrets, model catalogs, and per-request overrides.
2. One execution abstraction supporting streaming and tool use, with explicit failure/fallback semantics and retry receipts.
3. A tool registry with schemas, capabilities (read/write/execute/network/browser), cost/spend limits, and per-tool approval policies; a hardline deny list.
4. A session/thread store with stable ids, ownership/authorization, history, and optional summarization; a single writer per session.
5. An egress/delivery layer with idempotency keys, retries, backoff, and a recovery/notification path.
6. An audit log of tool calls, approvals, denials, and deliveries; enough to reconstruct what happened.
7. A scheduler only when needed, with admission/dedup and failure handling.
8. Sandbox/execution adapters with explicit persistence and teardown; start local/container.
9. Optional skills/knowledge documents with progressive loading and write approval; skip autonomous self-modification initially.

That scope captures the operational value of Hermes (policy, sessions, delivery, execution, observability) without inheriting its Python footprint or 70+ tool surface **[I]**.

**Risk to flag:** a gateway that adds tools/agent loops changes its trust model. Anything that can execute code, write files, spend money, or send messages must be authorized, logged, and reversible/bounded. The most common failure mode is reusing an inference-router admin API as an agent tool surface without re-authorizing the caller **[I]**.

---

## 11. Contradictions, ambiguities and limits

### 11.1 Documentation/URL issues

1. **`hermes-agent.nousresearch.com` vs `hermesagent.com`.** The user-supplied host does not serve a separate docs site; it serves the same marketing site. The documented docs host is `hermesagent.com/docs`. Any link using the `nousresearch.com` docs path should be treated as unverified/likely wrong **[?]**.
2. **404 slugs.** `/docs/user-guide/features/learning-loop`, `/self-improvement`, `/bot-mode`, `/terminal-backends`, `/features/messaging`, `/features`, and `/docs/reference/cli-commands` returned 404. Real equivalents: `/docs/user-guide/features/skills|memory|cron|tools|mcp|browser|delegation|checkpoints|context-files`, `/docs/user-guide/messaging`, and developer-guide pages for the rest. Navigation/SEO is incomplete; the features are still documented elsewhere **[D]**.
3. **Version drift.** `pyproject.toml` says `1.0.6` on `main` at research time; docs are tagged "current" and may include unreleased changes. Deprecations are date-stamped (legacy native API, Sep 2026 module decomposition, `hermes_state` replacement), so pin a release before reproducing behavior **[S]/[D]**.
4. **Counts are not stable.** The docs refuse a total tool count because it depends on platform/config/plugins; "70+ tools" is an upper-bound/observational figure, not a registry constant. Platform/channel/plugin counts similarly vary **[D]** (tools-reference — intro; tools — "Available Tools").

### 11.2 Behavioral ambiguities

1. **Memory freezing vs. memory writing.** Memory is described as a frozen snapshot at session start (so edits in one session do not retroactively change another's prompt), while background review can write/refresh memory for future sessions. "No auto-compact" applies to memory file compaction, not to context compression; the two systems are easily confused **[D]** (memory — "Memory Needs Session Boundaries", "Capacity Management"; compression — "Dual Compression System").
2. **Checkpoints are opt-in.** The checkpoints page says checkpoints are opt-in as of v2 and the default is off; security/other pages may mention snapshots without re-stating the default. Do not assume a fresh install has rollback enabled **[D]** (`/docs/user-guide/features/checkpoints` — intro).
3. **Cron/unattended approval defaults.** The docs describe `cron_mode`/`single_query_mode`/`unattended_mode` defaulting to `deny`, but the exact key names/defaults should be confirmed on the pinned version; "deny" may mean deny-approval (block) vs deny-prompt (require a human). Treat this as a policy question, not a detail **[?]**.
4. **Gateway as canonical writer.** Session-storage says the gateway is the canonical session writer over an internal path, with exception-path ownership for CLI/API/gateway input. That nuance means "the gateway writes everything" is too strong; multiple entry points coordinate, and the docs distinguish exception paths **[D]** (session-storage — "Gateway exception-path input ownership"; gateway internals — "Message Flow").
5. **Fallback vs failover.** Agent fallback is a configured model fallback with support limitations; an inference-router failover can swap keys/endpoints at a different layer. They are not the same guarantee: after a tool has executed, failover must not replay the tool call **[D]** (agent-loop — "Fallback Model", "Retry Receipts"; provider-runtime — "What does NOT support fallback").
6. **Plugin allow-list is not a complete security boundary.** The docs say the allow-list does not gate everything; approvals/capabilities/isolation are separate. A single "plugin allowed" flag is insufficient **[D]** (plugins page — "What the allow-list does NOT gate", "Plugin capabilities and consent").
7. **Session reset/legacy fields.** The core session reset ignores a legacy `session_reset` field; migration/legacy handling is version-specific. Do not build a controller that depends on a removed field **[I]**.
8. **Learning loop scope.** Marketing says "self-improving"; the concrete docs show skill creation/improvement, memory review, and failure review with controls. There is no retrieved evidence of an autonomous, unguarded code-modification loop. "Self-improvement" should be read as artifact curation with gates **[D]/[?]**.
9. **Bot mode.** No bot-mode doc page exists; messaging/agents/gateway docs cover bot operation. Treat "bot mode" as product/channel terminology, not a separate documented feature **[I]**.
10. **Pricing/hosting.** Marketing figures may change and were not verified against billing; do not encode them in technical docs without a date/source **[?]**.

### 11.3 What this research did not verify

- Live pricing, plan limits, and hosted-service behavior.
- Current upstream `main` beyond the version/pyproject read and the docs snapshot; the repo is moving.
- Exact runtime defaults for every config key (iteration limits, timeouts, catch-up windows, approval defaults, compression thresholds) — these are version/config dependent and should be read from the pinned install.
- Full source review of the entire repo (targeted reads only); a deep security audit of Hermes itself was not performed.
- Windows/Desktop/Termux runtime specifics beyond the docs' summaries.

---

## 12. Claim-by-claim verification notes

| Claim | Evidence | Confidence / note |
|---|---|---|
| Version 1.0.6, Python >=3.11,<3.15, MIT, exact pins | `pyproject.toml` raw source | High for the file read; may drift on `main` |
| Single `AIAgent` facade across CLI/gateway/ACP/batch/API | Docs architecture/agent-loop | High on docs; exact facade shape is source-level |
| 5 API modes (chat completions, Codex responses, Anthropic messages, Bedrock converse, Codex app-server) | Docs agent-loop/provider-runtime | High for documented modes; provider coverage may expand |
| Tools are registry/toolsets based; count varies | Docs tools/tools-reference | High; no fixed total |
| 7 terminal backends + plugin backends | Docs tools/configuration | High for listed backends; plugin list varies |
| Docker hardening: read-only rootfs, dropped caps, no priv escalation, PID 256 | Docs security/tools | High for documented example; verify current flags |
| Approvals smart/manual/off; hardline floor; per-tool/deny rules; cron/single-query/unattended default deny | Docs security | High for modes/floor; defaults marked [?] |
| Memory 2,200/1,375 chars, frozen snapshot, no auto-compact | Docs memory | High; exact caps version-dependent |
| Skills progressive disclosure, `/learn`, scan/revocation/trust, write approval | Docs skills | High; "revocation list" specifics source-level |
| Context precedence chain; SOUL.md; progressive discovery; injection protection | Docs context-files | High; exact ordering version-dependent |
| Checkpoints opt-in in v2; shadow git store; triggers; one/dir/turn | Docs checkpoints | High; storage path/version may change |
| Cron job store/output paths, wakeAgent/context_from/continuity, catch-up/grace/jitter, failure handling | Docs cron | High for behavior; exact paths/keys version-dependent |
| Session SQLite schema v35, WAL, tables, FTS5/trigram, writer model, write budgets | Docs session-storage | High for schema concept; v35 is point-in-time |
| Plugins: legacy deprecated, portable v1, types, scanning/isolation, mid-run activation nuance | Docs plugins/build-plugin | High for deprecation; mid-run timing is the least certain |
| Gateway: 20+ adapters, session key format, two-level guard, 5-layer auth, DM pairing, delivery ledger, watchdog/exit codes | Docs gateway-internals/messaging | High for design; exact layer count/names docs-specific |
| Delegation: child AIAgent, isolated context, inherited tools, background, structured output, limits/steering | Docs delegation | High |
| MCP: stdio/HTTP, OAuth/mTLS, filters, spend/timeouts, sanitization | Docs MCP | High; per-server timeout/cost specifics version-dependent |
| Compression: dual thresholds, 4-phase algorithm, in-place compaction, Bedrock cache precedence, Anthropic caching | Docs compression | High; thresholds configurable |
| Learning: skills/memory review/failure review with gates; no evidence of unguarded self-modification | Docs skills/memory/cron + repo description | Medium-high; marketing vs mechanism distinction |

---

## 13. Citations

Legend: **[D]** official docs; **[S]** source/repo; **[I]** inference/synthesis. Anchors are section names from the retrieved pages. URLs without an anchor are page-level.

### 13.1 Getting started, configuration, environment

- [D] Installation — `https://hermesagent.com/docs/getting-started/installation` — "Quick Install", "Desktop packages", "Linux / macOS / WSL2", "Android / Termux", "What the source installer does", "Install layout", "Manual / Developer Installation", "Non-Sudo / System Service User Installs", "Troubleshooting".
- [D] Configuration — `https://hermesagent.com/docs/user-guide/configuration` — "Directory Structure", "Managing Configuration", "Configuration Precedence", "Runtime Limits", "Database Settings", "Update Behavior", "Terminal Backend Configuration", "Backend Overview", "Docker Volume Mounts", "Docker Credential Forwarding", "Running the Container as Your Host User", "Snap-packaged Docker (AppArmor)", "Remote-to-Host State Sync on Teardown", "Persistent Shell", "Skill Settings", "Memory Configuration", "Context File Truncation", "File Read Safety".
- [D] Environment variables — `https://hermesagent.com/docs/reference/environment-variables` — intro, "LLM Providers", "Provider Auth (OAuth)", "Tool APIs", "Terminal Backend", "SSH Backend", "Container Resources", "Persistent Shell", "Egress proxy (sandbox-injected)", "Messaging", "Agent Behavior", "HERMES_WRITE_SAFE_ROOT", "Internal bridge variables", "Session Settings", "Context Compression (config.yaml only)", "Auxiliary Task Overrides", "Fallback Providers (config.yaml only)", "Provider Routing (config.yaml only)".
- [D] Tools reference — `https://hermesagent.com/docs/reference/tools-reference` — intro/grouping list and caveats.
- [D] Toolsets reference — `https://hermesagent.com/docs/reference/toolsets-reference` (retrieved; truncated).

### 13.2 Architecture, agent loop, providers, compression, storage

- [D] Architecture — `https://hermesagent.com/docs/developer-guide/architecture` — "System Overview", "Directory Structure", "Data Flow", "CLI Session", "Gateway Message", "Cron Job", "Major Subsystems", "Agent Loop", "Prompt System", "Provider Resolution", "Tool System", "Session Persistence", "Messaging Gateway", "Plugin System", "Cron", "ACP Integration", "Trajectories", "Design Principles", "File Dependency Chain".
- [D] Agent Loop Internals — `https://hermesagent.com/docs/developer-guide/agent-loop` — "Core Responsibilities", "Two Entry Points", "API Modes", "Turn Lifecycle", "Message Format", "Message Alternation Rules", "Interruptible API Calls", "Tool Execution", "Sequential vs Concurrent", "Execution Flow", "Agent-Level Tools", "Callback Surfaces", "Iteration Budget", "Fallback Model", "Retry Receipts", "Compression and Persistence", "When Compression Triggers", "What Happens During Compression", "Session Persistence", "Key Source Files".
- [D] Provider Runtime — `https://hermesagent.com/docs/developer-guide/provider-runtime` — "Provider Runtime Resolution", "Chat-completions reasoning shapes", "Resolution precedence", "Providers", "Output of runtime resolution", "AI Gateway", "OpenRouter, AI Gateway, and custom OpenAI-compatible base URLs", "Native Anthropic path", "OpenAI Codex path", "Auxiliary model routing", "Fallback models", "How it works internally", "What does NOT support fallback", "Test coverage".
- [D] Context Compression and Caching — `https://hermesagent.com/docs/developer-guide/context-compression-and-caching` — "Bedrock context window cache", "Pluggable Context Engine", "Dual Compression System", "Gateway Session Hygiene (85% threshold)", "Agent ContextCompressor (50% threshold, configurable)", "Configuration", "In-place compaction (single stable session id)", "Auxiliary feasibility and tail retention", "Per-model threshold overrides", "Compression Algorithm", "Phase 1–4", "Prompt Caching (Anthropic)".
- [D] Session Storage — `https://hermesagent.com/docs/developer-guide/session-storage` — "Hermes home and agent isolation", "Test isolation guard", "Desktop agent isolation and compaction generations", "Codex app-server input ownership", "Gateway exception-path input ownership", "Architecture Overview", "SQLite Schema", "Sessions Table", "Messages Table", "Other tables", "FTS5 Full-Text Search", "Schema Version and Migrations", "Write Contention Handling", "Common Operations", "Export and Cleanup", "Database Location".
- [D] Checkpoints and `/rollback` — `https://hermesagent.com/docs/user-guide/features/checkpoints` — intro, "What Triggers a Checkpoint", enable/config, `/rollback`, shadow store, one-per-directory-per-turn.

### 13.3 Features

- [D] Tools & Toolsets — `https://hermesagent.com/docs/user-guide/features/tools` — "Available Tools", "Using Toolsets", "Tool result annotations", "Terminal Backends", "Docker Backend", "SSH Backend", "Singularity/Apptainer", "Sprites", "Modal (Serverless Cloud)", "Vercel Sandbox", "Container Resources", "Container Security", "Background Process Management", "Repeated waits on a quiet process", "Sudo Support".
- [D] Skills System — `https://hermesagent.com/docs/user-guide/features/skills` — "Starting with a blank slate", "Using Skills", "Learning a skill from sources (`/learn`)", "Large sources become knowledge-base skills", "Progressive Disclosure", "SKILL.md Format", "Conditional Activation (Fallback Skills)", "Secure Setup on Load", "Skill Directory Structure", "Advisory SkillEvaluator scan", "External Skill Directories", "Redirecting Skill Creation", "Project-Local Skills", "Trusting a project", "Precedence", "Scan-time quarantine", "Non-interactive surfaces".
- [D] Persistent Memory — `https://hermesagent.com/docs/user-guide/features/memory` — "How It Works", "How Memory Appears in the System Prompt", "Memory Needs Session Boundaries", "Memory Tool Actions", "Substring Matching", "Two Targets Explained", "What to Save vs Skip", "Capacity Management", "What Happens When Memory is Full", "Duplicate Prevention", "Security Scanning", "Session Search", "Learning Journey (`/journey`)", "Configuration", "Controlling memory writes (`write_approval`)", "Background review notifications", "Running the review on a cheaper model", "Disabling automatic reviews", "Capping review cost", "External Memory Providers".
- [D] Context Files — `https://hermesagent.com/docs/user-guide/features/context-files` — "Supported Context Files", "AGENTS.md", "Directory Chain", "Progressive Subdirectory Discovery", "SOUL.md", ".cursorrules", "How Context Files Are Loaded", "At startup", "During the session", "Security: Prompt Injection Protection", "Size Limits", "Per-Subdirectory Context".
- [D] Scheduled Tasks (Cron) — `https://hermesagent.com/docs/user-guide/features/cron` — "What cron can do now", "Jobs Hermes schedules for you", "Admission recovery", "Remember a cursor between runs", "Creating scheduled tasks", "Pre-dispatch configuration validation", "Skill-backed cron jobs", "Running a job inside a project directory", "Per-job timezone", "Catch-up window", "Jitter", "Editing jobs", "Lifecycle actions", "Agent-managed scheduling", "How it works", "Gateway scheduler behavior", "Restart-safe workers under systemd", "Execution history", "Repeated-failure review nudge", "Automatic re-runs when the model was unreachable", "Holding a job through a closed provider usage window", "Failure incidents", "Fleet health check".
- [D] Subagent Delegation — `https://hermesagent.com/docs/user-guide/features/delegation` — "Completion delivery", "Background process lifetime", "Approvals from background children", "Single Task", "Parallel Batch", "Structured Output", "How Subagent Context Works", "Check receipts", "Batch Mode Details", "Independent completions", "Durable background completions", "Model Override", "Cost strategy", "Delegation strategies", "The `/review` Command", "Inherited Tool Access", "Max Iterations", "Child Timeout", "Failure Visibility", "Stall Detection", "Monitoring Running Subagents (`/agents`)", "Steering a Running Subagent", "Automatic resume".
- [D] MCP — `https://hermesagent.com/docs/user-guide/features/mcp` — "What MCP gives you", "Quick start", "Adding a server from the command line", "Managing servers from chat", "Tool selection", "Runtime `${ENV_VAR}` substitution", "Two kinds of MCP servers", "Stdio servers", "HTTP servers", "OAuth-authenticated HTTP servers", "mTLS / client certificates", "Per-user identity header", "Built-in presets", "How Hermes registers MCP tools", "Tool-result sanitization and `_meta`", "Image results", "MCP utility tools", "Per-server filtering", "Full example", "What happens if everything is filtered out?", "Runtime behavior", "Discovery time".
- [D] Browser Automation — `https://hermesagent.com/docs/user-guide/features/browser` — intro/table, "Companion tools", "Where the browser comes from".
- [D] Build a Hermes Plugin — `https://hermesagent.com/docs/developer-guide/plugins` — "Portable Agent Plugins v1 packages", "Native plugin compatibility contract", "Deprecation policy", "Sep 2026 module decomposition", "`hermes_state` deprecated", "Manifest v2 reference", "Step 1–6", "Validate with Plugin Doctor", "What else can plugins do?", "Store durable state", "Settings form in the Desktop".
- [D] Plugins (user guide) — `https://hermesagent.com/docs/user-guide/features/plugins` — "Quick overview", "Project-local plugins", "What plugins can do", "Plugin discovery", "Plugin sub-categories", "Plugins are opt-in", "What the allow-list does NOT gate", "Approval transports", "Migration for existing users", "Available hooks", "Plugin types", "Pluggable interfaces", "NixOS declarative plugins", "Managing plugins", "Update checks and provenance", "Plugin capabilities and consent", "Platform actions", "Plugin packs", "Install-time security scanning", "Running plugins out of process", "Enabled vs. disabled vs. neither", "Posting a live message", "Injecting Messages", "Plugin code inside the gateway", "Calling MCP servers from plugins".

### 13.4 Gateway, messaging, profiles, security

- [D] Gateway Internals — `https://hermesagent.com/docs/developer-guide/gateway-internals` — "Canonical group metadata and agent discovery", "Private control request workers", "Private native HTTP authentication", "Frozen local launch credentials", "`hermes gateway ensure`", "`hermes gateway attach`", "Local control socket (public client contract)", "Architecture Overview", "Message Flow", "Session Key Format", "Two-Level Message Guard", "Authorization", "DM Pairing Flow", "Slash Command Dispatch", "Running-Agent Guard", "Config Sources", "Platform Adapters", "Token Locks", "Delivery Path", "Hooks", "Gateway Hook Events", "Memory Provider Integration", "Background Maintenance", "Process Management", "`/login`".
- [D] Messaging Gateway — `https://hermesagent.com/docs/user-guide/messaging` — "Platform Comparison", "Architecture", "Intentional Silence Tokens", "Quick Setup", "Gateway Commands", "Chat Commands", "Session Management", "Session Persistence", "Finding Past Sessions (`/resume`)", "Persistent `/model` Overrides", "Delivery Reliability", "Session continuity", "Per-Channel Model & System Prompt Overrides", "Per-Platform and Per-Room Intentional Silence", "Security", "DM Pairing", "Other bots in a chat", "Admins vs Regular Users", "Redirecting the Agent", "Queue vs interrupt vs steer", "Clarify Questions", "Tool Progress Notifications", "Background Sessions", "Background Process Notifications".
- [D] Profiles — `https://hermesagent.com/docs/user-guide/profiles` — "What are agents?", "Quick start", "Creating an agent", "Clone config only (`--clone`)", "Clone everything (`--clone-all`)", "Messaging channels are never cloned", "Using agents", "Command aliases", "The -p flag", "Sticky default", "Agents vs workspaces vs sandboxing", "Running gateways", "Different bot tokens", "Safety: token locks", "Persistent services", "How it works", "Sharing an agent".
- [D] Security — `https://hermesagent.com/docs/user-guide/features/security` — "Overview", "Dangerous Command Approval", "Approval Modes", "Preapproved-only chats", "YOLO Mode", "Supervised-gateway lifecycle restriction", "Hardline Blocklist", "User-Defined Deny Rules", "Per-Tool Approval Policy", "Approval Timeout", "What Triggers Approval", "Remote repository writes with nobody present", "`execute_code` Scripts", "Approval Flow (CLI/Gateway)", "Permanent Allowlist", "Mining Approval History", "File Write Safety", "Protected paths", "HERMES_WRITE_SAFE_ROOT", "Cron and other Hermes state", "User Authorization", "Authorization Check Order", "Platform Allowlists", "DM Pairing System", "Container Isolation", "Docker Security Flags", "Resource Limits", "Filesystem Persistence".

### 13.5 Source repository

- [S] `https://github.com/NousResearch/hermes-agent` — repository metadata, README, `pyproject.toml` (version `1.0.6`, Python range, MIT, exact pins, description), and targeted raw file reads.
- [S] `https://raw.githubusercontent.com/NousResearch/hermes-agent/main/pyproject.toml` — version/runtime/dependencies/pins.
- [S] GitHub API — `https://api.github.com/repos/NousResearch/hermes-agent` — repository metadata (stars/forks/updated, as retrieved).

### 13.6 Inference

- [I] All synthesis in §10 (adoption recommendations), §11.2 items 3/7/9/10, §11.3, and the "minimum viable control plane" are the author's judgments, not documentation claims.

---

## 14. Bottom line for `sentient-inference`

Hermes is best used as a **behavioural and policy reference** for a serious agent gateway: a single execution facade, provider profiles with explicit fallback, a metadata-rich tool registry, layered approvals with an immutable floor, structured session keys and authorization, a delivery ledger, checkpoint-before-destructive-action, a scheduler with admission/catch-up/failure semantics, isolated profiles, and a plugin manifest with capabilities/consent/provenance.

It is not a template to copy wholesale. The Python runtime, the 70+ tool/desktop/ACP surface, the exact SQLite v35 schema, and the full plugin ecosystem are product-specific. A Node/TypeScript inference router should implement a narrow control plane — providers, tools/policy, sessions, delivery, execution/sandbox, observability — and defer the rest. The highest-value adoptions are the **approval floor**, **session ownership/authorization**, **delivery idempotency**, **checkpoint/trigger policy**, and **profile/home isolation**; the highest-value reimplementation is the **agent loop and context assembly** if agentic behavior is actually required. Everything else can be an adapter or a later phase **[I]**.