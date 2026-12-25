# Sentient Inference — simplified routing-core rebuild

Date: 2026-12-25
Status: draft for approval

## Intent

Replace the monolithic gateway routing (27k lines, ~30 modules, routing logic spread
across `router.js`, `quota.js`, `state.js`, `providers.js`, `config.js`) with a small
routing core that matches the three architecture diagrams:

- Provider = adapter + **Model Catalog** (defined once) + **Credential Groups**.
- Model Catalog has two groups: **Free Models** and **Paid Models**.
- Credential Groups hold key pools with quota, RPM/TPM limits, allowed tiers
  (`free` / `paid` / `both`), and per-key state (`active`, `cooldown`, `exhausted`).
- Router matches: requested model -> providers offering it -> key group with quota > 0
  -> healthiest key. On exhaustion: next key -> next group -> next provider; exhausted
  models are hidden from `/v1/models`.
- Free vs paid is explicit. Models that upstream does not tag are classified by live
  probing and sorted into free or paid catalogs.
- The gateway serves its own **Command Center** dashboard at the root path: local
  (`http://127.0.0.1:8787/`) and cloud (`https://<worker>.workers.dev/`) use the same
  webpage. Users configure API keys and every gateway setting/feature from it.

The current complexity is the problem being solved: too many special cases, free-only
allowlists, cooldown maps, and model/group duplication.

## Goals

1. One source of truth per provider: model definitions live in the provider catalog,
   not duplicated across key groups or workload aliases.
2. Separate Free and Paid model lists per provider, visible in API and admin UI/dropdown.
3. Classify untagged/unknown models by testing them (minimal probe request), then sort
   and group into free or paid.
4. Small, readable core: one router algorithm, one key/group state model, adapters for
   OpenAI-compatible, Anthropic, and Google Gemini protocols.
5. Keep the client-facing contract that clients need: `/v1/chat/completions`,
   `/v1/messages`, `/v1/models`, `/health`, `/v1/status`, plus admin APIs for catalog,
   groups, keys, and classification.
6. Works on Cloudflare Workers and local Node (existing `scripts/local-server.mjs`
   wrapper, KV/local-file persistence).
7. Command Center webapp served by the gateway itself in both deployments; keys and all
   settings editable from it, no build step or separate process.
8. Ship a complete provider catalog (all base URLs listed in the appendix), every base
   URL overridable by env; users can add their own custom endpoints (OpenAI-compatible,
   Anthropic, Gemini, local Ollama/LM Studio) and they get the full feature set.
9. Unlimited API-key stacking per provider/group (no fixed key count), with seamless
   key -> group -> provider failover on quota exhaustion.
10. Polyglot from scratch: no language boundary — each part uses the best available
    language (TypeScript/JS, Python, C++, etc.); clients/SDKs/tools across languages over
    one OpenAPI spec.
11. Every auth method: dashboard admin token, OAuth/OIDC SSO (GitHub, Google, generic
    OIDC), provider API-key paste/env, provider OAuth login/device flow, refresh tokens,
    keyless and custom-header auth — all stored and treated as credential groups.
12. Optional offline mode: a downloadable Cactus Needle copilot for chat-driven
    configuration and local chat providers (Ollama/llama.cpp/Cactus runtime); nothing is
    downloaded unless the user chooses it.

## Non-goals

- No uncensored/persona prompt layers, refusal heuristics, research/agent/MCP/memory/
  skills/schedules modules in the new core.
- No web or Android rewrite in this pass; they keep working for chat + models + status.
- No image/video/audio endpoints in the first cut.
- No auto-discovery of new provider brands beyond configured providers.

## Anti-goals

- A new abstraction layer over the old router that keeps the old complexity.
- Hiding the free/paid distinction behind one undifferentiated model list.
- Charging a paid key accidentally while probing: probes use only keys/groups allowed
  for free probing and `max_tokens: 1`.

## Constraints

- Cloudflare Worker runtime (no Node APIs in core), KV write budget is tight -> one
  debounced state snapshot key.
- Keys stay simple-env-first: env vars remain the default source and local dashboard
  edits write `.env`; cloud dashboard edits live in a KV key overlay (Worker env is
  immutable at runtime). Secrets never appear in `providers.json`, logs, or API reads.
- SSE streaming must keep working for OpenAI and Anthropic endpoints.
- No new npm dependencies.

## Approaches

1. **Patch the monolith.** Add catalog/key-group structures inside existing modules.
   Cheapest migration, but the special cases and 27k lines stay. Rejected — does not
   fix "too complex".
2. **New core in `gateway/src/`, old modules removed.** A compact router core with
   provider config in `gateway/providers.json`, thin HTTP layer, adapters, and tests.
   Old gateway code stays in git history. Recommended.
3. **Separate `gateway-v2/` package beside the old gateway.** Zero breakage risk, but
   duplicates deploy scripts/CI and leaves two gateways. Rejected unless parallel
   running is required.

## Design

### Data model

```js
Provider {
  id, label, protocol: 'openai' | 'anthropic' | 'gemini',
  baseUrl, headers?, timeoutMs,
  catalog: { models: [Model] },
  groups: [CredentialGroup]
}

Model {
  id, tier: 'free' | 'paid',
  classification: { source: 'tag' | 'price' | 'probe' | 'manual', checkedAt, evidence },
  context?, capabilities?: { tools, vision, reasoning },
  limits?, price?,
  enabled: true
}

CredentialGroup {
  id, name, providerId,
  allowedTiers: 'free' | 'paid' | 'both',
  quota?: { limit, used, remaining, resetAt },   // null limit = untracked
  rpmLimit?, tpmLimit?,
  keys: [Key]
}

Credential {
  id (envName or fingerprint), type: 'api_key' | 'oauth' | 'keyless' | 'custom',
  auth: { scheme: 'bearer'|'x-api-key'|'query'|'basic'|'none'|'oauth2', headerName?, queryParam? },
  secret?,                        // API key or access token (never returned by API)
  refreshToken?, expiresAt?, scopes?, accountLabel?,   // OAuth credentials
  state: 'active' | 'cooldown' | 'exhausted',
  cooldownUntil?, reason?, usage: { rpmWindow, tpmWindow, requests, tokens, lastError? }
}
```

"Key" below means any credential in a group (API key or OAuth account token). OAuth
accounts pool and fail over exactly like API keys; expired tokens auto-refresh before a
request, refresh failure puts the credential in cooldown/exhausted.

