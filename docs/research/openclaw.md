# OpenClaw: a primary-source research file

**Version studied:** `2026.12.20` (the current release named by the docs release page and by the repository's `package.json`).
**Researched:** 25 December 2026.
**Scope:** what OpenClaw is; its architecture and Gateway control plane; agent runtimes/harnesses; models and providers; channels and access control; multi-agent routing, sessions and workspaces; tools, skills and plugins; automation; subagents, goals and swarms; media, voice, nodes and mobile pairing; the web Control UI; sandboxing, security, trust and multi-user operation; local-first versus hosted deployment; and what a Node/TypeScript gateway project such as `sentient-inference` should adopt, reimplement or ignore.

**Repository context:** this file is written for the `sentient-inference` workspace. Its `gateway/` is a small multi-provider inference router (OpenAI/Anthropic/Gemini request and response translation, provider/key failover, a Free/Paid catalog, admin APIs and a minimal Command Center), deliberately separate from the companion chat/agent features. OpenClaw is an agent gateway, not an inference router: the comparison below is therefore about reusable control-plane ideas, not about replacing the router with OpenClaw.

---

## 0. Method, evidence and limits

### Sources used

Only primary sources were used:

1. **Official documentation** at `https://docs.openclaw.ai` — pages for architecture, multi-agent, channels, tools, automation, providers, the web Control UI, subagents, goals, swarms, sessions, sandboxing, multi-user, groups, pairing, ACP agents, the agent loop, skills, config tools, agent runtimes, CLI backends, nodes, agent bindings, releases, credits, plugin development, cloud workers, multiplayer, and the agent runtime page.
2. **The source repository** `https://github.com/openclaw/openclaw` — especially `package.json` (version, license, engines, package manager, runtime/database engines), the repository tree, and `contributing/agent-runtime-architecture.md` (the project's own explanation of the built-in runtime layout).
3. **The release/changelog trail** at `/releases` and the repository `CHANGELOG.md` referenced from it.

Secondary commentary, forum posts, marketing summaries and undated blog articles were not used as evidence.

### Evidence labels

- **[D]** — stated by official documentation, with a page URL and the section heading (or fragment) relied on.
- **[S]** — stated by repository source or the project's source documentation, with the path or file named.
- **[I]** — an inference or synthesis by the researcher, not a direct quote. It is used for architectural interpretation and adoption advice, never for a factual claim about OpenClaw's behaviour.

Where documentation and source disagree, or where the docs are ambiguous, this is flagged in [§15 Contradictions, ambiguities and research gaps](#15-contradictions-ambiguities-and-research-gaps). Docs are written for a release; the `main` branch can contain unreleased changes. The version is pinned above so claims can be re-checked.

### Citation convention

Citations use the full page URL followed by the section heading, e.g. `[D] https://docs.openclaw.ai/concepts/architecture — "Architecture"`. The quoted heading is the section anchor; where the documentation exposes a stable fragment, it is included explicitly (`.../concepts/agent#runtime-boundaries`). For source claims, the path is given (`[S] package.json`; `[S] contributing/agent-runtime-architecture.md`). Large code blocks are deliberately avoided; only short configuration or identifier examples appear.

### What this file is not

It is not a configuration manual, a security audit, or a performance evaluation. It does not benchmark models, vendors or harnesses. It does not assert that any third-party plugin, channel or provider is maintained or compatible beyond what the cited pages say. Nothing here should be read as legal, compliance or investment advice.

---

## 1. What OpenClaw is

### 1.1 Identity and positioning

OpenClaw is an open-source, self-hosted **personal AI assistant gateway**: a single long-running service that receives messages from many chat channels, runs one or more AI agents with tools, and replies in the same channel. The documentation describes it as a "single Gateway" that unifies channels, agents, tools, automation and device nodes ([D] https://docs.openclaw.ai/concepts/architecture — "Overview"; https://docs.openclaw.ai/concepts/features — "Highlights").

It is not a model provider. It does not train models; it selects and calls model providers, and it owns the surrounding agent loop, tool policy, sessions, permissions and delivery ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "The model/provider/runtime split"; [S] `contributing/agent-runtime-architecture.md`). It is also not merely a chat frontend: it is a control plane with an API, authentication and device pairing, a scheduler, a plugin/skill system and a sandbox layer ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope: one trust boundary per gateway"; https://docs.openclaw.ai/gateway/cloud-workers — "Cloud workers").

The name is a portmanteau of **CLAW** and **TARDIS** ([D] https://docs.openclaw.ai/ — opening/overview material). The project is created by **Peter Steinberger** and governed by the **OpenClaw Foundation**, a 501(c)(3) organisation ([D] https://docs.openclaw.ai/ — project/about material; [S] `package.json` for the maintainer/foundation fields). It is MIT-licensed, with no paid tier; the open-source distribution is the product ([S] `package.json`: `"license": "MIT"`, `"publisher": "OpenClaw Foundation"`; [D] https://docs.openclaw.ai/reference/credits — "License and credits").

### 1.2 Design stance

The documentation consistently emphasises **local-first, self-hosted control**:

- The Gateway normally listens on loopback (`127.0.0.1:18789`) and is intended to run on the user's machine or a host the user controls ([D] https://docs.openclaw.ai/gateway/security/network-exposure — "Default bind"; [D] https://docs.openclaw.ai/gateway/security — "Gateway binds").
- Conversations, sessions and workspaces live in the user's OpenClaw state directory (`~/.openclaw` by default), not in a vendor cloud ([D] https://docs.openclaw.ai/concepts/agent — "Sessions"; [D] https://docs.openclaw.ai/gateway/security/secrets-and-storage — "Storage").
- Channels are adapters to services the user already uses; the Gateway is the integration point ([D] https://docs.openclaw.ai/channels — "Overview").
- Automation is opt-in and configured, not an autonomous agent that invents follow-ups from a conversation ([D] https://docs.openclaw.ai/automation — "Automation model").

That stance is compatible with hosted deployments (the docs describe always-on servers, Cloudflare Tunnel/Access, and disposable cloud workers), but the default mental model is a user-controlled Gateway, not a multi-tenant SaaS. [I] The practical consequence is that operators, not OpenClaw, own identity, storage, egress and retention unless they explicitly choose a hosted or managed component.

### 1.3 What it is not

- **Not a model provider or model host.** Providers such as Anthropic, OpenAI and GitHub Copilot remain separate; OpenClaw forwards requests and owns agent policy ([D] https://docs.openclaw.ai/concepts/agent-runtimes).
- **Not a single-agent chatbot.** It supports multiple agents, bindings, isolated sessions and cross-agent tool use, subject to explicit permissions ([D] https://docs.openclaw.ai/concepts/multi-agent — "Multi-agent"; https://docs.openclaw.ai/concepts/multi-user — "Multi-user").
- **Not a complete isolation boundary.** A Gateway is one trust boundary; a non-sandboxed agent can see and message other agents' sessions, and the docs say plainly that one Gateway cannot isolate people who do not trust each other ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope: one trust boundary per gateway").
- **Not a replace-all answer for every integration.** Channels, tools and capabilities are extensible, but each integration has its own auth, rate limits and semantics; the Gateway does not make them disappear ([D] https://docs.openclaw.ai/channels/channel-routing — "Key terms"; [D] https://docs.openclaw.ai/tools — "Tool categories").

### 1.4 Release, platform and runtime facts

| Fact | Value / note | Evidence |
|---|---|---|
| Current version | `2026.12.20` | [S] `package.json`; [D] https://docs.openclaw.ai/releases |
| License | MIT | [S] `package.json`; [D] https://docs.openclaw.ai/reference/credits |
| Governance | OpenClaw Foundation, 501(c)(3); creator Peter Steinberger | [S] `package.json`; [D] https://docs.openclaw.ai/reference/credits |
| Node engine | `>=24.16.0 <25 || >=26.1.0` | [S] `package.json` |
| Package manager | pnpm `12.15.0` | [S] `package.json` |
| Module system | ESM | [S] `package.json` |
| Database engines | SQLite and Postgres | [S] `package.json` |
| Default Gateway address | `127.0.0.1:18789` (loopback) | [D] https://docs.openclaw.ai/gateway/security/network-exposure — "Default bind" |
| Sandbox default | Off | [D] https://docs.openclaw.ai/gateway/sandboxing — "Defaults" |

The version numbering is date-based (`YYYY.MM.DD`), and the release page records betas that were later shipped as stable releases (for example, `v2026.7.2` betas shipped as `v2026.8.1`) ([D] https://docs.openclaw.ai/releases — "Versioning and releases"; [S] `CHANGELOG.md` via the repository). This matters when comparing a doc snippet to a binary: a feature marked "beta" may have a different version string elsewhere. [I]

---

## 2. Architecture

### 2.1 The component map

OpenClaw is best understood as a **control plane plus pluggable edges**, not as a single monolith with one chat UI. The project's own architecture document distinguishes the built-in agent runtime (`src/agents/`), model/provider transport (`src/llm/`), and the plugin-facing barrels (`openclaw/plugin-sdk/*`) ([S] `contributing/agent-runtime-architecture.md` — "Runtime Layout").

At a high level:

```text
 chat channels ──► channel adapters ──► routing/access ──► agent session
 (Telegram,            (plugin or        (bindings,        (workspace,
  Discord, Slack,      core/plugin)      allowlists,       tools, skills,
  WhatsApp, …)                          pairing)          model/runtime)
                                                              │
                                                               ▼
                                                       model provider
                                                           (API)
                                                               │
 tool calls ──► tool policy/approvals ──► exec/file/browser/etc.
       │
       └──► response back to the originating channel

 Gateway control plane: config, auth/pairing, API, Control UI, scheduler,
 nodes, plugins, skills, session store, sandbox supervisor
```

This diagram is [I] synthesis of the documented components, not a diagram published by the project.

The main components are:

1. **Gateway (control plane).** The long-running process that owns configuration, authentication, pairing, the WebSocket/HTTP API, channel routing, session persistence, automation scheduling, node connections, plugin loading and the web Control UI. It is the process that must be running for channels and agents to work. [D] https://docs.openclaw.ai/concepts/architecture — "Gateway"; [D] https://docs.openclaw.ai/gateway/security — "Gateway binds".
2. **Embedded agent runtime.** The built-in loop that turns a user message plus context into model requests and tool calls. It lives under `src/agents/` and includes the attempt loop, model selection/provider normalisation, per-provider request parameters, compaction, transcript and session wiring ([S] `contributing/agent-runtime-architecture.md` — "Runtime Layout"). It can be replaced per turn by an external harness/runtime (Codex, Copilot, Muse, CLI backends), but the Gateway still owns chat, sessions, approvals and the visible transcript in those configurations ([D] https://docs.openclaw.ai/plugins/codex-harness — "What OpenClaw still owns"; https://docs.openclaw.ai/plugins/copilot — "What OpenClaw still owns"; https://docs.openclaw.ai/plugins/muse — "What OpenClaw still owns").
3. **Model/provider transport.** The layer that speaks to model providers, handles auth and provider-specific request parameters. It is separate from the agent runtime and from the model choice ([S] `contributing/agent-runtime-architecture.md` — "Runtime Layout"; [D] https://docs.openclaw.ai/concepts/agent-runtimes — "The model/provider/runtime split").
4. **Channels.** Ingress/egress adapters for chat and messaging services. Some ship with the core install (A2A, Reef, Telegram, WebChat); most others are official plugins installed on demand ([D] https://docs.openclaw.ai/concepts/features — "Full list"; [D] https://docs.openclaw.ai/channels — "Overview"). A channel is not just a webhook: it has an account, identity/allowlist policy, session mapping and outbound target rules ([D] https://docs.openclaw.ai/channels/channel-routing — "Key terms").
5. **Nodes.** Connected devices (macOS, iOS, watchOS, Android, headless) that can run device commands and host sessions or local capabilities. The Gateway dispatches commands such as camera, device, notifications, system, canvas and location; nodes can also host agent sessions and expose tools/skills/MCP in some configurations ([D] https://docs.openclaw.ai/nodes — "What a node is"; [D] https://docs.openclaw.ai/nodes/commands — "Command families"). [I] The exact capability surface varies by node platform and pairing scope.
6. **Plugins and skills.** Plugins extend the Gateway with channels, tools, harnesses, hooks and other behaviour; skills are instruction/tool bundles loaded into an agent's context. They are distinct mechanisms: plugins are code/config extensions, skills are prompt/tool packages with frontmatter gating ([D] https://docs.openclaw.ai/tools/plugin — "What plugins are"; https://docs.openclaw.ai/tools/skills — "What a skill is").
7. **Storage and state.** The default state directory is `~/.openclaw`; the main config is `openclaw.json`, the credential/device/state database is under `state/openclaw.sqlite`, and per-agent sessions are in `~/.openclaw/agents/<agentId>/agent/openclaw-agent.sqlite`, with an `sessions/` folder for archives/imports/exports/older files ([D] https://docs.openclaw.ai/concepts/agent — "Sessions"; [D] https://docs.openclaw.ai/channels/pairing — "Where state lives"; [D] https://docs.openclaw.ai/gateway/pairing — "State"). Workspaces are under `<stateDir>/workspace-<agentId>` ([D] https://docs.openclaw.ai/concepts/multi-agent — "Workspaces and sessions"). [I] Exact paths can be overridden by configuration; the defaults above are the documented ones.

### 2.2 The Gateway control plane

The Gateway is the service that other components talk to. It is not a model server and it does not require a cloud account to operate locally. [D] https://docs.openclaw.ai/concepts/architecture — "Gateway"

#### Transport, API and first frame

- The default Gateway listens on loopback port `18789` and exposes a WebSocket JSON protocol alongside HTTP (Control UI and API endpoints) ([D] https://docs.openclaw.ai/gateway/security/network-exposure — "Default bind"; [D] https://docs.openclaw.ai/web/control-ui — "How it connects").
- The first WebSocket frame must be a `connect` frame; the Gateway authenticates the connection before treating it as a client session ([D] https://docs.openclaw.ai/gateway/security — "Connection and auth"; [D] https://docs.openclaw.ai/web/control-ui — "How it connects"). This is a control-plane handshake, not a chat message: it carries connection/client metadata and credentials according to the configured auth mode.
- The API is method-oriented (for example, session goal methods such as `sessions.goal.update` and `sessions.goal.clear`), and the Gateway also exposes an MCP server via `openclaw mcp serve` ([D] https://docs.openclaw.ai/tools/goal — "Gateway methods"; [D] https://docs.openclaw.ai/tools/acp-agents — "MCP"). [I] The full method surface is larger than the examples in the docs; clients should use the installed version's schema rather than assume a closed list.
- The CLI (`openclaw ...`) is a client of the same Gateway/control plane for many operations (agents, pairing, devices, config, automation, sessions), not a separate agent process ([D] https://docs.openclaw.ai/gateway/cli-backends — "CLI backends"; [D] https://docs.openclaw.ai/channels/pairing — "CLI commands"). Where a CLI backend means a local model/agent executable (for example `claude-cli`), that is a different concept: a subprocess harness rather than the `openclaw` client.

#### Authentication, pairing and devices

- Supported auth modes include token, password, trusted proxy, and none, with the appropriate risk/scope for each ([D] https://docs.openclaw.ai/gateway/security — "Auth modes"). A token or password protects the Gateway; a trusted proxy is for deployments where an authenticating proxy establishes identity; `none` is explicitly not a production posture. [I]
- New devices and nodes must be paired. Pairing produces device tokens and scoped access; loopback connections can be auto-approved, while LAN/tailnet connections are explicit ([D] https://docs.openclaw.ai/gateway/security — "Pairing and device tokens"; [D] https://docs.openclaw.ai/gateway/pairing — "Pairing"). [D] https://docs.openclaw.ai/channels/pairing — "DM pairing" describes the user-facing code flow for chat senders.
- Device pairing is separate from chat DM pairing, though both use the Gateway's state database. DM pairing codes are short-lived (about one hour) and limited (about three pending per channel account); device/node setup codes have their own expiry (about ten minutes for setup codes, about five minutes for node pairing requests) ([D] https://docs.openclaw.ai/channels/pairing — "Code flow"; [D] https://docs.openclaw.ai/nodes/pairing — "Pairing request"). [I] Treat the exact numbers as version-specific and verify against the installed docs.
- Trusted CIDR auto-approval exists for networks the operator already trusts; it is a convenience, not a substitute for network security ([D] https://docs.openclaw.ai/gateway/security — "Trusted CIDR"). [I]
- The Control UI can require login with a token/password, Tailscale, or a trusted proxy; it also supports device pairing and a read-only mode via `OPENCLAW_CONFIG_READONLY=1` or `OPENCLAW_NIX_MODE=1` ([D] https://docs.openclaw.ai/web/control-ui — "Login and access"; [D] https://docs.openclaw.ai/gateway/security — "Control UI"). [I]

#### Configuration and state

- Primary configuration is JSON/JSON5 in `openclaw.json`, with environment variables for secrets and runtime overrides; the docs provide config reference pages and config-tool endpoints for reading/updating selected sections ([D] https://docs.openclaw.ai/gateway/config-tools — "Config tools"; [D] https://docs.openclaw.ai/gateway/configuration-reference — "Configuration reference"). [I]
- The Gateway keeps runtime state (devices, pairing requests, session/agent metadata, automation state) in a SQLite database by default, with Postgres available as an engine ([S] `package.json` — database engines; [D] https://docs.openclaw.ai/channels/pairing — "Where state lives"). [I] Session transcripts themselves are per-agent SQLite files plus archives, as described above.
- Config changes may require a Gateway restart/reload depending on the key and mode; the docs discuss config reload and validation, and `openclaw doctor` for diagnosis/fixes ([D] https://docs.openclaw.ai/gateway/config-tools — "Reload and validation"; [D] https://docs.openclaw.ai/gateway/configuration-reference — "Validation"). [I] Do not assume every key hot-reloads.

#### Trust boundary and multi-user reality

- **One Gateway = one trust boundary.** The docs are explicit: use one Gateway for one person, or for a team whose members trust each other; ideally separate OS users/hosts. One Gateway cannot isolate people who do not trust each other ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope: one trust boundary per gateway").
- Inside a Gateway, everyone who can message an agent shares that agent's tool access. A non-sandboxed agent can list, read, search and message every agent's sessions, including other users' transcripts, unless `tools.sessions.visibility` is narrowed to `agent` or `self`, `tools.agentToAgent.allow` limits pairs, or `tools.agentToAgent.enabled: false` disables cross-agent tool use ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Inside one Gateway").
- Multi-user support is real but is primarily **usability and role-based control**, not cryptographic tenant isolation. The multiplayer page describes roles, shared sessions, and separate collaboration/release Gateways for stronger separation ([D] https://docs.openclaw.ai/start/multiplayer — "What a multiplayer claw is"; https://docs.openclaw.ai/concepts/multi-user — "Roles and isolation"). [I]
- For hostile or mutually untrusted users, the documented answer is a separate Gateway, ideally a separate OS user/host ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope").

#### Gateway and sandbox relationship

- The Gateway itself always runs on the host; sandboxing applies to agent sessions/commands, not to the control plane ([D] https://docs.openclaw.ai/gateway/sandboxing — "Gateway is not sandboxed"). [I]
- Sandboxing is off by default; when enabled, the default backend is Docker, with modes `off`/`non-main`/`all` and scopes `agent`/`session`/`shared` ([D] https://docs.openclaw.ai/gateway/sandboxing — "Modes and scopes"; [D] https://docs.openclaw.ai/gateway/config-agents/sandbox — "Sandbox configuration"). [D] https://docs.openclaw.ai/gateway/sandboxing — "What gets sandboxed" for the boundary.
- A sandbox is not a perfect security boundary; the docs warn about escape/limitations and recommend not treating a container as a substitute for a separate trust domain ([D] https://docs.openclaw.ai/gateway/sandboxing — "Limitations"; https://docs.openclaw.ai/gateway/security/trust-model — "Sandbox caveat"). [I] This is one of the most important adoption caveats: sandboxing reduces blast radius for tool execution, it does not make one Gateway a secure multi-tenant platform.

### 2.3 The embedded agent runtime

The built-in runtime is the default execution model. The source layout makes the seams clear:

- `src/agents/embedded-agent-runner/` owns the built-in attempt loop (`run.ts`, `run/`), model selection and provider normalisation (`model*.ts`), per-provider request parameters (`extra-params.*`), compaction, and transcript/session wiring ([S] `contributing/agent-runtime-architecture.md` — "Runtime Layout").
- `src/agents/sessions/` owns session persistence ([S] same — "Runtime Layout").
- `src/llm/` owns model/provider transport ([S] same — "Runtime Layout").
- `openclaw/plugin-sdk/*` barrels expose plugin-facing contracts ([S] same).

#### Per-agent workspace and bootstrap files

Each agent has one workspace directory, set by `agents.defaults.workspace` or `agents.entries.*.workspace`; tools start there and its files shape the agent ([D] https://docs.openclaw.ai/concepts/agent — "Workspace (required)"). `openclaw setup` creates the config and workspace files if missing.

The documented bootstrap files, injected into the system prompt when a session starts, are:

| File | Purpose |
|---|---|
| `AGENTS.md` | Operating instructions plus "memory" |
| `SOUL.md` | Persona, boundaries, tone |
| `IDENTITY.md` | Agent name/vibe/emoji |
| `USER.md` | User profile and preferred address |
| `BOOTSTRAP.md` | One-time first-run ritual; deleted after completion |
| `MEMORY.md` | Root long-term memory file, if present |

Blank files are skipped; long files are cut. `BOOTSTRAP.md` is created only for a brand-new workspace and does not come back after deletion. If the workspace is wiped, OpenClaw does not recreate the bootstrap; restore it or run a full onboard reset. `skipBootstrap: true` disables bootstrap creation for custom workspaces ([D] https://docs.openclaw.ai/concepts/agent — "Bootstrap files (injected)"). [D] https://docs.openclaw.ai/concepts/agent-workspace — "Workspace file map" for the fuller layout.

This is a significant design point for any gateway project: the agent's "memory" and persona are plain workspace files, not a hidden vector database by default. [I] That makes the system inspectable and editable, but it also means file permissions and workspace isolation are security-relevant.

#### The run loop and context

The runtime assembles a per-turn prompt from the session, workspace/bootstrap files, skills, tool definitions and any explicit context; it calls the model; handles tool calls; applies policy/approvals; and produces a response, possibly streaming in blocks ([D] https://docs.openclaw.ai/concepts/agent — "Steering while streaming"; [D] https://docs.openclaw.ai/concepts/agent-loop — "The loop"). The loop includes:

- **Model selection and normalisation** per provider, including provider-specific request parameters ([S] `contributing/agent-runtime-architecture.md` — "Runtime Layout").
- **Compaction** of long context/transcripts, with transcript and session wiring ([S] same).
- **Tool execution** through the tool registry, with profiles, allow/deny rules, per-provider and per-sender overrides, and exec approvals ([D] https://docs.openclaw.ai/tools — "Tool policies"; [D] https://docs.openclaw.ai/gateway/security/tool-permissions — "Approval flow").
- **Steering while streaming:** a message arriving during a run changes the current run by default (`/queue steer`); `/queue followup` and `/queue collect` wait for a later turn; `/queue interrupt` stops the run. Tools already running continue; not-yet-started tools may be skipped ([D] https://docs.openclaw.ai/concepts/agent — "Steering while streaming"; [D] https://docs.openclaw.ai/concepts/queue — "Queue modes").
- **Block streaming:** `blockStreamingDefault` defaults to `off`; block breaks default to `text_end`; chunk size is roughly 800–1200 characters, preferring paragraph, then line, then sentence breaks; coalescing merges small blocks. Non-Telegram channels generally need `*.streaming.block.enabled: true`; QQ Bot streams unless its mode is `off` ([D] https://docs.openclaw.ai/concepts/agent — "Steering while streaming"; [D] https://docs.openclaw.ai/concepts/streaming — "Block streaming").
- **Session persistence:** sessions and history are stored per agent in SQLite; archives/imports/exports/older files live in the agent's `sessions/` folder ([D] https://docs.openclaw.ai/concepts/agent — "Sessions"; [D] https://docs.openclaw.ai/concepts/session — "Storage").

The runtime is deliberately layered so that the same loop can be driven by different harnesses. The built-in runtime owns the attempt loop, while external harnesses own their own low-level session/tool/compaction behaviour, with OpenClaw still owning chat, session files, model selection, dynamic tools, approvals, media delivery and the visible transcript mirror ([D] https://docs.openclaw.ai/plugins/codex-harness — "What OpenClaw still owns"; [D] https://docs.openclaw.ai/plugins/copilot — "What OpenClaw still owns"; [D] https://docs.openclaw.ai/plugins/muse — "What OpenClaw still owns").

#### Session model (brief; detailed in §5)

Sessions are conversation contexts identified by a session key. DMs share the main session by default unless `session.dmScope` is set; groups are isolated per group by default (`session.groupScope: per-group`); reset modes include `none`, `daily` and `idle`; maintenance prunes old entries/disk with documented defaults; incognito sessions are time-limited and in-memory ([D] https://docs.openclaw.ai/concepts/session — "Defaults"; [D] https://docs.openclaw.ai/concepts/session — "Maintenance"; [D] https://docs.openclaw.ai/concepts/session — "Incognito"). [D] https://docs.openclaw.ai/concepts/multi-agent — "Session keys" for the multi-agent view.

### 2.4 End-to-end message flow

A typical inbound turn, in order:

1. **Channel ingress.** A channel adapter receives a message (or a command) from a chat service. It normalises sender/channel/account/peer/reply-to information and applies channel-level gating ([D] https://docs.openclaw.ai/channels/channel-routing — "How OpenClaw picks an agent and session").
2. **Routing and access.** Configuration chooses the agent (by binding, channel/account/peer rules, or default) and the session key. Allowlists, group policy, mention requirements and DM pairing determine whether the message is accepted, and with what privileges ([D] https://docs.openclaw.ai/channels/channel-routing — "Routing"; [D] https://docs.openclaw.ai/channels/groups — "Group policy"; [D] https://docs.openclaw.ai/channels/pairing — "DM pairing").
3. **Session resolution.** The Gateway resolves or creates the session, loads history/context, and applies reset/maintenance/incognito policy ([D] https://docs.openclaw.ai/concepts/session — "Session keys"; [D] https://docs.openclaw.ai/concepts/session — "Defaults").
4. **Prompt assembly.** The runtime injects workspace/bootstrap files, skills, tool definitions and any agent/system context ([D] https://docs.openclaw.ai/concepts/agent — "Bootstrap files (injected)"; [D] https://docs.openclaw.ai/tools/skills — "Loading").
5. **Model call.** The embedded runtime (or external harness) selects the provider/model and calls it. The model does not choose the channel or the agent; configuration does ([D] https://docs.openclaw.ai/channels/channel-routing — "How OpenClaw picks an agent and session"; [D] https://docs.openclaw.ai/concepts/agent-runtimes — "The model/provider/runtime split").
6. **Tool use.** If the model requests a tool, the Gateway applies tool policy, approval policy and sandbox/elevated rules, then executes it. Tool results return to the model; the loop continues with a bounded number of turns/attempts ([D] https://docs.openclaw.ai/tools — "Tool categories"; [D] https://docs.openclaw.ai/gateway/security/tool-permissions — "Approval flow"; [S] `contributing/agent-runtime-architecture.md` — "Runtime Layout").
7. **Response and egress.** The final answer (or streamed blocks) is sent back to the channel where the message came from. Replies do not automatically go to a different channel unless configured ([D] https://docs.openclaw.ai/channels/channel-routing — "Outbound targets"; [D] https://docs.openclaw.ai/concepts/agent — "Block streaming").
8. **Side effects/announcement.** Subagent/team work may announce results through the chain; automation may schedule follow-ups; nodes may receive commands ([D] https://docs.openclaw.ai/tools/subagents — "Announce"; [D] https://docs.openclaw.ai/automation — "Automation model"). [I] Exact ordering and failure behaviour depend on the feature and runtime.

Steering messages can arrive mid-run and change the current run by default; interrupts stop it ([D] https://docs.openclaw.ai/concepts/agent — "Steering while streaming"). This is a queue/control-plane concern, not just a chat feature.

### 2.5 Runtime selection: built-in vs external

OpenClaw has three related but distinct decisions:

- **Which agent** handles a message (routing/bindings).
- **Which runtime/harness** executes the agent turn (built-in OpenClaw, Codex, Copilot, Muse, a CLI backend, or an ACP client).
- **Which provider/model** the turn uses (`provider/model`).

The docs treat these as separate layers: providers are model transports, models are the chosen model, and runtimes are the execution harness ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "The model/provider/runtime split"; [S] `contributing/agent-runtime-architecture.md`). [I] This separation is the main reason OpenClaw can be extended without forking the core loop: a harness can own its own tool loop while OpenClaw retains session/chat/approval control.

Runtime selection can be explicit or automatic. `auto` depends on what is installed/configured; the docs warn that auto is not a guarantee of a specific harness and that explicit runtime IDs/policies are preferable when behaviour matters ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "Runtime selection"; [D] https://docs.openclaw.ai/plugins/codex-harness — "Runtime policy and fallback"). [I] For reproducibility, pin the runtime and model rather than relying on implicit auto-selection.

---

## 3. Agent runtimes and harnesses

### 3.1 The three layers, again

The documentation uses three terms that are often conflated:

| Layer | Question it answers | Examples |
|---|---|---|
| **Provider** | Which model service/transport is used, and how are credentials and request formats handled? | Anthropic, OpenAI, GitHub Copilot, and other configured providers |
| **Model** | Which concrete model is requested, expressed as `provider/model`? | `anthropic/claude-opus-4-6`, `openai/gpt-6-astra` (illustrative refs from the docs) |
| **Runtime / harness** | Which execution loop owns the agent session, tools, compaction and step logic? | built-in `openclaw`, external `codex`, `copilot`, `muse`, CLI backends, ACP clients |

The source document is explicit that runtime code lives in `src/agents/`, provider/model transport in `src/llm/`, and plugin contracts in `openclaw/plugin-sdk/*` ([S] `contributing/agent-runtime-architecture.md` — "Runtime Layout"). [D] https://docs.openclaw.ai/concepts/agent-runtimes — "The model/provider/runtime split"

A key consequence: changing the runtime does not change the fact that OpenClaw owns the chat channel, the session file, model selection, dynamic tools, approvals, media delivery and the visible transcript (for external harnesses) ([D] https://docs.openclaw.ai/plugins/codex-harness — "What OpenClaw still owns"; [D] https://docs.openclaw.ai/plugins/copilot — "What OpenClaw still owns"; [D] https://docs.openclaw.ai/plugins/muse — "What OpenClaw still owns"). Changing the provider/model does not change the harness by itself.

### 3.2 The built-in `openclaw` runtime

The default and reference runtime is the embedded OpenClaw runtime described in §2.3. It owns the attempt loop, model selection/provider normalisation, per-provider request parameters, compaction, transcript and session wiring ([S] `contributing/agent-runtime-architecture.md`). It runs tools through the Gateway's tool registry and policy/approval system, and it is the runtime that sees the full OpenClaw tool set by default (subject to tool policy) ([D] https://docs.openclaw.ai/tools — "Tool categories"; [D] https://docs.openclaw.ai/gateway/security/tool-permissions — "Tool policies").

The built-in runtime is the natural baseline for a Node/TypeScript gateway that wants to embed an agent loop: it is the same language/toolchain as the Gateway and the plugin SDK, and it integrates with sessions, channels, tools, sandboxing and the Control UI. [I]

### 3.3 External harness plugins: Codex, Copilot and Muse

These are **plugins**, not built-in modes. The docs repeatedly call them external harness plugins, and they run embedded agent turns through another agent runtime while OpenClaw retains the surrounding control plane ([D] https://docs.openclaw.ai/plugins/codex-harness — "Overview"; [D] https://docs.openclaw.ai/plugins/copilot — "Overview"; [D] https://docs.openclaw.ai/plugins/muse — "Overview").

| Plugin | Harness | What the external runtime owns | What OpenClaw still owns | Practical notes |
|---|---|---|---|---|
| `@openclaw/codex` (`codex` runtime) | Codex app-server | Low-level agent session: native thread resume, tool continuation, compaction, execution | Chat channels, session files, model selection, OpenClaw dynamic tools, approvals, media delivery, visible transcript mirror | Model ref example: `openai/gpt-6-astra` with runtime `codex`. Requires the plugin and the managed Codex binary; the plugin ships `@openai/codex` `0.180.0`. Include `codex` in `plugins.allow` if an allowlist is used. Turns without a source conversation (e.g. operator CLI turns) return the final response to the caller; the `message` tool needs an explicit target in those turns. |
| `@openclaw/copilot` (`copilot` runtime) | GitHub Copilot CLI / SDK | The Copilot CLI-driven agent loop and its tool execution | Chat channels, session files, model selection, tools, approvals, media delivery, visible transcript | Requires a Copilot subscription that can drive the CLI, or a `gitHubToken` env/auth-profile entry for headless/cron runs; a writable directory is required. Include the manifest id `copilot` in `plugins.allow`; an allowlist entry for the npm package name `@openclaw/copilot` will not match and can block the plugin. |
| `@openclaw/muse` (`muse` runtime) | Meta Muse Code CLI | The Muse Code agent loop with its own shell/file tools, OS sandbox and session state | Chat channels, model selection, approvals, visible chat transcript | Targets `meta/*` models. Requires the `@openclaw/muse` plugin (manifest id `muse`, not the npm package name) and a separate Muse Code CLI with a `muse` binary on `PATH` or a configured `binaryPath`; Meta credentials are required. |

Sources: [D] https://docs.openclaw.ai/plugins/codex-harness — "Overview", "Requirements", "Turns without a source conversation"; https://docs.openclaw.ai/plugins/copilot — "Overview", "Requirements"; https://docs.openclaw.ai/plugins/muse — "Overview", "Requirements".

**Important distinction — Codex plugin vs ACP.** The native `codex` plugin handles `/codex` and `openai/gpt-*` model refs and runs through the Codex app-server. ACP is a separate integration path: `/acp` and `sessions_spawn({ runtime: "acp" })` use the ACP client/harness mechanism, and the docs do not make Codex the default ACP backend. Do not assume that installing/using one gives you the other ([D] https://docs.openclaw.ai/plugins/codex-harness — "Codex vs ACP"; [D] https://docs.openclaw.ai/tools/acp-agents — "Codex and ACP"). [I] The exact command/config surface should be read from the version you deploy.

### 3.4 CLI backends and ACP

**CLI backends** are local process harnesses rather than plugin app-servers. The documented local CLI backends include `claude-cli` and `google-gemini-cli`; the docs explicitly note there is no `codex-cli` backend ([D] https://docs.openclaw.ai/gateway/cli-backends — "Supported backends"; "What is not supported"). A CLI backend runs a command/process and bridges its output/events back into OpenClaw; MCP tools can be exposed through a loopback bridge (`bundleMcp`) ([D] https://docs.openclaw.ai/gateway/cli-backends — "MCP bridge"; [S] `contributing/agent-runtime-architecture.md` — "Runtime selection"). [I] This is a different integration style from a plugin harness: less in-process control, more process/protocol coupling, and a clear dependency on the CLI's stable interface.

**ACP (Agent Client Protocol)** is the client/host protocol for agent sessions. OpenClaw can act as an ACP client/host for external agents, and `sessions_spawn` can request an `acp` runtime ([D] https://docs.openclaw.ai/tools/acp-agents — "What ACP is"; "Spawning ACP agents"). The docs distinguish ACP agents from the built-in loop and from the Codex app-server plugin ([D] https://docs.openclaw.ai/tools/acp-agents — "Codex and ACP"). [I] ACP is therefore a protocol-level extension point: another program can be the agent, while OpenClaw remains the gateway/session/approval owner for that turn.

**MCP.** OpenClaw can expose the Gateway itself as an MCP server with `openclaw mcp serve`, and can bridge MCP tools into CLI backends via a loopback bridge ([D] https://docs.openclaw.ai/tools/acp-agents — "MCP"; [D] https://docs.openclaw.ai/gateway/cli-backends — "MCP bridge"). [I] For a gateway project, this is a useful pattern: publish your control plane as a tool server, and also consume external tool servers, rather than hard-coding every integration.

### 3.5 Runtime policy, allowlists and fallback

- External harnesses are plugins and can be governed by `plugins.allow`. The allowlist uses the plugin **manifest id** (`codex`, `copilot`, `muse`), not necessarily the npm package name; the Copilot docs explicitly warn that `@openclaw/copilot` in an allowlist will not match ([D] https://docs.openclaw.ai/plugins/copilot — "Requirements"; [D] https://docs.openclaw.ai/plugins/muse — "Requirements"; [D] https://docs.openclaw.ai/plugins/codex-harness — "Requirements").
- The docs describe explicit runtime policy and fallback rules for the Codex harness; auto-selection exists but is less predictable ([D] https://docs.openclaw.ai/plugins/codex-harness — "Runtime policy and fallback"; [D] https://docs.openclaw.ai/concepts/agent-runtimes — "Runtime selection"). [I] If an external CLI is missing or unauthenticated, expect a fallback or error behaviour defined by that runtime/plugin; verify it rather than assuming a silent switch to the built-in loop.
- Runtimes may have different tool surfaces and different approval semantics. An external harness can have its own shell/file tools and OS sandbox (Muse), while OpenClaw still applies its own tool/approval policy for OpenClaw-side tools ([D] https://docs.openclaw.ai/plugins/muse — "What OpenClaw still owns"; [D] https://docs.openclaw.ai/plugins/codex-harness — "What OpenClaw still owns"). [I] Do not assume that a tool policy configured for the built-in runtime applies unchanged inside a foreign harness; the boundary is at the integration point.
- `openclaw mcp serve` and the CLI MCP bridge expose the Gateway/tool surface to MCP clients; this is another way to compose agents without changing the core runtime ([D] https://docs.openclaw.ai/tools/acp-agents — "MCP").

### 3.6 Adoption implication for a Node/TypeScript gateway

- **Reimplement the seam, not the whole ecosystem.** The valuable, portable idea is a clear split: control plane (sessions, routing, auth, policy) ↔ execution loop (model, tools, compaction) ↔ transports (channels, providers, CLI/SDK). OpenClaw's source layout is a useful reference for that separation ([S] `contributing/agent-runtime-architecture.md`).
- **If you need an external coding agent**, prefer a protocol/SDK boundary (ACP, MCP, app-server) over forking the loop; treat the external runtime as untrusted-ish and enforce approvals at the integration boundary. [I]
- **Do not assume `auto` is stable** across installs; pin runtimes/models for reproducible behaviour. [I]

---

## 4. Models and providers

### 4.1 Model references and selection

OpenClaw uses `provider/model` references. It splits at the **first** `/`, so a model ID that itself contains a slash must still be qualified with the provider: `openrouter/moonshotai/kimi-k2` is parsed with provider `openrouter` and model `moonshotai/kimi-k2` ([D] https://docs.openclaw.ai/concepts/agent — "Model refs"). If the provider is omitted, OpenClaw tries an alias, then a configured provider with exactly one match, then the default provider ([D] same). [I] This is a deliberate parsing rule; a naive "split on the last slash" implementation will break model IDs containing slashes.

Model configuration is agent-scoped: `agents.defaults.model` and per-agent entries can override it ([D] https://docs.openclaw.ai/gateway/config-agents — "Model configuration"). If more than one agent is configured, no agent is the default; each channel needs a binding or an explicit `agentId` where the setting supports it ([D] https://docs.openclaw.ai/gateway/config-agents — "Multiple agents"). [I] In practice: set a default for a single-agent install; use bindings/explicit IDs as soon as you add agents.

The docs use model refs such as `anthropic/claude-opus-4-6` and `openai/gpt-6-astra` as examples ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "Example"; https://docs.openclaw.ai/plugins/codex-harness — "Example"). These are illustrative identifiers, not a guarantee that every model is available in every region/plan or that the IDs are immutable. [I] Check the provider/model catalogue and your account before relying on a specific model.

### 4.2 Providers and credentials

Providers are the model transports. The documentation lists providers such as Anthropic, GitHub Copilot and OpenAI, among others, and explains the provider/model/runtime split rather than treating a provider as an agent ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "The model/provider/runtime split"; https://docs.openclaw.ai/providers — "Providers"). Provider configuration involves credentials (API keys, tokens or auth profiles depending on the provider), base URLs/custom endpoints where supported, and provider-specific request parameters handled by the runtime ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "Runtime Layout"; [S] `contributing/agent-runtime-architecture.md`). [I]

Security-relevant points:

- Credentials are secrets. The docs discuss secret storage and redaction; avoid putting provider keys in workspace files that agents can read, and prefer the configured secret/store mechanisms ([D] https://docs.openclaw.ai/gateway/security/secrets-and-storage — "Secrets"; https://docs.openclaw.ai/gateway/security — "Secrets"). [I]
- Provider egress is a trust decision. A Gateway that can call arbitrary provider endpoints can expose credentials and data to those endpoints; network egress controls and allowlists belong to the deployment, not just the model prompt ([D] https://docs.openclaw.ai/gateway/security/network-exposure — "Egress"; https://docs.openclaw.ai/gateway/security/trust-model — "Data handling"). [I]
- Model costs are provider-side. OpenClaw itself has no paid tier; the open-source software is free, while model usage is billed by the provider ([S] `package.json`; [D] https://docs.openclaw.ai/reference/credits — "License and credits"). [I]
- The repository's `/reference/credits` page documents credits/licensing; it is not a pricing calculator for provider tokens. [D] https://docs.openclaw.ai/reference/credits — "License and credits" (page scope).

[I] The local `sentient-inference` gateway is different in this respect: it is an inference router that selects among provider/model entries, classifies Free/Paid, and fails over keys/groups. OpenClaw's model layer is an agent runtime concern, not a general API gateway with a Free/Paid catalog. Do not conflate the two when reusing ideas.

### 4.3 What "model" means operationally

- A model ref is a configuration value, not a tool call. The agent does not choose its own model in normal operation; the operator/routing configuration does ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "The model/provider/runtime split"; [D] https://docs.openclaw.ai/gateway/config-agents — "Model configuration").
- Tool use is separate from model choice: a model can request tools, but the Gateway decides whether/ how they run ([D] https://docs.openclaw.ai/tools — "Tool categories"; [D] https://docs.openclaw.ai/gateway/security/tool-permissions — "Tool policies").
- Different runtimes may support different model refs or provider capabilities. For example, the Codex plugin example uses `openai/gpt-6-astra` with the `codex` runtime, and Muse targets `meta/*`; these are integration-specific, not universal ([D] https://docs.openclaw.ai/plugins/codex-harness — "Example"; https://docs.openclaw.ai/plugins/muse — "Overview").
- [I] For a Node/TS gateway, keep model IDs opaque strings with a provider qualifier; validate them against a catalogue; and store credentials separately from model config. Avoid parsing model IDs beyond the documented first-slash rule unless you have a strong reason.

---

## 5. Channels, routing and access control

### 5.1 Channel landscape and packaging

OpenClaw supports many channels, shipped in two broad categories:

- **Core/bundled:** A2A, Reef, Telegram and WebChat ship with the core install; every other channel is an official plugin installed separately ([D] https://docs.openclaw.ai/concepts/features — "Full list").
- **Official plugins:** Discord, Signal, WhatsApp, iMessage, Slack, Google Chat, Matrix, Mattermost, MS Teams, IRC, LINE, Nostr, Twilio SMS and others ([D] https://docs.openclaw.ai/concepts/features — "Full list"; https://docs.openclaw.ai/channels — "Overview").
- **External/community plugins:** WeChat, WeCom, Zalo ClawBot, Yuanbao and others are described as external plugins ([D] https://docs.openclaw.ai/concepts/features — "Full list").

The count is often described as 30+ channels; the exact set depends on installed plugins and version. [I] The documentation's feature page is the best inventory for a given release; do not hard-code a channel list into a gateway without treating it as extensible.

A **channel** is a plugin such as `discord`, `googlechat`, `imessage`, `irc`, `line`, `signal`, `slack`, `telegram` or `whatsapp`; `webchat` is the internal WebChat UI channel and cannot be an outbound target ([D] https://docs.openclaw.ai/channels/channel-routing — "Key terms"). An **account** is one account on a channel when supported; `channels.<channel>.defaultAccount` selects the account used when an outbound message names none ([D] https://docs.openclaw.ai/channels/channel-routing — "Key terms"; https://docs.openclaw.ai/gateway/config-channels/shared-policies — "Multi-account, all channels"). An **agent** has its own workspace/session store; a **session key** identifies one conversation's context ([D] https://docs.openclaw.ai/channels/channel-routing — "Key terms").

### 5.2 Routing and reply behaviour

OpenClaw sends replies **back to the channel where a message came from**. The model does not choose a channel; configuration does. By default, direct messages from every channel share the agent's main session ([D] https://docs.openclaw.ai/channels/channel-routing — "Overview"; "Key terms").

- Outbound targets can include a provider prefix, such as `telegram:123` or `tg:123`; the prefix selects the channel only when the channel is `last` or otherwise ambiguous/default per the routing rules ([D] https://docs.openclaw.ai/channels/channel-routing — "Outbound target prefixes").
- Routing keys include channel, account, peer/participant and agent; bindings map inbound context to an agent and/or session ([D] https://docs.openclaw.ai/channels/channel-routing — "Routing"; https://docs.openclaw.ai/concepts/multi-agent — "Bindings"). [I]
- A channel may be used for ingress only, egress only, or both; WebChat is internal and not an outbound target ([D] https://docs.openclaw.ai/channels/channel-routing — "Key terms"). [I]
- Replies can be threaded/queued according to channel and configuration; the general model is "reply to origin" rather than a global broadcast ([D] https://docs.openclaw.ai/channels/channel-routing — "Overview"). [I]

[I] For a new gateway, the simplest correct model is: each inbound message resolves to exactly one agent/session; the response goes back to the origin channel/target; cross-channel announcements are explicit configuration, not implicit.

### 5.3 Groups, mentions and group policy

Group behaviour is governed by policy, not by the model. The documented defaults are restrictive:

- `groupPolicy: "allowlist"` is the default: only allowed groups/participants can use the agent, subject to the configured policy ([D] https://docs.openclaw.ai/channels/groups — "Defaults"; https://docs.openclaw.ai/channels/channel-routing — "Group policy").
- Require mention by default for group messages, so the agent does not respond to every message in a group ([D] https://docs.openclaw.ai/channels/groups — "Defaults"; https://docs.openclaw.ai/channels/groups — "Mention requirements").
- Allowlists can be by group, sender/participant, or both; access groups and sender allowlists are the policy primitives ([D] https://docs.openclaw.ai/channels/groups — "Allowlists"; https://docs.openclaw.ai/channels/access-groups — "Access groups"). [D] https://docs.openclaw.ai/channels/pairing — "DM pairing" covers the DM counterpart.
- Pairing is the DM onboarding mechanism: a user gets a code, an owner approves it, and the sender is then allowed. This is different from group membership, which may be controlled by the chat service's own membership plus OpenClaw's allowlist ([D] https://docs.openclaw.ai/channels/pairing — "What pairing is"; https://docs.openclaw.ai/channels/groups — "Approvals").

[I] The safe default pattern is: closed groups, mention required, explicit sender/group allowlist, pairing for new DMs, and audit logs of approvals. Open-ended groups with no allowlist are a different risk class and should not be treated as equivalent.

### 5.4 DM pairing and device pairing

DM pairing is the flow by which a human sender gains access to an agent through a chat channel. The documented flow:

1. The sender starts a DM and receives a pairing code (short code, uppercase, about 8 characters; about one hour expiry; about three pending requests per channel account) ([D] https://docs.openclaw.ai/channels/pairing — "Code flow").
2. The owner approves it via the CLI (`openclaw pairing list/approve`) or the Control UI, depending on the surface ([D] https://docs.openclaw.ai/channels/pairing — "CLI commands"; https://docs.openclaw.ai/web/control-ui — "Pairing").
3. The approved sender can then message the agent within the configured scope; pairing is not the same as granting arbitrary tool access ([D] https://docs.openclaw.ai/channels/pairing — "What pairing is"; https://docs.openclaw.ai/gateway/security/trust-model — "Inside one Gateway"). [I]

Device/node pairing is separate:

- New devices/nodes request pairing; requests have a short expiry (about five minutes for node pairing requests) and can be approved/rejected via `openclaw devices list/approve/reject` or the Control UI ([D] https://docs.openclaw.ai/gateway/pairing — "Pairing"; https://docs.openclaw.ai/nodes/pairing — "Pairing request").
- Setup codes (about ten minutes) are used for initial device/node setup; they grant scopes, and full vs limited scopes matter ([D] https://docs.openclaw.ai/gateway/pairing — "Setup codes"; https://docs.openclaw.ai/nodes/pairing — "Setup code"). [I]
- Device tokens are issued after approval and are used for subsequent connections; loopback can auto-approve, while LAN/tailnet is explicit ([D] https://docs.openclaw.ai/gateway/security — "Pairing and device tokens"; https://docs.openclaw.ai/gateway/pairing — "Trusted CIDR"). [I]
- Trusted CIDR auto-approval exists for networks the operator trusts; it is not a general audit substitute ([D] https://docs.openclaw.ai/gateway/security — "Trusted CIDR"). [I]

State for these flows lives in the Gateway SQLite database (`~/.openclaw/state/openclaw.sqlite` by default) ([D] https://docs.openclaw.ai/channels/pairing — "Where state lives"; https://docs.openclaw.ai/gateway/pairing — "State"). [I] Back up/protect this state like credentials: it contains device/pairing metadata and is tied to access.

### 5.5 Multi-account, channels as plugins, and WebChat

- Multi-account support is per-channel where the channel supports multiple accounts; `defaultAccount` resolves outbound messages that name no account ([D] https://docs.openclaw.ai/channels/channel-routing — "Key terms"; https://docs.openclaw.ai/gateway/config-channels/shared-policies — "Multi-account, all channels"). [I]
- Channels are plugins: install/enable the channel plugin, configure its account/credentials, then route. Core channels (A2A, Reef, Telegram, WebChat) are bundled; others are official plugins ([D] https://docs.openclaw.ai/concepts/features — "Full list"; https://docs.openclaw.ai/tools/plugin — "Official plugins"). [I]
- WebChat is the internal web chat UI channel; it is not an outbound target and is distinct from the Control UI's other pages ([D] https://docs.openclaw.ai/channels/channel-routing — "Key terms"; https://docs.openclaw.ai/web/control-ui — "Pages"). [I]
- Channel-specific quirks matter (for example, iMessage has a preferred path through the `imsg` private API; Telegram/Discord/Slack have their own mention, threading and rate-limit semantics). The docs provide channel pages; do not assume one channel's policy is identical to another's ([D] https://docs.openclaw.ai/channels/iMessage — "Overview"; https://docs.openclaw.ai/channels/groups — "Channel specifics"). [I]

### 5.6 Access control summary

The layered model is:

1. **Network/transport:** Gateway bind (loopback default), auth mode, TLS/proxy, trusted CIDR, device pairing.
2. **Identity/sender:** channel account, peer/sender identity, allowlists, pairing approval, roles in multiplayer.
3. **Agent/tool:** which agent handles the message, tool profiles/allow/deny, exec approvals, sandbox/elevated, cross-agent session visibility.
4. **Data:** session visibility, workspaces, secrets, logs/transcripts, and the one-trust-boundary rule.

[I] The layers are not independent: a paired sender still shares the agent's tool access unless tool policy/sandbox narrows it. Pairing solves "who may talk to the agent"; it does not by itself solve "what the agent may do" or "what other users may see".

---

## 6. Multi-agent routing, sessions and workspaces

### 6.1 Agents, bindings and routing

OpenClaw supports multiple agents. Each agent has its own configuration, workspace and session store; onboarding creates one agent with id `main`, and `openclaw agents add` adds another ([D] https://docs.openclaw.ai/gateway/config-agents — "Multiple agents"; https://docs.openclaw.ai/concepts/multi-agent — "Agents"). If more than one agent is configured, **no agent is the default**; each channel needs a binding, or a setting that names an `agentId`, or the operator must be explicit ([D] https://docs.openclaw.ai/gateway/config-agents — "Multiple agents"; https://docs.openclaw.ai/concepts/multi-agent — "Routing").

Key configuration concepts:

- **`agents.entries`** holds per-agent configuration: model, workspace, tools, skills, plugins, sandbox, and routing-relevant settings. [D] https://docs.openclaw.ai/gateway/config-agents — "Agent entries"; https://docs.openclaw.ai/concepts/multi-agent — "Agent configuration".
- **Bindings** map inbound context (channel/account/peer/conversation patterns) to an agent. They are how a channel, account or peer reaches a specific agent without a global default. [D] https://docs.openclaw.ai/concepts/multi-agent — "Bindings"; https://docs.openclaw.ai/gateway/config-agents — "Bindings".
- **Agent IDs** are stable identifiers used in config, session paths and tool calls. `main` is the onboarding default; adding an agent named `main` after another agent owns the install can trigger migration errors (`legacy-session-migration-required`, `shared-auth-store-owned-by-main`), which `openclaw doctor --fix` is documented to address ([D] https://docs.openclaw.ai/gateway/config-agents — "Adding a `main` agent").
- **`agents team create`** is documented for creating/managing multi-agent teams; the exact team model and command surface should be checked in the installed version. [D] https://docs.openclaw.ai/concepts/multi-agent — "Teams" (page reference). [I] Treat "team" as a routing/ownership construct, not a guarantee of isolation (see §6.4).
- **Per-agent overrides** matter: one agent may use a different model, tool policy, skill set, plugin set, sandbox mode or workspace than another. [D] https://docs.openclaw.ai/gateway/config-agents — "Agent entries"; https://docs.openclaw.ai/concepts/multi-agent — "Agent configuration". [I] This is why "the agent's model/tool policy" must be read per agent, not from a global default.

Cross-agent tool use is gated. The docs point to `tools.sessions.visibility` (values such as `agent` or `self`), `tools.agentToAgent.allow` (allowed pairs), and `tools.agentToAgent.enabled: false` to disable cross-agent agent-to-agent tools ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Inside one Gateway"; https://docs.openclaw.ai/gateway/config-tools — "tools.sessions"; "tools.agentToAgent"). [I] Without narrowing, a non-sandboxed agent can list/read/search/message every agent's sessions, including other users' transcripts; that is the documented default risk, not a hypothetical.

### 6.2 Session keys, scopes and storage

A **session key** identifies one conversation's context. The documented defaults are:

- **DMs** share the agent's main session unless `session.dmScope` is set. Options include `per-peer`, `per-channel-peer`, and `per-account-channel-peer`; these isolate DM history by peer/account/channel as configured ([D] https://docs.openclaw.ai/concepts/session — "DM scope"; https://docs.openclaw.ai/concepts/multi-agent — "Session keys").
- **Groups** are isolated per group by default with `session.groupScope: per-group` ([D] https://docs.openclaw.ai/concepts/session — "Group scope"; https://docs.openclaw.ai/concepts/multi-agent — "Session keys").
- **Reset modes** include `none`, `daily` and `idle`; they control when a session is reset/rotated ([D] https://docs.openclaw.ai/concepts/session — "Reset").
- **Maintenance** prunes old entries/disk; documented defaults include a 30-day prune window, a maximum entry count (5000) and a maximum disk (10 GB) ([D] https://docs.openclaw.ai/concepts/session — "Maintenance"). [I] Verify the current defaults in your version; the page describes the knobs and defaults.
- **Incognito** sessions are time-limited (about 24 hours) and in-memory, not persisted as normal transcripts ([D] https://docs.openclaw.ai/concepts/session — "Incognito").
- **Thread-bound sessions** bind a session to a chat thread/conversation context; the exact semantics vary by channel ([D] https://docs.openclaw.ai/concepts/session — "Thread-bound sessions"; https://docs.openclaw.ai/channels/channel-routing — "Thread-bound sessions"). [I]

Storage: sessions and history live in `~/.openclaw/agents/<agentId>/agent/openclaw-agent.sqlite`; the agent's `sessions/` folder holds archives, imports, exports and older session files ([D] https://docs.openclaw.ai/concepts/agent — "Sessions"; https://docs.openclaw.ai/concepts/session — "Storage"). [S] `src/agents/sessions/` owns session persistence ([S] `contributing/agent-runtime-architecture.md` — "Runtime Layout"). [I] The SQLite engine can be Postgres in some deployments ([S] `package.json` — database engines); do not assume a single file forever.

Session-level tools are exposed to agents (for example session list/open/send/history/switch/reset/fork/yield-type operations, depending on version and policy). Their visibility and permissions are controlled by `tools.sessions.visibility` and related tool policy ([D] https://docs.openclaw.ai/gateway/config-tools — "tools.sessions"; https://docs.openclaw.ai/tools/sessions — "Session tools" (page reference)). [I] An agent that can list sessions can see metadata; whether it can read/history/switch depends on the configured visibility and tool policy. Treat session tools as powerful: they can move context between conversations.

### 6.3 Workspaces, agent directories and isolation

Each agent has one workspace directory, configured by `agents.defaults.workspace` or `agents.entries.*.workspace`; tools start there and its files shape the agent ([D] https://docs.openclaw.ai/concepts/agent — "Workspace (required)"). Documented defaults place workspaces under `<stateDir>/workspace-<agentId>` ([D] https://docs.openclaw.ai/concepts/multi-agent — "Workspaces and sessions"). [I] The workspace is not the same as the agent's state/session directory: the workspace holds project files and bootstrap material; the agent directory holds config/session/state. [I]

The agent directory layout includes:

- `~/.openclaw/agents/<agentId>/agent/openclaw-agent.sqlite` — session store.
- `~/.openclaw/agents/<agentId>/sessions/` — archives/imports/exports/older files.
- `~/.openclaw/agents/<agentId>/agent/` — runtime/session configuration and state (the exact contents vary).

[D] https://docs.openclaw.ai/concepts/agent — "Sessions"; https://docs.openclaw.ai/concepts/multi-agent — "Workspaces and sessions". [S] `src/agents/sessions/` — session persistence.

**Do not share an `agentDir` between agents.** The docs warn that sharing agent directories can cause session/config collisions; each agent should have its own directory and workspace unless there is a deliberate, understood reason otherwise ([D] https://docs.openclaw.ai/concepts/multi-agent — "Agent directories" / "Do not share agentDir"). [I] This is a common multi-agent footgun: two agents pointing at the same SQLite store can interleave transcripts and metadata.

Per-agent skills/plugins/sandbox/tools are part of the agent configuration ([D] https://docs.openclaw.ai/gateway/config-agents — "Agent entries"; https://docs.openclaw.ai/concepts/multi-agent — "Agent configuration"). [I] A shared workspace does not automatically mean a shared tool policy; keep the two decisions separate.

### 6.4 Multi-user, roles and isolation limits

- **One trust boundary per Gateway.** Use one Gateway for one person or a mutually trusting team; ideally separate OS users/hosts. One Gateway cannot isolate people who do not trust each other ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope: one trust boundary per gateway").
- **Inside one Gateway,** everyone who can message an agent shares that agent's tool access. A non-sandboxed agent can access every agent's sessions unless visibility/agent-to-agent rules narrow it ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Inside one Gateway").
- **Multiplayer** adds roles and shared sessions for a trusted team, with optional Cloudflare Access/individual sign-in, verified GitHub identity, and session sharing between Gateways; stronger separation uses separate collaboration/release Gateways ([D] https://docs.openclaw.ai/start/multiplayer — "What a multiplayer claw is"; https://docs.openclaw.ai/concepts/multi-user — "Roles and isolation"). [I]
- **Sandboxing** can reduce blast radius for tool execution, but it is not a tenant-isolation mechanism and the Gateway itself is not sandboxed ([D] https://docs.openclaw.ai/gateway/sandboxing — "Gateway is not sandboxed"; https://docs.openclaw.ai/gateway/sandboxing — "Limitations"). [I]
- For mutually untrusted users, the documented answer is separate Gateways, not clever config inside one Gateway ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope"). [I]

[I] In a Node/TS gateway project, model multi-user as **policy layers over a shared process/database**, and make the isolation boundary explicit in the architecture. If you need hard tenant isolation, use separate processes/namespaces/databases or separate Gateway instances; do not rely on prompt-level rules or a single SQLite database with a `userId` column alone.

### 6.5 Practical configuration patterns

- **Single agent:** set `agents.defaults.workspace`, a model, and sender allowlists for every enabled channel; DM pairing remains the onboarding gate. [D] https://docs.openclaw.ai/concepts/agent — "Configuration (minimal)"; https://docs.openclaw.ai/channels/groups — "Access".
- **Multiple agents, few channels:** use explicit bindings per channel/account/peer; avoid relying on an implicit default. [D] https://docs.openclaw.ai/gateway/config-agents — "Multiple agents"; https://docs.openclaw.ai/concepts/multi-agent — "Routing".
- **Shared team:** one Gateway only if members trust each other; use roles/shared sessions deliberately, and consider separate Gateways for sensitive work. [D] https://docs.openclaw.ai/start/multiplayer — "What a multiplayer claw is"; https://docs.openclaw.ai/gateway/security/trust-model — "Scope".
- **Sensitive/untrusted users:** separate Gateway per trust domain; sandbox enabled where appropriate; narrow session visibility and agent-to-agent allowlists. [D] https://docs.openclaw.ai/gateway/security/trust-model — "Inside one Gateway"; https://docs.openclaw.ai/gateway/sandboxing — "Modes and scopes".

[I] These patterns are architectural advice, not a substitute for testing the exact version's precedence rules (bindings vs defaults, account selection, group policy vs pairing).

---

## 7. Tools, skills and plugins

### 7.1 Tool categories and policy

OpenClaw's tool surface is deliberately broad: shell/file editing, browser automation, web search/fetch, messaging, session/agent control, automation control, gateway/node/plugin control, and media tools (image viewing/generation, text-to-speech, and related media operations). The docs group tools by capability rather than exposing one flat list ([D] https://docs.openclaw.ai/tools — "Tool categories"; https://docs.openclaw.ai/tools — "Full list" (page reference)). [I]

Representative tool families (names vary by version/runtime):

| Family | Examples / purpose | Notes |
|---|---|---|
| Files/shell | `read`, `write`, `edit`, `apply_patch`, `exec` | Core tools unless policy blocks them. `apply_patch` is on by default for OpenAI models; configurable with `tools.exec.applyPatch` (`enabled`, `workspaceOnly`, `allowModels`). The `## Tools` section of `AGENTS.md` does not control which tools exist; it tells the agent how to use them. |
| Browser/web | `browser`, `web_search`, `web_fetch` | Browser automation and web retrieval; separate credentials/approval considerations apply. |
| Messaging | `message` | Send/receive messages; turns without a source conversation (e.g. operator CLI turns) require an explicit `target`. |
| Sessions/agents | `sessions_*`, `subagents`, `agents_wait`, `sessions_spawn`, `sessions_yield` | Powerful context/control tools; gated by visibility/allow rules. |
| Goals/automation | `get_goal`, `create_goal`, `update_goal`, `automations`, `gateway`, `nodes`, `plugins` | Control-plane operations; not all tools are appropriate for every agent. |
| Media | `view_image`, `image_generate`, `tts`, related | Media generation/understanding; provider/cost and content-policy considerations apply. |

Sources: [D] https://docs.openclaw.ai/tools — "Tool categories"; https://docs.openclaw.ai/concepts/agent — "Built-in tools"; https://docs.openclaw.ai/tools/goal — "Tools"; https://docs.openclaw.ai/tools/subagents — "Tools". [I] The exact set depends on the runtime, channel, tool profile and plugin configuration.

Tool policy is layered. The docs describe:

- **Tool profiles** (presets that include/exclude tool classes).
- **Allow/deny** rules, including per-tool and global rules.
- **Per-provider** and **per-sender** overrides (`tools.byProvider`, `tools.bySender`).
- **Elevated** mode for privileged operations.
- **Exec approvals** for shell/exec-type actions, with an approval flow that can prompt/allow/deny depending on configuration ([D] https://docs.openclaw.ai/gateway/security/tool-permissions — "Tool policies"; "Approval flow"; https://docs.openclaw.ai/tools — "Tool policies").
- **Read-only mode** (`OPENCLAW_CONFIG_READONLY=1` or `OPENCLAW_NIX_MODE=1` for the Control UI/config surface) to prevent mutation ([D] https://docs.openclaw.ai/web/control-ui — "Read-only mode"; https://docs.openclaw.ai/gateway/security — "Read-only"). [I]

[I] The safe default for a gateway that executes code is: least-privilege tool profile, explicit allowlist for exec/path/browser actions, approval for destructive/network operations, and a sandbox for agents that do not need host access. Do not rely on prompt instructions to prevent tool misuse; policy must be enforceable in code.

Tool output is capped so a single tool result cannot dominate the context. The docs describe a cap of up to 30% of context, with per-size limits around 16k/32k/64k characters depending on the model/context ([D] https://docs.openclaw.ai/tools — "Tool output limits"). [I] For ingestion/retrieval systems, this is a reminder that tool results are context, not an unbounded database cursor.

### 7.2 Skills

A **skill** is a package of instructions and optional resources, typically with a `SKILL.md` following the AgentSkills format, loaded into an agent's context. Skills are not code plugins: they shape behavior/context; plugins add code/integration. [D] https://docs.openclaw.ai/tools/skills — "What a skill is"; https://docs.openclaw.ai/concepts/agent — "Skills".

Loading order (highest precedence first):

1. Workspace: `<workspace>/skills`
2. Project agent skills: `<workspace>/.agents/skills`
3. Personal agent skills: `~/.agents/skills`
4. Managed/local: `~/.openclaw/skills`
5. Bundled (shipped with the install)
6. Extra skill folders: `skills.load.extraDirs`

Skills can be grouped in subfolders (e.g. `<workspace>/skills/personal/foo/SKILL.md`); the skill name comes from frontmatter, not the folder path. [D] https://docs.openclaw.ai/concepts/agent — "Skills"; https://docs.openclaw.ai/tools/skills — "Loading".

Skill frontmatter can declare requirements/gating via `metadata.openclaw.requires` (e.g. binaries, config, env), and skills can be referenced with `$skill` syntax. [D] https://docs.openclaw.ai/tools/skills — "Frontmatter and gating"; https://docs.openclaw.ai/concepts/agent — "Skills". [I] The exact metadata schema should be read from the installed version; treat unknown requirements as a reason not to load, not as a warning.

Limits and operations:

- The docs describe limits such as 256 files per skill, 1 MiB per file, and 8 MiB per skill (verify for your version). [D] https://docs.openclaw.ai/tools/skills — "Limits". [I]
- Skills can come from the **ClawHub** registry; install/update flows and publishing are documented. [D] https://docs.openclaw.ai/tools/skills — "ClawHub"; https://docs.openclaw.ai/tools/plugin — "ClawHub". [I]
- A **Skill Workshop** can create/learn skills from work, which is a self-improvement feature with the same trust implications as any prompt/tool source: review what it creates and how it is gated. [D] https://docs.openclaw.ai/tools/skills — "Skill Workshop". [I]
- Skills are loaded per agent/session according to configuration; a skill available in one agent's workspace is not automatically available to another unless the loading paths/allowlist include it. [I]

[I] For a gateway project, skills are a good fit for prompt/tool packs (domain instructions, workflows, templates) but are not a substitute for server-side authorization. A skill that says "run this command" still runs under the agent's tool policy and approvals.

### 7.3 Plugins

Plugins are TypeScript/ESM extensions that can add channels, tools, harnesses, hooks and other behaviour. The plugin manifest is `openclaw.plugin.json`; the SDK provides entry helpers such as `definePluginEntry` and `defineChannelPluginEntry`. Plugins can be installed with `openclaw plugins install` and published to ClawHub via the `clawhub` CLI. [D] https://docs.openclaw.ai/tools/plugin — "What plugins are"; https://docs.openclaw.ai/plugins/building-plugins — "Manifest and entry"; https://docs.openclaw.ai/tools/plugin — "Install and publish". [S] package/repository conventions.

Key points:

- **All plugin APIs are experimental** in the documented sense: they can change between releases; pin versions and test upgrades. [D] https://docs.openclaw.ai/tools/plugin — "API stability"; https://docs.openclaw.ai/plugins/building-plugins — "Experimental APIs". [I]
- Plugins can contribute **skills** and **hooks** (for example `before_tool_call` and other lifecycle hooks), enabling policy/observation/instrumentation without forking the core. [D] https://docs.openclaw.ai/tools/skills — "Plugin skills"; https://docs.openclaw.ai/plugins/building-plugins — "Hooks". [I]
- Plugins have **trusted surfaces / contracts**: what a plugin may access, how it is trusted, and what the host guarantees are defined by the host; a plugin is code running with the Gateway's privileges unless the architecture isolates it. [D] https://docs.openclaw.ai/plugins/building-plugins — "Trusted surfaces"; https://docs.openclaw.ai/gateway/security/trust-model — "Plugins". [I]
- Plugin allowlists use manifest ids (`codex`, `copilot`, `muse`), not necessarily npm package names ([D] https://docs.openclaw.ai/plugins/copilot — "Requirements"). [I]
- ClawHub is a distribution/registry; publishing does not imply a security review by OpenClaw. Treat third-party plugins like third-party dependencies: review code, pin versions, and scope permissions. [I]

[I] The plugin model is the most adoptable extension mechanism for a gateway project if you need channels/tools/hooks: define a narrow interface, version it, and keep privileged operations behind explicit approval. The cost is that "experimental API" plus "runs with gateway privileges" is a serious supply-chain surface.

---

## 8. Automation

### 8.1 What automation is (and is not)

OpenClaw automation is **configuration-driven scheduling and event handling**, not an autonomous agent that decides to continue a conversation by itself. The docs describe automation as a way to run agents/workflows on a schedule or in response to events, with explicit configuration and observable runs ([D] https://docs.openclaw.ai/automation — "Automation model"; https://docs.openclaw.ai/automation/cron-jobs — "What cron jobs are"). [I]

There is no autonomous follow-up from a normal chat message: the assistant answers the turn; it does not spontaneously decide to message users later unless a job/hook/standing order is configured. [D] https://docs.openclaw.ai/automation — "No autonomous follow-ups" (page concept). [I] This is an important safety/UX boundary: automation is opt-in and auditable, not a hidden agent loop.

### 8.2 Cron jobs / automations

- The automation system exposes **cron jobs** (config key `automations`, alias `cron`) with scheduling, timezone, target agent/session, message/payload, and run behavior. [D] https://docs.openclaw.ai/automation — "Cron jobs"; https://docs.openclaw.ai/automation/cron-jobs — "Configuration". [I]
- Jobs can be created/listed/updated/removed via the Control UI, CLI, or tools; runs have logs/results and can be triggered manually. [D] https://docs.openclaw.ai/automation — "Managing jobs"; https://docs.openclaw.ai/tools/automations — "Tools". [I]
- Scheduling must account for timezones, missed runs, idempotency, and duplicates. A cron job that messages a group can be a side-effecting operation; treat it like an outbound API call, with allowlists/approvals where appropriate. [I]
- [I] For a Node/TS gateway, a cron/scheduler is a good adoption: durable job records, next-run calculation, retries/idempotency keys, per-job agent/session scoping, and a run log. Do not implement scheduling with unbounded in-memory timers on a process that may restart.

### 8.3 Hooks, standing orders, Lobster, webhooks, heartbeat

- **Hooks** are event/command hooks that can run logic or agent turns at lifecycle points (for example, before/after tool calls, session events, or inbound messages). They are an extension point with the same trust/security considerations as plugins. [D] https://docs.openclaw.ai/automation — "Hooks"; https://docs.openclaw.ai/plugins/building-plugins — "Hooks". [I]
- **Standing orders** are persistent instructions/policies that shape behavior across turns/sessions; they are configuration, not a hidden always-on agent. [D] https://docs.openclaw.ai/automation — "Standing orders". [I]
- **Lobster** is described as a workflow/workflow-run concept for multi-step automation; the docs treat it as a distinct way to compose steps, not a free-form agent. [D] https://docs.openclaw.ai/automation — "Lobster". [I] [I] The exact workflow syntax/limits are version-specific; consult the automation page for the version you deploy.
- **Webhooks** can ingest external events and trigger agent/workflow runs; outbound webhooks can notify external systems. They require the same authentication/allowlist/signature verification discipline as any inbound endpoint. [D] https://docs.openclaw.ai/automation — "Webhooks". [I] [I] Do not expose a webhook without verifying the sender and rate/queue limits; an unauthenticated webhook is an input-injection and load-amplification surface.
- **Heartbeat** is a periodic proactive check; the docs describe it as a Proactive check feature that is not enabled merely by installing/configuring the base setup, and it can add checks. [D] https://docs.openclaw.ai/automation — "Heartbeat"; https://docs.openclaw.ai/concepts/features — "Proactive". [I] [I] Interpret "heartbeat" as a scheduled check with explicit configuration, not as the agent spontaneously monitoring everything.

### 8.4 Cloud workers and execution targets

The bundled `crabbox` plugin can dispatch session commands/file edits to disposable cloud machines while the model/transcript/workspace changes stay with the Gateway ([D] https://docs.openclaw.ai/gateway/cloud-workers — "Overview"; "Quick start"). A cloud profile can specify Linux, machine class, lifetime (e.g. 4 hours), idle timeout/suspend, and warm images; the first session for a repository is slowest because it provisions/installs. [D] https://docs.openclaw.ai/gateway/cloud-workers — "Suggested profile"; "First session". [I]

[I] This is a useful pattern for gateway projects that run untrusted/user code: keep the control plane and durable state central, run ephemeral execution elsewhere, and return only results/diffs. It is not a substitute for sandboxing on the Gateway host; it moves execution to a disposable environment.

### 8.5 Automation adoption checklist

Before enabling automation, define:

- **Trigger:** schedule, event, webhook, or manual; who/what can start it.
- **Target:** agent, session/workspace, model/runtime, tool policy, sandbox.
- **Side effects:** outbound messages, writes, payments/external actions; approvals and rate limits.
- **Idempotency/retries:** how duplicates/missed runs are handled; what a re-run must not do twice.
- **Observability:** run log, logs/redaction, alerting, retention.
- **Failure:** what happens when the provider/CLI/tool is down; fallback vs stop.
- **Security:** secrets, inbound signatures, webhook auth, least privilege, cleanup of ephemeral machines.

[I] These are the same questions as any cron/job system; OpenClaw's automation page supplies the vocabulary, not a guarantee that every job is safe.

---

## 9. Subagents, goals and swarms

### 9.1 Subagents

OpenClaw can spawn isolated child agent sessions from a parent agent, with tools such as `sessions_spawn`, `sessions_yield`, `subagents`, and `agents_wait` ([D] https://docs.openclaw.ai/tools/subagents — "Subagents"; "Spawning"). [I]

Key documented behaviours:

- **Isolated sessions:** a spawned subagent gets its own session/context rather than silently sharing the parent's entire transcript (subject to session/visibility configuration). [D] https://docs.openclaw.ai/tools/subagents — "Isolated sessions". [I]
- **No channel sends by default:** a subagent does not automatically send messages to a chat channel; results are returned/announced through the parent/announce chain unless configured otherwise. [D] https://docs.openclaw.ai/tools/subagents — "Channel sends"; "Announce". [I]
- **Announce chain:** results can be announced back to the parent/session, with a chain of attribution; this is how a multi-agent run stays legible. [D] https://docs.openclaw.ai/tools/subagents — "Announce". [I]
- **Nested depth limits:** spawning is bounded by depth/limits to prevent runaway recursion; the exact limits are configuration/version-specific. [D] https://docs.openclaw.ai/tools/subagents — "Limits". [I]
- **Collectors:** a spawn can request collection (`collect: true` in Swarm contexts) to gather child results into a structured result rather than a bare announcement. [D] https://docs.openclaw.ai/tools/swarm — "Collectors". [I]
- **Waiting:** `agents_wait` / yield semantics let a parent wait for children or yield control; do not assume a spawn blocks indefinitely. [D] https://docs.openclaw.ai/tools/subagents — "Waiting"; https://docs.openclaw.ai/tools/swarm — "Waiting". [I]
- **Thread-bound sessions:** subagent/session binding can be tied to a thread/conversation; semantics vary by channel. [D] https://docs.openclaw.ai/tools/subagents — "Thread-bound sessions". [I]

[I] Subagents are not a license to bypass permissions. They inherit/derive tool policy from the parent/agent configuration, but the parent can still create a child with broader access in some configurations; treat spawn parameters as authorization decisions and log them.

### 9.2 Swarm and Code Mode

Swarm is a multi-agent orchestration mode. Code Mode (`tools.codeMode`) lets the agent orchestrate multiple children with JavaScript, while Swarm handles the child lifecycle/collection. [D] https://docs.openclaw.ai/tools/swarm — "Code Mode"; "Overview". [I]

Documented defaults/limits (verify for your version):

- `maxConcurrent` default **32**
- `maxChildrenPerGroup` default **50**
- `maxTotalPerGroup` default **200**
- `waitTimeout` default **600 seconds**
- Collector results capped at **100 KB**
- Approvals never open in child sessions; approval behavior must be handled at the appropriate level ([D] https://docs.openclaw.ai/tools/swarm — "Defaults"; "Limits"; "Approvals"). [I]

[I] These are resource-protection defaults, not guarantees. A swarm can still produce a large number of model/tool calls, cost, and side effects. Set budgets/allowlists explicitly for production; concurrency limits protect the host, not the provider or the user's data.

### 9.3 Goals

A **goal** is a session-scoped objective with a token/usage budget. The `/goal` command creates/controls a goal; the runtime can continue work toward it after a normal turn until the goal is complete, paused, blocked, or budget-limited. [D] https://docs.openclaw.ai/tools/goal — "Goals"; "Statuses". [I]

Documented statuses include `active`, `paused`, `blocked`, `budget_limited`, `usage_limited`, and `complete` ([D] https://docs.openclaw.ai/tools/goal — "Statuses"). [I] Tools include `get_goal`, `create_goal`, and `update_goal`; the Gateway exposes methods such as `sessions.goal.update` and `sessions.goal.clear` ([D] https://docs.openclaw.ai/tools/goal — "Tools"; "Gateway methods"). [I]

[I] Goals are a useful pattern for long-running/iterative work, but they need hard budgets and clear stop conditions. A goal that can auto-continue indefinitely is a cost and side-effect risk; budget limits and usage limits are the control, not just the objective text.

### 9.4 Practical use and limits

- Use subagents for parallel/independent work (research, review, implementation slices) when the parent can verify results; use Swarm when you need structured multi-child orchestration/collection; use goals when the work is an iterative objective with a budget. [I]
- Keep child tool policy at least as restrictive as the parent unless there is a reason; do not assume isolation from the parent's secrets/access. [D] https://docs.openclaw.ai/gateway/security/trust-model — "Inside one Gateway"; https://docs.openclaw.ai/tools/subagents — "Tool access". [I]
- Account for cost/latency: multiple children multiply model/tool calls; collectors cap result size but not the work performed. [I]
- Test failure/partial-completion behavior: what happens when one child fails, is cancelled, or exceeds its budget; ensure the parent does not mark the overall task complete on partial results. [I]

---

## 10. Media, voice, nodes and mobile

### 10.1 Media and generation

OpenClaw handles media as both input and output: images, audio, video, documents, and media generation/understanding. The docs describe media tools and node capabilities for images/audio/video/documents, plus image/video generation. [D] https://docs.openclaw.ai/concepts/features — "Media"; https://docs.openclaw.ai/nodes/images — "Overview". [I]

- Media can arrive as channel attachments/messages and be processed by tools/the model; media can be generated and delivered back to a channel. [D] https://docs.openclaw.ai/tools — "Media tools"; https://docs.openclaw.ai/nodes/images — "Tools". [I]
- Generation uses providers/models and has cost/content-policy implications; it is not local-by-default. [I]
- Media handling raises privacy/retention questions: attachments may be stored/transcribed/processed; define retention and access controls. [I]

### 10.2 Voice and talk

Voice/talk features include speech-to-text/text-to-speech, voice wake, and talk-mode interactions, with nodes able to provide device voice capabilities. [D] https://docs.openclaw.ai/nodes — "Voice and talk"; https://docs.openclaw.ai/concepts/features — "Media". [I] [I] The exact wake-word/always-on behavior is device/config-dependent; do not assume a microphone is always listening without checking the device/app configuration and privacy controls.

### 10.3 Nodes

A **node** is a connected device that can run commands and/or host capabilities. Supported platforms include macOS, iOS, watchOS, Android, and headless nodes. [D] https://docs.openclaw.ai/nodes — "What a node is"; https://docs.openclaw.ai/concepts/features — "Mobile nodes". [I]

- Nodes connect to the Gateway and are paired (device/node pairing); the Gateway can dispatch commands such as `camera.*`, `device.*`, `notifications.*`, `system.*`, `canvas.*`, and location/other capabilities depending on platform/scope. [D] https://docs.openclaw.ai/nodes/commands — "Command families"; https://docs.openclaw.ai/nodes/pairing — "Pairing". [I]
- Nodes can host agent sessions and expose tools/skills/MCP in supported configurations; they can also run local inference/processing and file transfers. [D] https://docs.openclaw.ai/nodes — "Capabilities"; https://docs.openclaw.ai/nodes/session — "Node sessions" (page reference). [I]
- Node pairing has a short request expiry (about five minutes); setup codes last about ten minutes; scopes can be full or limited. [D] https://docs.openclaw.ai/nodes/pairing — "Pairing request"; "Setup code". [I]
- `OPENCLAW_DISABLE_NODES=1` disables node functionality. [D] https://docs.openclaw.ai/nodes — "Disabling nodes". [I]

[I] Nodes expand the attack surface: a paired device can act on behalf of the Gateway (camera, notifications, location, files). Treat node approval/scope as a security decision, not a convenience; prefer limited scopes and separate devices/trust domains for sensitive capabilities.

### 10.4 Mobile pairing and mobile UX

Mobile nodes (iOS/Android) pair through the Gateway/Control UI or channel setup codes, with scopes and approval. [D] https://docs.openclaw.ai/nodes/pairing — "Pairing"; https://docs.openclaw.ai/channels/pairing — "Node pairing" (page reference). [I] Mobile apps/nodes can provide chat, voice/chat, camera, notifications, location, and other device commands; the exact feature set depends on app/platform/version. [D] https://docs.openclaw.ai/concepts/features — "Mobile nodes"; https://docs.openclaw.ai/nodes — "Capabilities". [I]

[I] For a gateway project, "mobile" is an integration surface, not a single feature: push/notification, camera/location, file transfer, and session hosting each need their own auth, data minimization, and revocation story.

---

## 11. Web Control UI and desktop/mobile apps

### 11.1 Control UI

The Control UI is served at `/` (or `/openclaw` when a base path is configured) on the same port as the WebSocket Gateway. It provides login, device pairing, chat, sessions, settings, panels, agents, automations, and usage pages. [D] https://docs.openclaw.ai/web/control-ui — "Overview"; "Pages"; "How it connects". [I]

- **Login/access:** token, password, Tailscale, or trusted proxy, depending on deployment; device pairing is required for new devices; read-only mode can be enabled with `OPENCLAW_CONFIG_READONLY=1` or `OPENCLAW_NIX_MODE=1`. [D] https://docs.openclaw.ai/web/control-ui — "Login and access"; "Read-only mode". [I]
- **Browser requirements:** the docs specify recent browser versions (Safari 26.2+, Chrome 147+, Firefox 150+ for the version studied); older browsers may not work. [D] https://docs.openclaw.ai/web/control-ui — "Browser requirements". [I] [I] These are unusually high version floors; check them against the release you deploy rather than assuming a current browser is sufficient.
- **Same port:** the UI and WebSocket share the Gateway port; separate static hosting is not the default. [D] https://docs.openclaw.ai/web/control-ui — "How it connects". [I]
- **Read-only:** prevents config/control mutations; it is not a substitute for tool/approval policy for agent actions. [D] https://docs.openclaw.ai/web/control-ui — "Read-only mode". [I]

[I] The Control UI is an operator surface, not just a chat client. Its auth/pairing/read-only controls should be treated as part of the Gateway's security boundary, especially when exposed beyond loopback.

### 11.2 Platforms and apps

- **Windows Hub:** a desktop app/hub surface for OpenClaw on Windows. [D] https://docs.openclaw.ai/concepts/features — "Apps and UI"; https://docs.openclaw.ai/platforms — "Windows". [I]
- **macOS:** a menu bar app / desktop integration. [D] https://docs.openclaw.ai/concepts/features — "Apps and UI"; https://docs.openclaw.ai/platforms — "macOS". [I]
- **Mobile nodes:** iOS/Android devices with pairing, voice/chat, and device commands. [D] https://docs.openclaw.ai/concepts/features — "Mobile nodes"; https://docs.openclaw.ai/nodes — "Platforms". [I]
- **Terminal/CLI:** the `openclaw` CLI is the primary non-web interface for many operations; it is a Gateway client/control surface, and CLI backends are a different concept (local agent executables). [D] https://docs.openclaw.ai/gateway/cli-backends — "CLI backends"; https://docs.openclaw.ai/cli — "CLI" (page reference). [I]

[I] The platform story is broader than "chat in a browser": desktop/mobile apps can add device capabilities, notifications, and local processing. Each platform surface needs its own update/security/permission model.

---

## 12. Sandbox, security and deployment boundaries

### 12.1 Sandboxing

- Sandboxing is **off by default**; when enabled, the default backend is Docker. [D] https://docs.openclaw.ai/gateway/sandboxing — "Defaults". [I]
- **Modes:** `off`, `non-main` (sandbox non-main agents/sessions), `all` (sandbox all). **Scopes:** `agent`, `session`, `shared` (what is shared/isolated). [D] https://docs.openclaw.ai/gateway/sandboxing — "Modes and scopes"; https://docs.openclaw.ai/gateway/config-agents/sandbox — "Sandbox configuration". [I]
- The Gateway itself always runs on the host; sandboxing applies to agent sessions/commands. [D] https://docs.openclaw.ai/gateway/sandboxing — "Gateway is not sandboxed". [I]
- Sandboxing is not a perfect boundary: the docs warn about limitations/escape potential and recommend defense in depth. [D] https://docs.openclaw.ai/gateway/sandboxing — "Limitations"; https://docs.openclaw.ai/gateway/security/trust-model — "Sandbox caveat". [I]
- What gets sandboxed includes commands/file operations/tool execution for the scoped agent/session; it is not a general network/identity isolation for the Gateway. [D] https://docs.openclaw.ai/gateway/sandboxing — "What gets sandboxed". [I]

[I] Adoption rule: sandbox for agents that can run code or touch sensitive data, especially multi-agent or untrusted-user setups. Use mode `non-main`/`all` and scopes deliberately; do not assume a Docker container equals a VM or a separate trust domain.

### 12.2 Tool permissions, approvals and read-only

- Tool profiles/allow/deny, per-provider/per-sender overrides, elevated mode, and exec approvals form the tool authorization layer ([D] https://docs.openclaw.ai/gateway/security/tool-permissions — "Tool policies"; "Approval flow"). [I]
- Read-only modes exist for the Control UI/config (`OPENCLAW_CONFIG_READONLY`, `OPENCLAW_NIX_MODE`) and are not a full agent read-only mode. [D] https://docs.openclaw.ai/web/control-ui — "Read-only mode". [I]
- Exec approvals can require explicit consent for shell/exec actions; approval prompts should be scoped to the command/action, not a blanket permanent allow, unless the operator deliberately configures that. [D] https://docs.openclaw.ai/gateway/security/tool-permissions — "Approval flow". [I]
- [I] A common failure mode is a broad "allow all" approval/cache that outlives the task. Prefer per-action approvals, short-lived grants, and audit logs; review any persisted allowlists.

### 12.3 Network exposure, egress and secrets

- Default Gateway bind is loopback; exposing it beyond loopback requires deliberate configuration and auth/pairing. [D] https://docs.openclaw.ai/gateway/security/network-exposure — "Default bind"; "Exposure". [I]
- Egress controls/allowlists matter because agents/tool plugins can make network requests and call providers; restrict where possible, and treat provider credentials as high-value secrets. [D] https://docs.openclaw.ai/gateway/security/network-exposure — "Egress"; https://docs.openclaw.ai/gateway/security/secrets-and-storage — "Secrets". [I]
- Secrets should use the platform/OS secret store or the documented secret storage, not workspace files or logs; admin/debug endpoints should not leak secrets. [D] https://docs.openclaw.ai/gateway/security/secrets-and-storage — "Storage"; "Redaction". [I]
- [I] For a Node/TS gateway, use OS keychain/secret manager or encrypted storage, avoid committing `.env` in production, restrict file permissions, and redact secrets in logs. The local `sentient-inference` gateway already masks keys in admin APIs and keeps the admin token out of `localStorage` (`gateway/README.md` — "Key storage differs by runtime"; "Notes and limits"); that pattern is a good baseline.

### 12.4 Multi-user and trust boundaries (consolidated)

See §6.4 and the trust-model page: one Gateway = one trust boundary; shared tool access by default; separate Gateways for untrusted groups; sandbox is not tenant isolation; roles/multiplayer are usability-oriented. [D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope"; https://docs.openclaw.ai/concepts/multi-user — "Roles and isolation"; https://docs.openclaw.ai/start/multiplayer — "What a multiplayer claw is". [I]

[I] A deployment checklist for a shared Gateway: separate OS users/hosts per trust domain; unique Gateway instances for hostile users; explicit tool/session visibility; per-agent workspaces/dirs; audited pairing/approvals; encrypted secrets; network egress policy; backups of state/workspaces; and a written revocation procedure (remove device/pairing, rotate tokens, reset sessions).

---

## 13. Local-first versus hosted

### 13.1 The documented default: local-first, self-hosted

OpenClaw is presented as a local-first, self-hosted assistant gateway:

- The Gateway defaults to loopback and runs on the user's machine/host; state, sessions and workspaces live under the user's OpenClaw directory ([D] https://docs.openclaw.ai/gateway/security/network-exposure — "Default bind"; https://docs.openclaw.ai/concepts/agent — "Sessions"; https://docs.openclaw.ai/concepts/multi-agent — "Workspaces and sessions"). [I]
- Channels connect to services the user already uses; the Gateway is the integration/control point, not a replacement chat vendor ([D] https://docs.openclaw.ai/channels — "Overview"). [I]
- There is no paid tier for OpenClaw itself; the open-source software is free, and model costs are provider-side ([S] `package.json`; [D] https://docs.openclaw.ai/reference/credits — "License and credits"). [I]
- The docs describe always-on deployments (a server the team/user runs), Cloudflare Tunnel/Access for remote exposure, and disposable cloud workers for execution ([D] https://docs.openclaw.ai/start/multiplayer — "Production deployment"; https://docs.openclaw.ai/gateway/cloud-workers — "Overview"). [I]

[I] "Local-first" here means the control plane and durable state are user/host-controlled by default; it does not mean every operation is local. Model inference, media generation, web fetch/browser actions, cloud workers and channel services all involve egress/third parties.

### 13.2 What "hosted" can mean

The docs do not present a single mandatory hosted SaaS. Depending on what you mean:

1. **Self-hosted always-on:** run the Gateway on a VPS/server/container, expose it deliberately (TLS, auth, pairing, firewall), and manage backups/updates. This is the most common interpretation of "hosted OpenClaw" in the docs ([D] https://docs.openclaw.ai/start/multiplayer — "Production deployment"; https://docs.openclaw.ai/gateway/security/network-exposure — "Exposure"). [I]
2. **Managed/hosted components:** the docs mention Cloudflare Tunnel/Access, Cloudflare-style identity, and disposable cloud machines (Crabbox) as components/options. These are deployment/execution choices, not necessarily a fully managed OpenClaw subscription ([D] https://docs.openclaw.ai/start/multiplayer — "Production deployment"; https://docs.openclaw.ai/gateway/cloud-workers — "Requirements"). [I]
3. **Vendor-hosted model/media:** the model provider or media service hosts inference/generation; OpenClaw remains the control plane ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "The model/provider/runtime split"). [I]

[I] Do not assume a hosted OpenClaw service includes data residency, retention, tenant isolation, or support unless a specific product/agreement says so. The trust model page's one-Gateway rule applies to any deployment that shares a Gateway.

### 13.3 Deployment considerations

- **Exposure:** loopback default; for remote access use TLS/reverse proxy, strong auth, device pairing, firewall/allowlists, and avoid exposing the Gateway port directly. [D] https://docs.openclaw.ai/gateway/security/network-exposure — "Exposure"; https://docs.openclaw.ai/gateway/security — "Gateway binds". [I]
- **State:** SQLite by default, Postgres available; back up `openclaw.json`, state DB, agent SQLite/session archives, workspaces, and secrets separately; test restores. [D] https://docs.openclaw.ai/channels/pairing — "Where state lives"; [S] `package.json` — database engines. [I]
- **Updates:** version-pin; changelog/beta/stable differences; plugin APIs experimental; check runtime/Node engines. [S] `package.json`; [D] https://docs.openclaw.ai/releases — "Versioning and releases". [I]
- **Scale:** one Gateway per trust boundary; multi-agent is not multi-tenant; plan for session/tool load, provider rate limits, and cloud worker costs. [D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope"; https://docs.openclaw.ai/tools/swarm — "Defaults". [I]
- **Observability:** logs/transcripts may contain sensitive data; redact/retention-limit; monitor pairing/approvals/automation runs. [D] https://docs.openclaw.ai/gateway/security/secrets-and-storage — "Redaction"; https://docs.openclaw.ai/automation — "Managing jobs". [I]

---

## 14. What a Node/TypeScript gateway project should adopt, reimplement or ignore

### 14.1 Context: what `sentient-inference` already has

The repo's `gateway/` is a small multi-provider inference router: OpenAI/Anthropic/Gemini request/response/SSE translation, a Free/Paid catalog, credential groups with stacked-key failover, admin APIs, and a minimal Command Center; it runs on Cloudflare Workers, local Node, Docker, Render, Raspberry Pi and Termux (`gateway/README.md` — "What it does"; "Deployment"). It already has a single admin/API token, masked secrets, key persistence (`.env` locally, KV on Workers), and provider failover. [I] It is not an agent gateway: it does not own sessions, chat channels, tool execution, approvals or device pairing (in the current scope described in `gateway/README.md`). [I]

So the adoption question is not "replace the router with OpenClaw". It is "which control-plane ideas are worth carrying into an agent-capable gateway, and which are not worth rebuilding".

### 14.2 Adopt (concepts and thin implementations)

| Idea | Why adopt | How to adopt minimally | Notes / risk |
|---|---|---|---|
| **Explicit control plane** (gateway ↔ agent/transport edges) | Makes auth, routing, sessions, tools and observability tractable; OpenClaw's layout separates runtime, LLM transport and plugin SDK [S] | Define interfaces: `Ingress`, `Router`, `AgentSession`, `ModelProvider`, `ToolExecutor`, `ResponseSink`; keep the router as one provider/translator adapter | Do not expose a giant generic interface; model the operations you actually need |
| **Session keys/scopes and per-agent stores** | DM/group isolation and multi-agent routing depend on explicit session identity, not implicit shared context [D] https://docs.openclaw.ai/concepts/session — "DM scope"; "Group scope" | Introduce `sessionKey`/tenant/agent IDs; per-agent DB/schema or schema `agent_id`; default DMs explicitly (shared vs per-peer) | Migration/retention; do not let a `userId` column alone be the isolation boundary |
| **Per-agent workspaces/config** | Agent persona/instructions and files are inspectable and scoped [D] https://docs.openclaw.ai/concepts/agent — "Workspace (required)" | Per-agent config dir/workspace; bootstrap files; clear precedence; backup | File permissions are security; do not let agents write secrets |
| **Tool registry + policy (profiles, allow/deny, per-provider/sender, approvals)** | The core safety story; prompt instructions are not enforcement [D] https://docs.openclaw.ai/gateway/security/tool-permissions — "Tool policies"; "Approval flow" | Tool definitions with risk levels; policy engine; approval queue for exec/destructive/network; read-only modes | Budget for UX/audit; approvals can be abused/oversupported |
| **Sandboxing for code-capable agents** | Reduces blast radius; Docker is the documented default backend [D] https://docs.openclaw.ai/gateway/sandboxing — "Defaults"; "What gets sandboxed" | Use existing container/VM/sandbox tech; scope by agent/session; Gateway stays unsandboxed; document limits | Not a perfect boundary; not tenant isolation |
| **Cron/automation with durable jobs** | Scheduling/events need durability, idempotency, logs; OpenClaw separates automation from chat [D] https://docs.openclaw.ai/automation — "Automation model" | Job table (schedule/timezone/target/session/payload), next-run, retries/idempotency, run log, manual trigger | Side effects/approvals; avoid in-memory timers; webhook auth |
| **Pairing/device tokens for external clients** | New clients/devices need onboarding, expiry, scopes, revocation [D] https://docs.openclaw.ai/channels/pairing — "Code flow"; https://docs.openclaw.ai/gateway/pairing — "Pairing" | Short-lived codes/requests, owner approval, device token with scopes, expiry, list/revoke | Treat state like credentials; don't auto-approve LAN/tailnet by default |
| **MCP server exposure + MCP client bridge** | Composes with external tool servers/agents without custom integrations [D] https://docs.openclaw.ai/tools/acp-agents — "MCP" | Expose selected Gateway capabilities as MCP tools; loopback bridge for CLI backends; scope/approval per tool | MCP is not a security boundary; tool approvals still apply |
| **Multi-agent bindings with no implicit default** | Avoids ambiguous routing when agents exist [D] https://docs.openclaw.ai/gateway/config-agents — "Multiple agents" | Bindings per channel/account/peer; explicit `agentId`; validation error when ambiguous | Cross-agent access controls (`agentToAgent`, session visibility) |
| **Config validation/doctor/revocation** | Operational safety: catch bad config, migrate legacy state, revoke access [D] https://docs.openclaw.ai/gateway/config-tools — "Reload and validation"; https://docs.openclaw.ai/gateway/config-agents — "Adding a `main` agent" | Schema validation, dry-run, doctor checks, migration path, revoke/rotate commands | Versioned config; migration must preserve sessions/access deliberately |
| **Secrets/redaction/masked admin APIs** | The repo already masks keys; extend to transcripts/logs/tool outputs [D] https://docs.openclaw.ai/gateway/security/secrets-and-storage — "Redaction"; [S] `gateway/README.md` — "Notes and limits" | Secret store/OS keychain; redaction middleware; masked admin reads; no secrets in prompts/logs | Redaction is not a substitute for not storing secrets |

### 14.3 Reimplement (design your own; do not copy blindly)

| Area | Why not copy wholesale | What to build instead |
|---|---|---|
| **Embedded agent loop** (attempt loop, compaction, transcript/session wiring, provider params) [S] `contributing/agent-runtime-architecture.md` | Large, provider/version-specific, tightly coupled to OpenClaw sessions/tools/plugins; copying creates maintenance and compatibility debt | A small loop with explicit steps: context assembly → model → tool calls → policy/approval → response; compaction only if needed; use existing LLM SDKs/HTTP clients |
| **Provider transport for every provider** | OpenClaw supports many providers/params; a generic router should use adapters/SDKs, not a fork of one runtime | Keep your OpenAI/Anthropic/Gemini adapters; add provider adapters behind a narrow interface; test streaming/error/fallback |
| **Sandbox backend/runtime** | Docker/VM integration is a systems security problem; OpenClaw's docs describe modes/limits, not a substitute for your threat model | Use a maintained sandbox/container/VM or hosted execution; define resource limits, networking, persistence, cleanup; assume escape possibilities |
| **Channel adapters for 30+ services** | Each service has auth, rate limits, media, threading, update semantics; reimplementing all is not cost-effective [D] https://docs.openclaw.ai/concepts/features — "Full list" | Integrate the 2–5 channels you need via official SDKs/webhooks; make the ingress/egress interface generic; add plugins later |
| **Full mobile/node OS integration** (camera, notifications, location, canvas, voice wake, file transfer) [D] https://docs.openclaw.ai/nodes/commands — "Command families" | Platform/OS/permissions/revocation complexity; not core to an inference router | If needed, use platform SDKs/native apps with explicit device pairing/scope/revocation; start with one safe capability |
| **ClawHub/registry/plugin distribution** | Ecosystem/supply-chain surface; not needed for a private gateway | Internal plugin/registry with pinned versions, code review, scoped permissions; publish externally only with a policy |
| **Full Swarm/Code Mode orchestration** [D] https://docs.openclaw.ai/tools/swarm — "Defaults" | Complex scheduling/collector/approval semantics; defaults are large (32/50/200/600s) | Start with explicit subagents/tasks and a simple job runner; add structured orchestration only with measured needs |

### 14.4 Ignore (for this project, unless requirements change)

- **The full 30+ channel/plugin ecosystem** and ClawHub publishing: add channels/plugins as products demand, not preemptively. [D] https://docs.openclaw.ai/concepts/features — "Full list". [I]
- **Mobile nodes/Canvas/voice wake/always-on listening**: high complexity/privacy surface; ignore unless the product explicitly needs device actions. [D] https://docs.openclaw.ai/nodes — "Capabilities"; https://docs.openclaw.ai/concepts/features — "Mobile nodes". [I]
- **A separate OpenClaw-style model catalog/Free-Paid failover** inside the agent gateway: the existing router already does catalog/failover; the agent layer should consume its models, not duplicate routing. [I] `gateway/README.md` — "Free / Paid catalog"; "Credential groups and failover".
- **Deep Swarm/Code Mode and goal auto-continuation**: useful patterns, but start with bounded subagents/jobs; auto-continue is a cost/side-effect risk. [D] https://docs.openclaw.ai/tools/swarm — "Defaults"; https://docs.openclaw.ai/tools/goal — "Statuses". [I]
- **Treating one Gateway as multi-tenant isolation**: do not copy the one-trust-boundary model into a SaaS without separate gateways/processes. [D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope". [I]

### 14.5 A pragmatic adoption path for `sentient-inference`

1. **Add an agent/session layer above the router**, not a replacement: requests carry an agent/session/tenant context; the router still resolves models/keys; tools execute outside the router where possible. [I]
2. **Introduce a tool registry with policy** (read/write/exec/browser/web/message), allow/deny, per-agent/per-sender overrides, and an approval path for exec/destructive actions. Start read-only by default for new agents. [I]
3. **Add durable jobs** for scheduled/event work, with idempotency and run logs; keep outbound side effects allowlisted. [I]
4. **Add client/device pairing** for external UIs/nodes: short-lived codes, owner approval, scoped tokens, expiry, revocation. [I]
5. **Expose an MCP server** for selected capabilities if you already have MCP clients; keep tool policy/approval in front of it. [I]
6. **Only then** consider multiple agents/bindings, subagents, and sandboxing; each adds operational/security surface. [I]

This path reuses the router's existing strengths (provider catalog, key failover, admin masking, multi-runtime deployment) and avoids importing OpenClaw's full ecosystem, channel zoo, mobile nodes and Swarm complexity. [I]

---

## 15. Contradictions, ambiguities and research gaps

1. **"Embedded harnesses" vs external plugins.** Some docs describe embedded agent turns through Codex/Copilot/Muse, but those are external plugin harnesses; the built-in runtime is `openclaw`. Clarify whether "embedded" means "runs inside the Gateway process" vs "runs an embedded agent turn" ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "Embedded vs external"; https://docs.openclaw.ai/plugins/codex-harness — "Overview"; https://docs.openclaw.ai/plugins/copilot — "Overview"). [I]
2. **Runtime auto-selection.** `auto` depends on installed plugins/config; there is no universally fixed default. Docs and source may use `agentRuntime` vs legacy `runtime` labels; pin explicit runtimes for reproducible behaviour ([D] https://docs.openclaw.ai/concepts/agent-runtimes — "Runtime selection"; [S] `contributing/agent-runtime-architecture.md`). [I]
3. **Codex vs ACP.** The native `codex` plugin handles `/codex` and `openai/gpt-*`; ACP is a separate path (`/acp`, `sessions_spawn({runtime:"acp"})`). Do not conflate the Codex app-server plugin with ACP, and do not assume Codex is the default ACP backend ([D] https://docs.openclaw.ai/plugins/codex-harness — "Codex vs ACP"; https://docs.openclaw.ai/tools/acp-agents — "Codex and ACP"). [I]
4. **iMessage path.** iMessage is described as preferably using the `imsg` private API; that is a platform/private-API dependency with version/OS risk, not a guaranteed public integration ([D] https://docs.openclaw.ai/channels/iMessage — "Overview"). [I]
5. **Muse/provider naming.** Muse targets `meta/*` models via the Meta Muse Code CLI; "muse" is the runtime/plugin id, while the provider/model ref is `meta/...`. Do not assume `muse` is a model provider ([D] https://docs.openclaw.ai/plugins/muse — "Overview"). [I]
6. **Release naming.** `v2026.7.2` betas shipped as `v2026.8.1`; there is no `v2026.7.2` stable. Version strings are date-based and beta/stable labels can differ ([D] https://docs.openclaw.ai/releases — "Versioning and releases"; [S] `CHANGELOG.md`). [I]
7. **Sandbox defaults.** Sandboxing is off by default, but documentation examples often show sandbox settings; infer whether a given deployment has it enabled. Modes/scopes have defaults that vary by configuration ([D] https://docs.openclaw.ai/gateway/sandboxing — "Defaults"; https://docs.openclaw.ai/gateway/config-agents/sandbox — "Sandbox configuration"). [I]
8. **WebChat vs outbound.** `webchat` is an internal UI channel and cannot be an outbound target; the Control UI is a separate operator surface. Confusing them can lead to routing/security mistakes ([D] https://docs.openclaw.ai/channels/channel-routing — "Key terms"; https://docs.openclaw.ai/web/control-ui — "Overview"). [I]
9. **One trust boundary vs multiplayer roles.** Roles/shared sessions improve team usability, but they are not cryptographic isolation; the docs still say one Gateway cannot isolate untrusted people ([D] https://docs.openclaw.ai/gateway/security/trust-model — "Scope"; https://docs.openclaw.ai/start/multiplayer — "What a multiplayer claw is"). [I]
10. **Tool output cap.** "Up to 30% of context" with 16k/32k/64k-character tiers is a policy/example range; exact limits depend on model/context/version ([D] https://docs.openclaw.ai/tools — "Tool output limits"). [I]
11. **Channel counts.** "30+ channels" is a moving count depending on bundled vs installed plugins; the documented full list is version-specific ([D] https://docs.openclaw.ai/concepts/features — "Full list"). [I]
12. **Pairing/expiry numbers.** Code lengths/expiries (8 chars/1 hour, 5/10 minutes, 24 hours) are documented for the version studied; verify before hardening, as they may change ([D] https://docs.openclaw.ai/channels/pairing — "Code flow"; https://docs.openclaw.ai/nodes/pairing — "Pairing request"). [I]
13. **Docs vs source drift.** Docs are release-oriented; `main`/plugins/CLI can lag or lead. The source `package.json` says `2026.12.20`; a feature in docs may not be in the installed binary. Always pin and verify ([S] `package.json`; [D] https://docs.openclaw.ai/releases). [I]
14. **Research gaps not resolved here:** exact current defaults for every config key; complete channel/plugin inventory for `2026.12.20`; platform-specific node capabilities; provider/model availability/pricing; performance/security testing; and legal/privacy implications of media/voice/location data. These require version-specific tests or vendor/provider confirmation. [I]

---

## 16. Citation index

Primary pages used (URL + topic). Anchors/fragments are included where the docs expose them.

**Overview / architecture**
- https://docs.openclaw.ai/ — project/overview, name/CLAW+TARDIS, foundation/creator (page-level).
- https://docs.openclaw.ai/concepts/architecture — "Overview", "Gateway", "Gateway binds".
- https://docs.openclaw.ai/concepts/features — "Highlights", "Full list", "Media", "Mobile nodes", "Apps and UI".
- https://docs.openclaw.ai/concepts/agent — "Workspace (required)", "Bootstrap files (injected)", "Built-in tools", "Skills", "Sessions", "Steering while streaming", "Model refs", "Configuration (minimal)", `#runtime-boundaries`.
- https://docs.openclaw.ai/concepts/agent-runtimes — "The model/provider/runtime split", "Embedded vs external", "Runtime selection", "Example".
- https://docs.openclaw.ai/concepts/agent-loop — "The loop".
- https://docs.openclaw.ai/concepts/agent-workspace — "Workspace file map".
- https://docs.openclaw.ai/contributing/agent-runtime-architecture.md (source doc) — "Runtime Layout", "Runtime selection".

**Gateway / security / sandbox**
- https://docs.openclaw.ai/gateway/security — "Gateway binds", "Auth modes", "Connection and auth", "Pairing and device tokens", "Trusted CIDR", "Read-only", "Secrets".
- https://docs.openclaw.ai/gateway/security/network-exposure — "Default bind", "Exposure", "Egress".
- https://docs.openclaw.ai/gateway/security/trust-model — "Scope: one trust boundary per gateway", "Inside one Gateway", "Sandbox caveat".
- https://docs.openclaw.ai/gateway/security/tool-permissions — "Tool policies", "Approval flow".
- https://docs.openclaw.ai/gateway/security/secrets-and-storage — "Secrets", "Storage", "Redaction".
- https://docs.openclaw.ai/gateway/sandboxing — "Defaults", "Modes and scopes", "Gateway is not sandboxed", "What gets sandboxed", "Limitations".
- https://docs.openclaw.ai/gateway/config-agents/sandbox — "Sandbox configuration".
- https://docs.openclaw.ai/gateway/pairing — "Pairing", "Setup codes", "State", "Trusted CIDR".
- https://docs.openclaw.ai/gateway/config-tools — "Config tools", "tools.sessions", "tools.agentToAgent", "Reload and validation".
- https://docs.openclaw.ai/gateway/configuration-reference — "Configuration reference", "Validation".
- https://docs.openclaw.ai/gateway/cloud-workers — "Overview", "Quick start", "Suggested profile", "First session", "Requirements".

**Runtimes / models / channels**
- https://docs.openclaw.ai/plugins/codex-harness — "Overview", "Requirements", "Codex vs ACP", "Runtime policy and fallback", "Example".
- https://docs.openclaw.ai/plugins/copilot — "Overview", "Requirements".
- https://docs.openclaw.ai/plugins/muse — "Overview", "Requirements".
- https://docs.openclaw.ai/gateway/cli-backends — "Supported backends", "What is not supported", "MCP bridge".
- https://docs.openclaw.ai/tools/acp-agents — "What ACP is", "Spawning ACP agents", "Codex and ACP", "MCP".
- https://docs.openclaw.ai/providers — "Providers" (page-level).
- https://docs.openclaw.ai/channels/channel-routing — "Overview", "Key terms", "Outbound target prefixes", "Routing", "Thread-bound sessions".
- https://docs.openclaw.ai/channels/groups — "Defaults", "Allowlists", "Mention requirements", "Approvals", "Channel specifics", "Access".
- https://docs.openclaw.ai/channels/access-groups — "Access groups" (page-level).
- https://docs.openclaw.ai/channels/pairing — "What pairing is", "Code flow", "CLI commands", "Where state lives", "Node pairing".
- https://docs.openclaw.ai/channels/iMessage — "Overview" (page-level).
- https://docs.openclaw.ai/channels — "Overview" (page-level).

**Multi-agent / sessions / workspaces**
- https://docs.openclaw.ai/concepts/multi-agent — "Agents", "Routing", "Bindings", "Agent configuration", "Session keys", "Workspaces and sessions", "Teams", "Agent directories".
- https://docs.openclaw.ai/concepts/session — "DM scope", "Group scope", "Reset", "Maintenance", "Incognito", "Thread-bound sessions", "Storage".
- https://docs.openclaw.ai/gateway/config-agents — "Multiple agents", "Agent entries", "Bindings", "Model configuration", "Adding a `main` agent".
- https://docs.openclaw.ai/concepts/multi-user — "Roles and isolation" (page-level).
- https://docs.openclaw.ai/start/multiplayer — "What a multiplayer claw is", "Quick setup", "Production deployment".

**Tools / skills / plugins / automation**
- https://docs.openclaw.ai/tools — "Tool categories", "Full list", "Tool policies", "Tool output limits", "Media tools" (page-level).
- https://docs.openclaw.ai/tools/skills — "What a skill is", "Loading", "Frontmatter and gating", "Limits", "ClawHub", "Skill Workshop", "Plugin skills".
- https://docs.openclaw.ai/tools/plugin — "What plugins are", "Official plugins", "Install and publish", "API stability", "ClawHub".
- https://docs.openclaw.ai/plugins/building-plugins — "Manifest and entry", "Experimental APIs", "Hooks", "Trusted surfaces".
- https://docs.openclaw.ai/automation — "Automation model", "No autonomous follow-ups", "Cron jobs", "Hooks", "Standing orders", "Lobster", "Webhooks", "Heartbeat", "Managing jobs".
- https://docs.openclaw.ai/automation/cron-jobs — "What cron jobs are", "Configuration".
- https://docs.openclaw.ai/tools/automations — "Tools" (page-level).
- https://docs.openclaw.ai/tools/subagents — "Subagents", "Isolated sessions", "Channel sends", "Announce", "Limits", "Waiting", "Thread-bound sessions", "Tool access".
- https://docs.openclaw.ai/tools/swarm — "Overview", "Code Mode", "Collectors", "Defaults", "Limits", "Approvals", "Waiting".
- https://docs.openclaw.ai/tools/goal — "Goals", "Statuses", "Tools", "Gateway methods".

**Media / nodes / UI / platforms**
- https://docs.openclaw.ai/nodes — "What a node is", "Platforms", "Capabilities", "Voice and talk", "Disabling nodes".
- https://docs.openclaw.ai/nodes/commands — "Command families".
- https://docs.openclaw.ai/nodes/pairing — "Pairing", "Pairing request", "Setup code".
- https://docs.openclaw.ai/nodes/images — "Overview", "Tools" (page-level).
- https://docs.openclaw.ai/web/control-ui — "Overview", "Pages", "How it connects", "Login and access", "Read-only mode", "Browser requirements".
- https://docs.openclaw.ai/platforms — "Windows", "macOS" (page-level).
- https://docs.openclaw.ai/cli — "CLI" (page-level).

**Releases / credits / source**
- https://docs.openclaw.ai/releases — "Versioning and releases".
- https://docs.openclaw.ai/reference/credits — "License and credits".
- https://github.com/openclaw/openclaw — repository, `CHANGELOG.md`, `contributing/agent-runtime-architecture.md`, `package.json`.
- https://raw.githubusercontent.com/openclaw/openclaw/main/package.json — version/license/engines/package manager/DB engines.

Source-specific facts: `package.json` (`2026.12.20`, MIT, OpenClaw Foundation, Node `>=24.16.0 <25 || >=26.1.0`, pnpm `12.15.0`, ESM, sqlite/postgres) and `contributing/agent-runtime-architecture.md` (`src/agents/embedded-agent-runner/`, `src/agents/sessions/`, `src/llm/`, `openclaw/plugin-sdk/*`) are [S] evidence; the rest of the source claims above are traceable to those files or the repository tree.

---

## 17. Short summary

OpenClaw is a self-hosted, MIT-licensed agent gateway (version `2026.12.20`) that unifies many chat channels behind one control plane. Its architecture separates the **Gateway** (config/auth/pairing/API/routing/scheduling/nodes/plugins/Control UI) from the **embedded agent runtime** (`src/agents`) and **model/provider transport** (`src/llm`), with pluggable external harnesses (Codex app-server, Copilot CLI, Muse Code, CLI backends, ACP) and MCP integration. Sessions and workspaces are per-agent and stored under `~/.openclaw`; DMs share a main session by default, groups are isolated per group, and multi-agent routing uses explicit bindings with no implicit default when multiple agents exist.

Security is the central caveat: **one Gateway is one trust boundary**. Sandboxing is off by default (Docker when enabled), the Gateway itself is not sandboxed, and a non-sandboxed agent can access every agent's sessions unless visibility/agent-to-agent rules narrow it. Pairing/device tokens, tool policies/approvals, read-only modes, and separate Gateways per trust domain are the documented controls; multi-user roles are usability, not tenant isolation.

For a Node/TypeScript gateway such as `sentient-inference`, the highest-value adoptions are architectural: explicit control-plane/agent/session boundaries, per-agent config/workspaces, a tool registry with enforceable policy/approvals, durable automation jobs, scoped pairing/device tokens, MCP exposure, secrets/redaction, and sandboxing for code-capable agents. Reimplement the small loop/adapters you need rather than copying OpenClaw's large provider/runtime/plugin surface; ignore the full channel zoo, mobile-node/Canvas/voice-wake features, ClawHub distribution and deep Swarm unless requirements justify them. The existing `gateway/` inference router is complementary: keep its catalog/failover/admin strengths, and add the agent control plane around it.

**Gaps/risks:** docs are versioned and can drift from `main`; exact defaults/channel/plugin inventories should be re-verified for the deployed build; sandbox is not a perfect boundary; one Gateway is not multi-tenant isolation; and media/voice/location/cloud-worker features add privacy/egress surface. Pin versions, test the exact release, and treat external plugins/CLIs/harnesses as privileged dependencies.