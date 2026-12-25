# Sentient Inference

A clean, small multi-provider AI routing gateway. It routes OpenAI-compatible and Anthropic-compatible chat requests across providers with a Free/Paid model catalog, credential groups with stacked-key failover, protocol adapters (OpenAI, Anthropic, Gemini upstreams), admin APIs, and a minimal built-in Command Center.

It is the reusable inference engine. Chat, agents, memory, research, local tools, web and Android experiences belong to the companion project.

## What it does

- **One API surface**: `POST /v1/chat/completions` (OpenAI format) and `POST /v1/messages` (Anthropic format). Upstream providers can speak OpenAI, Anthropic, or Gemini; requests, responses, and SSE streams are translated.
- **Free / Paid catalog**: models are classified by provider tags, pricing metadata, or a real 1-token probe (`200` without cost = free, `402/403` or non-zero cost = paid), and can be overridden manually. Paid routing is off unless `ENABLE_PAID=1`.
- **Credential groups and failover**: every provider has one or more groups (typically `free` / `paid`) with env-var-backed keys. Keys are tried least-used first; `429` cools a key down using `Retry-After`, `401/402/403` exhausts it, and the router fails over key -> group -> provider -> optional same-tier model.
- **Seeded provider catalog**: `providers.json` ships 49 chat providers and 51 seed models (Groq, Gemini, OpenRouter, NVIDIA, Mistral, GitHub, Cerebras, Together, Anthropic, and more). `src/core/providers-seed.js` is generated from it.
- **Custom endpoints**: add any OpenAI/Anthropic/Gemini-compatible endpoint at runtime (https required on Workers unless `ALLOW_INSECURE_CUSTOM=1`).
- **Minimal Command Center**: served by the gateway at `/` (browser) and `/app`; the admin token lives only in `sessionStorage`.
- **Same runtime everywhere**: Cloudflare Workers, local Node, Docker, Render, Raspberry Pi and Termux.

## Quick start

```bash
cd gateway
npm run setup      # creates .env with a generated GATEWAY_TOKEN and verifies the bundle
npm run serve      # http://127.0.0.1:8787/
```

Open `http://127.0.0.1:8787/`, log in with `GATEWAY_TOKEN` from `gateway/.env`, then add provider keys or a custom endpoint in the Command Center. Local key saves are written back to `gateway/.env` and hot-reloaded.

One file is all you need: `gateway/.env` (created from `.env.example` by `npm run setup`). Every seeded provider has a ready-made plug line in it — paste comma-separated keys (or JSON arrays) into the slots you use, and stack extra keys with `_2`, `_3`, ...:

```env
GATEWAY_TOKEN=gw_...
GROQ_KEYS=key1,key2
GROQ_KEYS_2=key3
GEMINI_KEYS=key1
GEMINI_PAID_KEYS=key2
OPENROUTER_KEYS=key1
ANTHROPIC_KEYS=key1
```

`gateway/.env.example` is generated from `gateway/providers.json` and contains a slot for every credential group (currently 49 providers, 95 key slots plus keyless Pollinations), comments for each provider's base URL override, and a `CUSTOM_PROVIDERS_JSON` slot for arbitrary OpenAI/Anthropic/Gemini-compatible endpoints. Fill only the plugs you have keys for — no code changes needed.

- Local/Node/Termux: `npm run serve` reads `gateway/.env`.
- Docker: `docker compose up -d --build` passes `gateway/.env` into the container.
- Cloudflare Workers: `npm run deploy:cf` reads `gateway/.env` and syncs all filled provider slots as Worker secrets automatically.
- Render: paste the same env lines into the Render service environment (the free filesystem is ephemeral, so `.env` is not persisted there).

## API

All `/v1/*` endpoints except discovery/auth require `Authorization: Bearer $GATEWAY_TOKEN` (or `X-API-Key`). `GET /` returns JSON health for non-browser clients and the Command Center HTML when `Accept: text/html`; `GET /app` always returns the HTML; `GET /health` returns JSON health.