- Model is stored once per provider; groups reference the provider, never copy models.
- State snapshot key `sentient:v1:state` holds mutable state: catalog classification,
  quotas, key states, usage windows, model visibility. Provider/group config lives in
  `gateway/providers.json` with dashboard-written overrides in KV state; **keys are
  simple env vars** named in that file, editable from the dashboard.

### Simple env keys + dashboard editing

Every credential group names one env var. In `providers.json`:

```json
{ "id": "groq", "label": "Groq", "protocol": "openai",
  "baseUrl": "https://api.groq.com/openai/v1",
  "groups": [
    { "name": "free", "env": "GROQ_KEYS", "allowedTiers": "free" },
    { "name": "paid", "env": "GROQ_PAID_KEYS", "allowedTiers": "paid" }
  ] }
```

```bash
# .env — comma-separated keys; missing var = group skipped
GROQ_KEYS=gsk_key1,gsk_key2
GROQ_PAID_KEYS=
GEMINI_KEYS=AIza_key1
OPENROUTER_KEYS=sk-or-v1-key1
```

- Comma-separated (or JSON array) values; whitespace trimmed; blanks ignored.
- One env var = one credential group (key pool). Multiple keys in the var share the
  group's quota/RPM/TPM.
- Effective keys = dashboard override for that env var if present, else process env.
- **Local mode:** dashboard Save writes the env var into `gateway/.env` (preserving
  comments/other vars) and hot-reloads memory, so the simple env file stays the source
  of truth. Restart re-reads it.
- **Cloudflare mode:** Worker env is read-only at runtime; dashboard Save stores the
  env-var override in KV (`sentient:v1:keys`), merged over env bindings. Reset-to-env
  removes the override. Values are never returned in full (masked `…abcd` + key count).
- OAuth credentials (access + refresh token, expiry, account label) use the same key
  store; local writes a credentials JSON file referenced from `.env` instead of dumping
  refresh tokens into env lines.
- `providers.json` never contains secrets. Admin API returns redacted key status only.

### Provider catalog and base-URL env

- `gateway/providers.json` ships every known provider from the current gateway (see
  appendix) with `id`, `label`, `protocol`, `baseUrl`, default groups and env names.
- Each base URL is overridable with `<PROVIDER>_BASE_URL` (e.g. `GROQ_BASE_URL=...`),
  plus dashboard override; precedence: dashboard > env > providers.json.
- Users can add custom endpoints from the dashboard ("Add custom endpoint": id, label,
  protocol `openai|anthropic|gemini`, base URL, headers, groups with env var names/keys,
  Free/Paid model lists) or via `CUSTOM_PROVIDERS_JSON` env for bootstrap. Custom
  endpoints live in the same state snapshot/KV and get the same catalog, probing,
  classification, key stacking, quota tracking, routing and failover as built-ins.
- Local mode allows `http://localhost`/LAN custom URLs (Ollama, LM Studio, vLLM);
  cloud mode requires `https://` unless an explicit `ALLOW_INSECURE_CUSTOM=1` is set
  (documented SSRF trade-off, admin-only endpoint).
- Stale/unreachable endpoints are marked unavailable by probes rather than trusted
  blindly; the appendix list is a seed, verified live.

### Unlimited key stacking and seamless switch

- A provider/group accepts **any number of keys**:
  - env: comma-separated list in `<GROUP_ENV>` with optional numbered overflow vars
    `<GROUP_ENV>_2`, `<GROUP_ENV>_3`, ... for shell/secret size limits;
  - dashboard: unlimited key list stored in the KV overlay (cloud) or `.env` (local).
- Keys inside a group are pooled and selected healthiest-first (least RPM/TPM usage,
  active, not cooling). No request-level retries are visible to the client: a 429/cooled
  key is skipped immediately; when every key in the group is exhausted or out of quota,
  the router moves to the next group (free -> paid only if paid enabled) and then the
  next provider.
- Per-key windows (RPM, TPM, daily quota, resetAt) are tracked from response headers and
  local counters; exhausted keys auto-recover at reset/cooldown or on canary probe.
- Keys are never logged; dashboard masks all but last 4 chars.

### Command Center (gateway-served webapp)

One static vanilla HTML/CSS/JS page (no build, no deps) served by the Worker at `/`
(and `/app` alias), with an identical API in local and cloud modes.

- Auth: paste `GATEWAY_TOKEN`; held in sessionStorage; sent as Bearer. Local mode
  shows the token from `.env` on startup for convenience? No — user enters it.
- Sections/tabs:
  1. **Overview** — deployment mode (local/Cloudflare), provider/group/model counts,
     active/cooldown/exhausted keys, routing status, copy-ready base URL.
  2. **Providers & Groups** — list providers with protocol/base URL/timeout; edit base
     URL, enable/disable provider, group allowed tiers (`free`/`paid`/`both`), quota and
     RPM/TPM limits, env var name.
  3. **API Keys** — per provider/group: masked key list with state (active/cooldown/
     exhausted/quota), add/remove/replace keys, save; local shows the `.env` lines it
     writes, cloud notes KV override.
  4. **Model Catalog** — Free / Paid tabs; per-model enable/disable, manual tier
     override, context/capabilities; "Discover models" and "Classify untagged" buttons
     (runs probes, shows progress/results/evidence); hidden models flagged with reason
     (no quota/group).
  5. **Routing** — aliases (name -> model id or tier), paid access (`ENABLE_PAID`,
     `PAID_TOKEN` set/clear), auto-fallback on/off, provider order.
  6. **Quota & Health** — per-group remaining quota/reset, per-key RPM/TPM windows and
     cooldown until, model visibility, "Reset cooldown/state" buttons.
  7. **Settings** — all remaining env-backed settings (token hints, probe TTL, probe-safe
     flags), export `.env` / copy config.
- Writes that change config are persisted as overrides in the KV state snapshot
  (precedence: dashboard override > `providers.json`/env default). Local mode may also
  offer "write to providers.json" for permanent baseline edits; cloud mode saves
  overrides in KV only. `POST /v1/admin/reset-overrides` restores file/env defaults.
- API behind it: all `/v1/admin/*` GET/PUT endpoints below. No secrets in responses.

### Offline Copilot — optional Cactus Needle download