| Endpoint | Purpose |
|---|---|
| `GET /v1/models?tier=free\|paid` | Visible model list (free models preferred when ids collide) |
| `GET /v1/models/:id` | Model detail; accepts `provider/model` for a specific provider |
| `POST /v1/chat/completions` | OpenAI-compatible chat (streaming supported) |
| `POST /v1/messages` | Anthropic Messages-compatible chat (streaming supported) |
| `POST /auth/token` | Validate the admin token for the Command Center |
| `GET /auth/me` | Auth/runtime mode check |
| `GET /openapi.json` | OpenAPI 3.1 description of the public and admin API |
| `GET /v1/status` | Compact status summary (models, keys, routing) |

### Chat example

```bash
curl http://127.0.0.1:8787/v1/chat/completions \
  -H "Authorization: Bearer $GATEWAY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"model":"auto","messages":[{"role":"user","content":"Hello"}]}'
```

Model resolution:

- bare model id, or qualified `provider/model` to force a provider
- `auto` picks the best visible free model; `free` / `paid` pick by tier
- aliases configured in routing (e.g. `fast` -> `groq/llama-...` or `{"tier":"free"}`)
- a request can also pass `"tier":"free"` / `"tier":"paid"`; conflicting tiers return `400 tier_conflict`

Response headers include `X-Sentient-Provider`, `X-Sentient-Model`, `X-Sentient-Group`, `X-Sentient-Key-Index`, `X-Sentient-Latency-Ms`; fallback swaps add `X-Sentient-Swapped-From`.

Paid behavior: with `ENABLE_PAID=0`, paid models are hidden and requests return `403 paid_disabled`. With paid enabled and `PAID_TOKEN` set, paid requests must present that token (sent as `X-Paid-Token`, or as the Bearer token). Free requests still use `GATEWAY_TOKEN`.

### Admin API

Requires `Authorization: Bearer $GATEWAY_TOKEN`. Secrets are never returned unmasked.

| Endpoint | Purpose |
|---|---|
| `GET /v1/admin/overview` | Provider/model/key counts and routing snapshot |
| `GET /v1/admin/providers` | Providers and group health (masked) |
| `PUT /v1/admin/providers` | Update a provider, or add/update a custom endpoint (`{id,label,protocol,baseUrl,groups,models,headers,timeoutMs,enabled}`) |
| `GET /v1/admin/groups` | Credential groups with runtime quota/usage |
| `PUT /v1/admin/groups` | Update a group (`{provider,group,env,allowedTiers,quotaLimit,rpmLimit,tpmLimit}`) |
| `GET /v1/admin/keys` | Masked key list, state, and monthly/daily usage |
| `PUT /v1/admin/keys` | Replace keys for a group (`{provider,group,keys}` or `{env,keys}`) |
| `DELETE /v1/admin/keys/:provider/:group` | Clear keys for a group |
| `GET /v1/admin/catalog` | Full catalog with classification and hidden reasons (`?tier=`) |
| `PUT /v1/admin/catalog/:provider/:model` | Manual override (`tier`, `enabled`, `context`, `capabilities`, `price`) |
| `POST /v1/admin/discover` | Query provider `/models` endpoints and merge discovered models |
| `POST /v1/admin/classify` | Probe untagged models (`{provider?, force?}`) |
| `GET/PUT /v1/admin/routing` | Aliases, provider order, `enablePaid`, `autoFallback`, `paidToken`, `probeTtlMs` |
| `GET /v1/admin/quota` | Group/key usage, cooldowns, hidden models |
| `POST /v1/admin/reset-state` | Clear cooldowns, exhaustion, and runtime usage counters |
| `POST /v1/admin/reset-overrides` | Clear dashboard overrides, custom endpoints, catalog and key overrides |
| `GET /v1/admin/settings` | Safe runtime settings (no secrets) |

Key storage differs by runtime:

- **Local Node / Docker / Render / Termux**: saving keys writes the env var into `gateway/.env` (atomic update, mode `600`) and updates the live env object.
- **Cloudflare Workers**: the Worker cannot mutate bindings, so saving keys stores a KV override (`sentient:v1:keys`). Clearing the override falls back to the Worker env secret.

## Deployment

### Cloudflare Workers

```bash
cd gateway
npm run deploy:cf   # reads .env / env vars, no wrangler binary needed (works on Termux/arm64)
```

The deployer creates/reuses the `ai-gateway-state` KV namespace, uploads all `src/**/*.js` modules, and syncs known env values/secrets. Alternatively use Wrangler from `wrangler.toml.example`.

### Docker

```bash
cd gateway
npm run setup
docker compose up -d --build
```

State persists in the `sentient_data` volume (`/data`). `.env` is optional; if absent a token is generated into the volume.

### Render

The root `render.yaml` (and `gateway/render.yaml` for a standalone gateway checkout) runs `node render/server.mjs`, which is the same Node runtime binding to `0.0.0.0:$PORT` with `/health` for checks. Set `GATEWAY_TOKEN` in the Render dashboard. Render's free filesystem is ephemeral; use Workers, Docker, or a persistent Node host for durable state.

### Linux, macOS, Windows, Termux

```bash
cd gateway
npm run setup && npm run serve
# optional: HOST=0.0.0.0 PORT=8787 npm run serve
```

Per-platform service templates live in `gateway/deploy/` (systemd, launchd, Windows Task Scheduler, Termux:Boot).

## Development

```bash
cd gateway
npm run test:unit              # core tests with a fake upstream HTTP server, no network
node scripts/setup.mjs --check # syntax + bundle verification
node scripts/setup.mjs --smoke # boot local server and verify HTTP surface
npm run bundle                 # single-file bundle at .deploy/worker-bundled.js
```

When editing providers, update `providers.json` then run `npm run sync-providers` to regenerate `src/core/providers-seed.js`. When editing `command-center/index.html`, run `npm run sync-command-center` to regenerate `src/command-center-html.js`. When editing `openapi.json`, run `npm run sync-openapi` to regenerate `src/openapi-json.js` (served at `/openapi.json`).

Core layout:

- `src/core/http.js` — auth, CORS, JSON/error helpers
- `src/core/state.js` — KV state and key override storage
- `src/core/config.js` — seed + env + override + key config merge
- `src/core/keys.js` — key/group state machine, cooldowns, usage, selection
- `src/core/adapters.js` — OpenAI / Anthropic / Gemini request, response, SSE translation
- `src/core/catalog.js` — discovery and Free/Paid classification/probing
- `src/core/router.js` — model resolution, visibility catalog, failover
- `src/core/keystore.js` — local `.env` vs cloud KV key persistence
- `src/worker.js` — HTTP routing and admin API
- `providers.json` — seeded provider and model catalog
- `openapi.json` — OpenAPI 3.1 description of the HTTP API
- `command-center/index.html` — minimal Command Center UI

## Notes and limits

- Quota counters are best-effort per isolate and reset with the usage window; upstream rate-limit headers are authoritative. Hard spend caps belong on the provider side.
- API keys are sent upstream of course; responses and admin APIs mask secrets, and the Command Center never stores the admin token in `localStorage`.
- The single `GATEWAY_TOKEN` guards both client endpoints and admin APIs in this version. Provider OAuth and multi-user keys are future phases.
- Self-updates use GitHub Releases in a companion repo. The doctor bot is admin-gated and single-use approvals; in-process apply/rollback is Node-only (`UPDATE_APPLY=1`, `UPDATE_TARGET`, restart/health commands). Workers deploy through CI/CD, and Android/web updates are user-confirmed. See `../docs/ops/companion-update.md`.

## License

[MIT](../LICENSE)