Cactus Needle 3 is a small (8–29 MB) tool-calling / structured-extraction model, not a
general chat model. It is used only as the Command Center's "Chat with your gateway"
assistant: the user types "add two Groq keys", "add a custom endpoint", "classify
untagged models"; Needle picks the admin tool and fills typed arguments; the gateway
executes the admin API and renders a deterministic result. It never replaces chat
completion models.

- **Opt-in only, nothing bundled by default.** Settings tab shows "Offline Copilot:
  Not installed" with a Download button, size, version, source URL and license. No
  request is made until the user clicks Download.
- **After download it works offline** (airplane mode): weights are cached in the
  browser (Cache Storage / IndexedDB) for the webapp, or a file under the local data
  dir (`gateway/.cache/cactus/`) for Node local server. A checksum is verified after
  download; a failed/partial download resumes or falls back to online behavior.
- **Runtime**: `@cactus-compute/needle` JS/WASM runtime in a browser Web Worker
  (dashboard side, so it works on Workers deployments without loading Worker CPU) and
  the same package in the local Node sidecar. If the runtime or weights are absent,
  the chat panel is disabled with an "Install offline copilot" link; the rest of the
  Command Center works unchanged.
- **Model choice**: default smallest capable Needle 3 build (~29 MB); optional larger
  Needle 3 / Needle 2 variants listed with size. Delete/Re-download button frees the
  cache. Version and real download URL are pinned in config and recorded in state.
- **Tool layer**: a typed allowlist mapping to existing admin APIs (keys add/remove,
  provider enable/disable, base URL/tier set, custom endpoint add, classify/discover,
  alias add, quota/state reset). Confidence gating: high confidence runs read-only /
  additive tools; medium asks a Confirm/Cancel card; destructive or spend-affecting
  actions (delete provider, enable paid, reset state, remove keys) always require an
  explicit click and are never auto-executed.
- **Offline chat** (separate from the copilot): a built-in `local` provider kind
  pointing at Ollama / LM Studio / llama.cpp / Cactus local runtime, usable as a normal
  routing target (for example a `local-first` alias when internet providers fail).
  Users choose whether to install any local chat runtime/model; the gateway only
  ships the adapter and a "Detect local runtimes" button.
- **API**: `GET /v1/admin/copilot` (status, size, version, installed), `POST
  /v1/admin/copilot/download`, `POST /v1/admin/copilot/remove`, `POST /v1/admin/copilot/chat`
  (local Node fallback; browser worker path needs no server call for inference).
- **Testing**: fake download server + checksum test; copilot tool selection tests
  using a stub model; confirm-gate tests for destructive tools; offline-mode test with
  network blocked after download.

### How the copilot guides users without generating chat text

Needle never writes the reply. The dashboard owns the conversation UI and turns
Needle's tool calls (and real API results) into fixed, trustworthy outputs:

1. **User speaks normally** — types in the chat panel or clicks a suggested command
   ("Add API keys", "Add custom endpoint", "Why is a model hidden?").
2. **Needle selects tools + fills arguments** — given the message, the allowlisted tool
   schemas (with short descriptions and examples), and recent context; returns zero or
   more JSON calls, or an empty list when nothing matches.
3. **Dashboard renders the outcome deterministically:**
   - *Clear intent, read-only or additive* (e.g. "show free models", "add custom
     endpoint at https://..."): execute the admin API, render a result card built from
     the real response and a fixed template ("Added endpoint `local-ollama` — 3 free
     models found").
   - *Ambiguous / medium confidence / missing fields*: open a prefilled form or
     Confirm card with the parsed arguments so the user can edit and submit; nothing
     runs until clicked.
   - *No matching tool*: show common commands and link to the likely settings tab/form
     instead of guessing.
   - *Destructive or spend-affecting* (remove provider/keys, reset state, enable paid):
     always a Confirm click; never auto-run.
4. **Follow-ups** — the UI keeps a small context (last shown provider/model/group plus
   recent turns, passed in the tool context) so "remove it" or "disable that one"
   resolves to the item on screen; if it can't resolve unambiguously it asks with
   buttons/options. It is not an open-ended chatbot.
5. **"Why" / troubleshooting questions** — handled by diagnostic tools, not free text:
   e.g. "why is groq hidden?" calls `inspect_model`, then shows a fixed explanation
   from state ("hidden: free group quota 0 until 14:00") with a "Reset state" action.
6. **Optional online free-form help** — when online and a healthy chat model is
   configured, the panel may send general "how do I..." questions to that model (with
   the same tool allowlist); offline or without a model, it uses Needle + forms only.
   The copilot never depends on an online model.

Example:

```text
User:  add my two groq keys: gsk_aaa, gsk_bbb
Needle: set_keys(provider="groq", group="free", keys=[...])   (high confidence)
UI:    ✓ Saved 2 keys to Groq › free group (.env / cloud override)
       [View key status] [Test request]

User:  and remove the first one
UI:    resolves "the first one" to the last shown key list -> Confirm: Remove key …aaa? [Remove] [Cancel]
```

### Local tools (Termux) — web search, files, and how Needle calls them

In a local deployment (Termux/Node) the copilot can also drive local tools through the
same chat panel: **web search**, **fetch page**, and **file read/write** inside a
configured workspace. Needle only picks the tool and fills the arguments; the local
server validates and executes; the UI shows a confirm/result card.

| Tool | What it does | Default gate |
|---|---|---|
| `web_search` | Query a configured search backend (Tavily/Brave/SearXNG/DuckDuckGo HTML); returns title/url/snippet list | read-only, auto-runs; disabled offline |
| `web_fetch` | Fetch one result URL, extract readable text (size-capped) | read-only; private-IP URLs blocked unless `ALLOW_LOCAL_FETCH=1` |
| `file_list` | List files under the allowed workspace roots | read-only |
| `file_read` | Read a text file under allowed roots (size-capped) | read-only; `.env`, key stores and secret-looking paths always denied |
| `file_write` | Create/overwrite a text file under allowed roots | requires Confirm click (shows path + preview); backs up overwritten files |
| `file_delete` | Delete a file under allowed roots | always Confirm; no directory recursion by default |

- **Workspace boundary**: allowed roots default to `~/sentient-workspace` (plus optional
  `COPILOT_WORKSPACE_ROOTS`), resolved with `realpath` and symlink checks; `..` escapes
  and writes outside roots are rejected. Per-file size cap and total quota; binary files
  refused. The gateway `.env` and credential files are never readable through tools.
- **Search backend**: configured by env (`SEARCH_PROVIDER`, `SEARCH_API_KEY`, or
  `SEARXNG_URL`); Termux needs internet for search/fetch, while file tools and the
  Needle model itself stay fully offline. If no search provider key is set, the search
  tool is shown as disabled with a "Configure search" link rather than failing silently.
- **Chains are bounded recipes, not an agent loop.** Needle is not a reasoning model, so
  multi-step operations are explicit recipes shown before running: e.g. "search the web
  and save the top result's text to `notes/x.md`" = `web_search` → pick result (user
  chooses if not obvious) → `web_fetch` → `file_write` confirm. Writing a *summary* of
  search results needs an optional configured chat model (or local provider); without
  one, the tool saves raw extracted text or deterministic snippets, labeled as such.
- **Safety**: every tool call is logged in the dashboard activity log (tool, args, result
  status, timestamp; search queries and file paths, never secrets). Per-tool enable/
  disable in Settings → Local Tools. Shell/command execution is intentionally **not** a
  copilot tool; if ever added it must be a separate opt-in with a command allowlist and
  Confirm on every run. In Cloudflare/cloud mode these local tools are absent (Workers
  has no filesystem); web search can still be exposed as a server-side tool if
  configured. The optional online chat model uses the same tool allowlist and gates.
- **API**: `GET/PUT /v1/admin/tools` (enable/disable, workspace roots, search backend
  status), `POST /v1/admin/tools/run` (validated execution used by the dashboard and
  local copilot), `GET /v1/admin/tools/activity` (recent audit log).

### Copilot vs Agent mode (how Hermes/OpenClaw compare)

Hermes Agent and OpenClaw do **not** use Needle or any dedicated tiny tool-call model.
Both drive tools from a capable general chat model in a ReAct-style loop:

- **Hermes Agent (Nous Research)**: Python `AIAgent` loop selects a provider/API mode
  (OpenAI-compatible, Anthropic, Codex Responses, Bedrock, etc.), sends the system
  prompt + tool schemas, executes returned `tool_calls`, feeds results back, and loops
  until the model returns text. 70+ tools across ~28 toolsets (terminal, browser, web,
  files, MCP); dangerous commands stop at an approval gate; fallback providers on
  429/5xx/401; SQLite session history and subagents.
- **OpenClaw**: a long-running Gateway binds chat channels (Telegram/Discord/WhatsApp/
  etc.) to an agent loop in `@openclaw/agent-core`; a configured model streams tool
  calls, tools are filtered through layered policy (profile, allow/deny, sandbox,
  approvals), MCP tools are supported, and state/memory live in local SQLite + files.

They assume a capable tool-calling chat model is available. Our gateway cannot assume
that (free tiers, offline Termux), so we keep both modes over the same tool layer:

- **Copilot mode (default, zero-cost, offline-capable):** Needle picks one tool / a
  bounded recipe and fills arguments; fixed result cards, forms, Confirm clicks. No
  model text, works with no chat model installed.
- **Agent mode (optional, needs a chat model):** Hermes/OpenClaw-style loop using any
  healthy routed free model or a local provider (Ollama/llama.cpp). The model plans
  multiple steps, sees tool results, can summarize web search into a file, ask
  clarifying questions, and produce a final reply. Bounded (e.g. max 6–8 tool steps and
  a token/time budget), streamed to the panel. If no model is available or the network
  is down, the UI falls back to Copilot mode.
- **Same security gates for both:** tools come from the shared allowlist
  (`tools.js`/admin APIs); writes, deletes, spend changes, and any command tool need a
  Confirm click; workspace root sandbox + path checks; audit log of every call;
  cloud mode exposes no local file tools.
- **UI:** a mode switch in the chat panel ("Copilot · offline" / "Agent · uses model"),
  with Agent disabled and explained when no chat model is configured.

### Agent mode reliability (why news/fetch agents return old or made-up answers)

Hermes' agent works best not because of a magic model but because its loop, prompts
and web tools remove the common failure modes. Our Agent mode adopts the same rules:

1. **Prompt forces grounding.** Inject the current date/time/timezone in the system
   prompt (refreshed when a session crosses midnight). Include execution discipline:
   "NEVER answer current facts, news, weather, versions from memory — use web_search";
   "if a tool returns empty/partial results, retry with a broader or different query";
   "keep calling tools until verified"; "act on obvious intent instead of asking"; and
   "you do have web tools" (prevents "I cannot browse" refusals). Long sessions get an
   "as of" date on context rebuild.
2. **Two tools, not one.** `web_search(query, freshness?, limit?)` returns ranked
   title/URL/date/snippet; `web_fetch(url)` returns clean extracted markdown (not raw
   HTML) with a ~15k-char budget (head+tail + `[TRUNCATED]` footer, full text saved to
   disk), 120s timeout. Each tool description says exactly when to use it.
3. **Freshness is explicit.** Search backend supports `freshness=day|week|month|year`
   and/or news vertical where available (Brave/Tavily/Exa/SearXNG/DDGS via
   `web_search_plus` style adapter); results carry published dates and retrievedAt.
   Result cache TTL is short (60–300s) for news/recency queries, never 20 min, and is
   bypassed for "latest/breaking/today" queries. If a backend ignores freshness, the
   tool response says `freshness.applied: false` instead of silently returning old news.
   Agent prompt: if results are older than the requested window, say so or refine; never
   present them as current.
4. **Correct tool loop.** Strict OpenAI message sequence (`assistant.tool_calls` ->
   `role: tool` entries with matching `tool_call_id` in original order; parallel results
   re-inserted in call order); tool failures returned to the model as JSON error strings
   (never silently dropped); only advertise tools that are actually configured
   (no dangling tools, no "tool not found" refusals); timeouts/retries bounded; every
   tool call + result visible in the transcript/activity log.
5. **One model per agent run, tested for tool use.** Free-tier rotation can change
   models between steps or pick one that cannot tool-call well. Agent mode uses a
   sticky model per session chosen from catalog entries flagged `tools: true` and
   `agent_score` (from our eval suite), with provider failover only on hard errors.
6. **Clarify instead of guessing.** A `clarify(question, options?)` tool renders quick
   buttons; used only when intent is truly ambiguous; obvious requests execute
   immediately.
7. **Evals, not vibes.** Fixed test set (fresh news, weather, prices, versions, a web
   page fetch, ambiguous requests) scores each candidate model/backend on: tool-call
   rate, citation URL validity, result freshness, hallucinated-current-facts rate,
   refusal rate, latency. Results feed `agent_score`; regressions block changes.

### Classification (free vs paid)

Order:
1. Explicit metadata from provider `/models` or config: price 0 or `:free` tag -> free;
   positive price -> paid.
2. Untagged/unknown -> **probe**: send a minimal request (`max_tokens: 1`) using the
   provider's free-probe group (allowed tiers includes free, group tagged probe-safe).
   - 200 and no billed-cost signal -> free (`source: 'probe'`)
   - 402/403/401 payment/auth required -> paid (401 is a key error, not a model tier)
   - 429/quota -> stays unknown, retry when quota resets or admin runs classify
   - provider cost headers/body usage cost > 0 -> paid
3. Classification is persisted with `checkedAt` and TTL (default 24h); admin can trigger
   re-classification (`POST /v1/admin/classify`).
4. Grouping: `/v1/models?tier=free|paid` returns each provider's catalog filtered by
   tier, and only models servable by at least one active group with quota > 0.

### Router

`route(request)`:
1. Resolve model id (exact catalog id, or alias configured in `providers.json`).
2. Tier = model.tier; if request pins a tier (`tier: 'free' | 'paid'`) and conflicts,
   reject 400.
   - Resolution with duplicate ids: if the same model id appears in several providers,
     **free wins** over paid for an unqualified request, and providers are tried in
     configured order. A qualified id `provider/model` targets that provider entry
     exactly (paid or free per its catalog). `/v1/models` returns one row per model id
     with the winning tier plus the list of provider-qualified entries.
3. Providers where catalog contains model and enabled.
4. Groups where `allowedTiers` permits tier, quota remaining > 0, and at least one key
   not exhausted/in cooldown.
5. Healthiest key = active, lowest current RPM/TPM utilization (then lowest errors, then
   round-robin). Order groups by remaining quota / health, providers by configured order.
6. Dispatch through adapter. On failure:
   - 429 -> key cooldown (Retry-After or default), try next key.
   - 401/402/403 -> key exhausted (for paid tier or all tiers as appropriate), next key.
   - group quota exhausted or all keys exhausted -> mark group exhausted; move next group.
   - all groups fail for provider -> move next provider.
   - all providers fail -> if request allows fallback (alias/auto) choose best visible
     model in same tier with healthy capacity and set swap headers; else 503 JSON listing
     attempts.
7. On success update usage, parse `x-ratelimit-*` headers into group/key quota.
8. Visibility: a model with no servable group/quota is hidden from `/v1/models` and
   skipped by router; it reappears after quota reset or successful probe.

### Adapters

- OpenAI-compatible: direct pass-through of chat payload; streaming SSE pass-through;
  error classification from status/body.
- Anthropic: translate `/v1/messages` request <-> internal OpenAI chat shape, including
  system, tool use, and SSE events.
- Gemini: translate OpenAI chat payload <-> `generateContent`, SSE translate.
- Provider metadata headers: `X-Sentient-Provider`, `X-Sentient-Model`,
  `X-Sentient-Group`, `X-Sentient-Key-Index`, `X-Sentient-Swapped-From`.

### API surface

Keep:
- `GET /health` (public liveness)
- `GET /v1/models`, `GET /v1/models/:id` (auth; tier filter)
- `POST /v1/chat/completions` (OpenAI)
- `POST /v1/messages` (Anthropic)
- `GET /v1/status` (compact state summary, admin auth)
- `GET /` and `GET /app` — Command Center webapp (login screen, no secrets in HTML)
- Auth: `POST /auth/token` (token login), `GET /auth/login/:provider`,
  `GET /auth/callback/:provider`, `POST /auth/logout`, `GET /auth/me`
- Provider OAuth: `POST /v1/admin/oauth/:provider/start`,
  `GET /v1/admin/oauth/callback/:provider`, `POST /v1/admin/oauth/:provider/device`,
  `GET /v1/admin/oauth/:provider/device/:id` (poll), `POST /v1/admin/oauth/:provider/refresh`
- Admin (Bearer `GATEWAY_TOKEN`):
  - `GET /v1/admin/overview`, `GET/PUT /v1/admin/providers`, `GET/PUT /v1/admin/groups`
  - `GET /v1/admin/keys` (masked), `PUT /v1/admin/keys` (set group keys; local `.env`,
    cloud KV override), `DELETE /v1/admin/keys/:provider/:group`
  - `GET /v1/admin/catalog`, `PUT /v1/admin/catalog/:provider/:model`
  - `POST /v1/admin/discover`, `POST /v1/admin/classify`
  - `GET/PUT /v1/admin/routing` (aliases, provider order, `ENABLE_PAID`),
    `GET /v1/admin/quota`, `POST /v1/admin/reset-state`,
    `POST /v1/admin/reset-overrides`

Removed from new core (stay in git history): `/v1/research`, `/v1/agent/*`,
`/v1/memory/*`, `/v1/skills`, `/mcp`, image/video/audio, legacy workload groups
(aliases remain configurable in `providers.json` / dashboard).

### Files (new core)

```text
gateway/
├── providers.json          # seed catalog: all providers, base URLs, env names, aliases, oauth configs
├── openapi.json            # one API spec for SDKs/clients
├── clients/                # node / python / cpp SDKs + CLI
├── services/prober/        # Python async discovery/probe/classification worker + CLI
├── native/                 # C++ -> WASM SSE/JSON parser + benchmark CLI
├── src/
│   ├── core/state.js       # snapshot load/save, config+state+overrides merge
│   ├── core/catalog.js     # discovery + classification/probe + visibility
│   ├── core/router.js      # candidate selection, dispatch, failover, usage update
│   ├── core/keys.js        # key state machine (active/cooldown/exhausted), quota math
│   ├── core/keystore.js    # local .env writer / cloud KV override, masking
│   ├── core/adapters.js    # openai / anthropic / gemini request+SSE translation
│   ├── core/http.js        # tiny helpers, auth, JSON responses
│   ├── core/dashboard.js   # serves Command Center HTML/JS/CSS inline
│   ├── core/copilot.js     # optional Needle download/cache + tool allowlist
│   ├── core/tools.js       # local tools: web_search/web_fetch/file_* + audit log
│   └── worker.js           # routes -> core
├── scripts/local-server.mjs (existing wrapper, enable .env writes)
└── scripts/test-core.mjs   # fake-upstream tests for router/classification/API/UI
```

Old `gateway/src/*` modules are removed from the new gateway bundle; history keeps them.

### Paid access and quota semantics

- Paid routing is **off by default** (`ENABLE_PAID=0`). With it off, paid models/groups
  are hidden and rejected. When `ENABLE_PAID=1`, paid models are served only to requests
  presenting `PAID_TOKEN` (env) if set, otherwise any valid gateway token (admin
  decision to confirm; default is token-gated).
- Quota/RPM/TPM counters are **best-effort** per isolate, with debounced KV snapshot
  persistence; provider `x-ratelimit-*` headers are authoritative and overwrite local
  state. Paid keys additionally get a conservative in-memory pre-check (cooldown on
  first 402/403, per-request min_tokens guard). Hard spend caps must be set on the
  provider side — documented as a known limit, not guaranteed by the gateway.

### Polyglot architecture (no language boundary)

One contract (`gateway/openapi.json` + JSON schemas + test vectors), each component in
the language that fits best; no duplicated routing logic:

- **Edge gateway/router core** — TypeScript/JavaScript (must run on Cloudflare Workers
  and local Node). Zero runtime deps, streaming SSE, adapters, router, state.
- **Prober / classifier / benchmark worker** — Python (async httpx): provider `/models`
  discovery, untagged-model probing, cost/header parsing, quota-window inference, live
  availability reports. Runs locally as a managed sidecar/CLI; on Workers uses the JS
  probe path unless a Python Worker/companion URL is configured.
- **Native performance helpers** — C++ compiled to WASM (single-stream SSE/JSON parser,
  token estimate) for the edge path; C++ CLI for local load tests/benchmarks.
- **Command Center** — vanilla HTML/JS served by the gateway; optional Vite/React build
  only if it outgrows vanilla.
- **Clients/SDKs + CLIs** — Node.js ESM, Python (stdlib), C++ (header-only libcurl), all
  generated/checked against the same OpenAPI spec: chat, Anthropic messages, tier
  filters, key stacking, custom endpoints, OAuth start/callback, classify, status.
- **Tooling** — Python scripts for provider catalog maintenance and endpoint health
  sweeps; Node scripts for build/deploy; C++/WASM artifacts built reproducibly.

### Auth and login methods

**Dashboard / admin login** (same page local + cloud):
- API-key/token input: paste `GATEWAY_TOKEN` (default everywhere).
- Local loopback convenience: optional `LOCAL_AUTO_LOGIN=1` trusts `127.0.0.1` so the
  local dashboard opens without a token (off by default when exposed to LAN).
- OAuth/OIDC SSO for cloud and self-hosted: GitHub OAuth, Google OAuth, generic OIDC
  (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`), optional email allowlist
  (`ADMIN_EMAILS`). Callback handled by the gateway (`/auth/callback/:provider`),
  signed HttpOnly session cookie; `SESSION_SECRET` env. No user database needed — an
  allowlisted OAuth identity is admin.
- Cloudflare Access JWT verification supported when `CF_ACCESS_AUD`/`CF_ACCESS_TEAM`
  are set.
- API clients: Bearer gateway token or issued client token; admin endpoints require
  admin scope.

**Provider credentials** (all types, stored as Credential groups):
- **API key**: paste in dashboard, env var (stacked unlimited), or custom header/query/
  basic scheme for unusual endpoints.
- **OAuth login**: built-in provider OAuth configs (authorize/token or device flow, PKCE,
  scopes, refresh). Click "Connect with X" in dashboard; callback at
  `/auth/callback/provider/:id`; token + refresh stored in key store (local `.env`/file
  or cloud KV overlay; never returned in full). Each OAuth account is a pool credential
  with quota/health state, refreshed automatically, supports multiple accounts stacked.
- **Device-code flows** (GitHub/Copilot-style providers): dashboard shows code + link,
  polls token endpoint, adds credential on success.
- **Keyless**: no credential (public free endpoints).
- **Custom OAuth providers**: users can add authorize/token/device endpoints + scopes
  for their own custom endpoint from the dashboard or env JSON.
- OAuth client IDs/secrets come from env (`<PROVIDER>_OAUTH_CLIENT_ID`,
  `<PROVIDER>_OAUTH_CLIENT_SECRET`) or are operator-supplied in dashboard overrides where
  the provider supports public PKCE clients.

### Testing

- Unit tests with a local fake provider server (no network): classification of tagged,
  priced, untagged-free, untagged-paid, 429, 401; router failover key -> group -> provider;
  quota exhaustion hides model; tier filter; Anthropic/Gemini translation; streaming;
  admin key save local (.env) vs cloud (KV override) and masking; dashboard HTML serves
  at `/` and `/app` without leaking secrets; OAuth token refresh + expiry handling with
  a fake OAuth server; auth allowlist/cookie flow; custom endpoint add + use; unlimited
  stacked keys failover; Python prober and Node/C++/Python client smoke tests.
- Existing `scripts/setup.mjs --check --smoke` updated to new module list.
- Manual `npm run serve` + curl + dashboard smoke checks against fake upstream.

### Audit of the current gateway (what it already has vs what is missing)

The deployed old gateway is not missing agent code entirely; `src/agent.js` and
`src/websearch.js` already contain a working skeleton, <code>POST /v1/agent/run</code>,
<code>runGatewayAgentLoop</code> (correct <code>assistant.tool_calls</code> ->
<code>role: tool</code> flow, max 6 steps, tool traces/checkpoints), a <code>websearch</code>
and <code>web_fetch</code> built-in tool, and a UTC date line in the prompt. The gaps
that explain stale/hallucinated news answers:

- **Search sources are wrong for news and fragile.** Keyless only: DuckDuckGo instant
  answer + Lite scraping, Bing HTML scraping, GitHub repository search, and SearXNG
  (env or discovered public instances). No Tavily/Brave/Exa/Perplexity/Serper; no
  search env keys in `.env.example`.
- **No freshness metadata or filter.** `webSearch` returns only
  `{title, url, snippet, source}` (no published date, no `retrievedAt`, no
  `freshness`/`time_range`/news vertical); ranking is BM25 over snippets. Stale pages
  can outrank fresh ones and the model cannot see dates.
- **Date line is date-only UTC at run start.** `Current date: YYYY-MM-DD`; no time or
  timezone, not refreshed across long runs; resumed checkpoints keep the old prompt.
- **No grounding gate.** If the model answers current-events text-only without calling
  `websearch`, the loop accepts it. No mandatory-tool retry/check.
- **Citations are stripped by default.** `conciseReply` removes Sources/References
  sections unless the user asks, and the prompt says not to append source links —
  opposite of Hermes' verifiable answers.
- **Model can change mid-run.** Each step routes through the `agent` group; sticky pin
  is per session when healthy, but there is no per-run model lock, tool-capability flag
  or agent eval score; the router only skips a known non-tool model after an explicit
  unsupported error.
- **Extraction is weak on modern pages.** Render offload / Crawl4AI / Jina only when
  configured (no default Jina URL); raw HTTP fallback strips tags into 10k chars (no
  head+tail, no saved full text), so JS-heavy news pages fail or return nav junk.
- **Cloudflare budgets.** Many keyless backends × query variants run per search, plus
  extraction fallbacks and provider retries; free-plan Worker subrequest limits can be
  consumed silently, yielding empty results that the model papers over.
- **No clarify tool** inside the loop (separate `/v1/agent/plan` only); **no agent
  evals** measuring tool-call rate, freshness, citation validity, hallucination,
  refusal.

Fix list: keyed search provider with freshness/news param + dated results; date+time+
timezone refreshed on context rebuild; mandatory search check for current-facts
questions and retry with forced `tool_choice`; keep source URLs; sticky model per run
plus tool-capability/agent evals; clean markdown extraction with head+tail budget;
subrequest budget per run; clarify tool. The rebuild keeps a small Agent mode with
these rules; the old 2,200-line agent/SOUL/pipeline machinery is still dropped.

### Migration / rollout

- Build on branch in the cloned repo; do not deploy or push until approval.
- Ship `providers.json` with all current providers (appendix list) and base URLs; keys via
  existing env names (e.g. `GROQ_KEYS`, `GEMINI_KEYS`) mapped into default `free` groups,
  optional `_PAID_KEYS` groups, `<PROVIDER>_BASE_URL` overrides.
- Old deployment stays live until new core passes tests and a smoke check.

## What is left to the builder

Exact probe-safe group list per provider, env var naming decisions per provider, and the
initial seed catalog (which providers/models to include in the first rollout).

---

## Appendix — seed provider catalog (from current gateway; verified live by probes, override base URL via env)

| id | label | protocol | baseUrl | key env | base URL env override |
|---|---|---|---|---|---|
| workers_ai | Cloudflare Workers AI (Built-in) | workers-ai | - | - | - |
| workers_ai_image | Cloudflare Workers AI Image (FLUX) | workers-ai-image | - | - | - |
| groq | Groq | openai | https://api.groq.com/openai/v1 | GROQ_KEYS | GROQ_BASE_URL |
| gemini | Google Gemini | gemini | https://generativelanguage.googleapis.com/v1beta | GEMINI_KEYS | GEMINI_BASE_URL |
| gemini_image | Google Gemini Image | gemini-image | https://generativelanguage.googleapis.com/v1beta | GEMINI_KEYS | GEMINI_IMAGE_BASE_URL |
| gemini_video | Google Gemini Omni/Video | gemini-video | https://generativelanguage.googleapis.com/v1beta | GEMINI_KEYS | GEMINI_VIDEO_BASE_URL |
| openrouter | OpenRouter (:free pool) | openai | https://openrouter.ai/api/v1 | OPENROUTER_KEYS | OPENROUTER_BASE_URL |
| nvidia | NVIDIA NIM | openai | https://integrate.api.nvidia.com/v1 | NVIDIA_KEYS | NVIDIA_BASE_URL |
| mistral | Mistral / Codestral | openai | https://api.mistral.ai/v1 | MISTRAL_KEYS | MISTRAL_BASE_URL |
| github | GitHub Models | openai | https://models.github.ai/inference | GITHUB_KEYS | GITHUB_BASE_URL |
| cohere | Cohere (OpenAI compat) | openai | https://api.cohere.com/compatibility/v1 | COHERE_KEYS | COHERE_BASE_URL |
| xkiro | Xkiro (:free pool) | openai | https://api.xkiro.com/v1 | XKIRO_KEYS | XKIRO_BASE_URL |
| freemodel | Freemodel.in | openai | https://freemodel.in/v1 | FREEMODEL_KEYS | FREEMODEL_BASE_URL |
| opencode | OpenCode Zen (free pool) | openai | https://opencode.ai/inference/openai/v1 | OPENCODE_KEYS | OPENCODE_BASE_URL |
| kilo | Kilo Gateway (free pool, keyless) | openai | https://api.kilo.ai/api/gateway | KILO_KEYS | KILO_BASE_URL |
| anyapi | Anyapi.ai | openai | https://api.anyapi.ai/v1 | ANYAPI_KEYS | ANYAPI_BASE_URL |
| puter | Puter.js (User-Pays AI) | puter | https://api.puter.com | PUTER_TOKENS | PUTER_BASE_URL |
| pollinations_text | Pollinations Text (Keyless) | openai | https://text.pollinations.ai/openai | - | POLLINATIONS_TEXT_BASE_URL |
| pollinations_image | Pollinations Image (Keyless + keyed) | pollinations-image | https://image.pollinations.ai | POLLINATIONS_KEYS | POLLINATIONS_IMAGE_BASE_URL |
| aihorde_image | AI Horde (free community queue) | aihorde-image | https://aihorde.net/api/v2 | AIHORDE_KEY | AIHORDE_IMAGE_BASE_URL |
| workers_ai_embed | Cloudflare Workers AI Embeddings | workers-ai-embed | - | - | - |
| gemini_embed | Google Gemini Embeddings | gemini-embed | https://generativelanguage.googleapis.com/v1beta | GEMINI_KEYS | GEMINI_EMBED_BASE_URL |
| groq_audio | Groq Whisper Audio | groq-audio | https://api.groq.com/openai/v1 | GROQ_KEYS | GROQ_AUDIO_BASE_URL |
| workers_ai_audio | Cloudflare Workers AI Whisper | workers-ai-audio | - | - | - |
| workers_ai_tts | Cloudflare Workers AI TTS (Aura) | workers-ai-tts | - | - | - |
| groq_tts | Groq TTS (Orpheus) | groq-tts | https://api.groq.com/openai/v1 | GROQ_KEYS | GROQ_TTS_BASE_URL |
| gemini_tts | Google Gemini TTS | gemini-tts | https://generativelanguage.googleapis.com/v1beta | GEMINI_KEYS | GEMINI_TTS_BASE_URL |
| sealion | SEA-LION (AI Singapore) | openai | https://api.sea-lion.ai/v1 | SEALION_KEYS | SEALION_BASE_URL |
| cerebras | Cerebras Inference | openai | https://api.cerebras.ai/v1 | CEREBRAS_KEYS | CEREBRAS_BASE_URL |
| sambanova | SambaNova Cloud | openai | https://api.sambanova.ai/v1 | SAMBANOVA_KEYS | SAMBANOVA_BASE_URL |
| together | Together AI | openai | https://api.together.xyz/v1 | TOGETHER_KEYS | TOGETHER_BASE_URL |
| hyperbolic | Hyperbolic | openai | https://api.hyperbolic.xyz/v1 | HYPERBOLIC_KEYS | HYPERBOLIC_BASE_URL |
| huggingface | HuggingFace Inference Router | openai | https://router.huggingface.co/v1 | HF_KEYS | HUGGINGFACE_BASE_URL |
| zai | Z.ai (GLM Free) | openai | https://api.z.ai/api/paas/v4 | ZAI_KEYS | ZAI_BASE_URL |
| ovh | OVH AI Endpoints (Free Key) | openai | https://oai.endpoints.kepler.ai.cloud.ovh.net/v1 | OVH_KEYS | OVH_BASE_URL |
| siliconflow | SiliconFlow (Free Tier) | openai | https://api.siliconflow.com/v1 | SILICONFLOW_KEYS | SILICONFLOW_BASE_URL |
| ollama | Ollama Cloud (Free Tier) | openai | https://ollama.com/v1 | OLLAMA_KEYS | OLLAMA_BASE_URL |
| modelscope | ModelScope Inference (Free Tier) | openai | https://api-inference.modelscope.cn/v1 | MODELSCOPE_KEYS | MODELSCOPE_BASE_URL |
| zhipu | Zhipu AI (GLM Flash Free) | openai | https://open.bigmodel.cn/api/paas/v4 | ZHIPU_KEYS | ZHIPU_BASE_URL |
| reka | Reka AI (Free Tier) | openai | https://api.reka.ai/v1 | REKA_KEYS | REKA_BASE_URL |
| typhoon | OpenTyphoon (Research Free) | openai | https://api.opentyphoon.ai/v1 | TYPHOON_KEYS | TYPHOON_BASE_URL |
| iteracompute | IteraCompute (30M/mo Free) | openai | https://api.iteracompute.com/v1 | ITERACOMPUTE_KEYS | ITERACOMPUTE_BASE_URL |
| llm7 | LLM7.io (Free Tier) | openai | https://api.llm7.io/v1 | LLM7_KEYS | LLM7_BASE_URL |
| llmkiwi | LLM.kiwi (Free Plan: auto/hrllm) | openai | https://api.llm.kiwi/v1 | LLMKIWI_KEYS | LLMKIWI_BASE_URL |
| freeinference | FreeInference (Free Research) | openai | https://freeinference.org/v1 | FREEINFERENCE_KEYS | FREEINFERENCE_BASE_URL |
| routeway | Routeway (:free pool) | openai | https://api.routeway.ai/v1 | ROUTEWAY_KEYS | ROUTEWAY_BASE_URL |
| bazaarlink | BazaarLink (:free pool) | openai | https://bazaarlink.ai/api/v1 | BAZAARLINK_KEYS | BAZAARLINK_BASE_URL |
| orcarouter | OrcaRouter (:free pool) | openai | https://api.orcarouter.ai/v1 | ORCAROUTER_KEYS | ORCAROUTER_BASE_URL |
| unorouter | UnoRouter (Free Tier) | openai | https://api.unorouter.com/v1 | UNOROUTER_KEYS | UNOROUTER_BASE_URL |
| navy | NavyAI (Free Tier) | openai | https://api.navy/v1 | NAVY_KEYS | NAVY_BASE_URL |
| nara | NaraRouter (Free Tier) | openai | https://router.bynara.id/v1 | NARA_KEYS | NARA_BASE_URL |
| ainative | AINative Studio (Free Tier) | openai | https://api.ainative.studio/api/v1 | AINATIVE_KEYS | AINATIVE_BASE_URL |
| aion | Aion Labs (Free Tier) | openai | https://api.aionlabs.ai/v1 | AION_KEYS | AION_BASE_URL |
| longcat | LongCat AI (Free Tier) | openai | https://api.longcat.chat/openai/v1 | LONGCAT_KEYS | LONGCAT_BASE_URL |
| moondream | Moondream Vision ($5/mo Free) | openai | https://api.moondream.ai/v1 | MOONDREAM_KEYS | MOONDREAM_BASE_URL |
| qianfan | Baidu Qianfan (Free Tier) | openai | https://qianfan.baidubce.com/v2 | QIANFAN_KEYS | QIANFAN_BASE_URL |
| volcengine | Volcengine Ark (Free Tier) | openai | https://ark.cn-beijing.volces.com/api/v3 | VOLCENGINE_KEYS | VOLCENGINE_BASE_URL |
| xfyun | iFlytek Spark (Free Tier) | openai | https://spark-api-open.xf-yun.com/v1 | XFYUN_KEYS | XFYUN_BASE_URL |
| logfare | Logfare AI (Free Tier) | openai | https://logfare.ai/v1 | LOGFARE_KEYS | LOGFARE_BASE_URL |
| simplellm | SimpleLLM (Free Tier) | openai | https://api.simplellm.eu/v1 | SIMPLELLM_KEYS | SIMPLELLM_BASE_URL |
| airforce | Airforce API (Free Tier) | openai | https://api.airforce/v1 | AIRFORCE_KEYS | AIRFORCE_BASE_URL |
| requesty | Requesty (:free pool) | openai | https://router.requesty.ai/v1 | REQUESTY_KEYS | REQUESTY_BASE_URL |
