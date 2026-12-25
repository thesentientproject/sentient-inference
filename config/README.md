# Configuration Templates

Sanitized, ready-to-copy configuration for self-hosting the Sentient Gateway. Every value here is a
placeholder — no account IDs, tokens, or keys are included.

| File | Use it for |
|---|---|
| [`.env.example`](.env.example) | Environment variables for the gateway — mirror of [`../gateway/.env.example`](../gateway/.env.example) |
| [`wrangler.toml.example`](wrangler.toml.example) | Cloudflare Workers bindings: KV, optional D1, Workers AI, cron trigger |
| [`render.yaml.example`](render.yaml.example) | Optional Render companion service for probe offload (`rootDir: gateway`) |
| [`docker-compose.yml`](docker-compose.yml) | Self-hosted Docker stack building from `../gateway` |

The canonical templates for a gateway-only checkout live in [`../gateway/`](../gateway/):
`Dockerfile`, `docker-compose.yml`, `render.yaml`, `.env.example`, `wrangler.toml.example`, and
`wrangler.jsonc.example`.

## Quick start — Cloudflare Workers

```bash
cp gateway/.env.example gateway/.env     # fill in your own values
cd gateway
cp wrangler.toml.example wrangler.toml
# replace REPLACE_WITH_YOUR_KV_NAMESPACE_ID (create one with: npx wrangler kv namespace create GATEWAY_KV)
npx wrangler deploy
```

From a platform where Wrangler binaries are unavailable (for example Android/Termux), use the
pure-Node deployer instead: `npm run deploy:cf`.

Then set the secrets that must never live in git:

```bash
npx wrangler secret put GATEWAY_TOKEN
npx wrangler secret put GROQ_KEYS
# ...repeat for each provider key you use
```

The Worker serves the Command Center at `/` (browser `Accept: text/html`) and `/app`; API clients
still receive JSON health from `/`. Log in with `GATEWAY_TOKEN`; the token is stored in
`sessionStorage` only.

## Quick start — Docker

```bash
cp config/.env.example config/.env
docker compose -f config/docker-compose.yml up -d --build
```

Or use the canonical stack from the gateway folder:

```bash
cd gateway
npm run setup
docker compose up -d --build
```

Compose `env_file` entries are optional (`required: false`, Docker Compose 2.24+), so the stack
starts even before a `.env` file exists (the gateway then generates a token into the data volume;
see `docker compose logs sentient-gateway`). Paths in `config/docker-compose.yml` resolve from the
`config/` directory: build context `../gateway`, optional env files `config/.env` and
`gateway/.env`.

## Quick start — Render (optional companion)

Render Blueprints must be named `render.yaml` at the repository root (or supplied explicitly in the
dashboard). The repository root already ships one with `rootDir: gateway`; `gateway/render.yaml`
covers a standalone gateway checkout. The Render service is the probe/pipeline companion, not the
main gateway: set `GATEWAY_URL`, `GATEWAY_TOKEN`, and matching `RENDER_SHARED_SECRET` in Render and
the Worker. Render free instances spin down on idle and have an ephemeral filesystem.

## Environment variables

| Group | Variables |
|---|---|
| Cloudflare | `CF_ACCOUNT_ID`, `CF_EMAIL`, `CF_API_TOKEN`, `CF_GLOBAL_API_KEY`, `CF_KV_NAMESPACE_ID` |
| Gateway | `GATEWAY_TOKEN`, `NOVE_GATEWAY_TOKEN` |
| Providers | `GROQ_KEYS`, `GEMINI_KEYS`, `OPENROUTER_KEYS`, `NVIDIA_KEYS`, `MISTRAL_KEYS`, `GITHUB_KEYS`, `COHERE_KEYS`, `XKIRO_KEYS`, `FREEMODEL_KEYS`, `OPENCODE_KEYS`, `KILO_KEYS`, `POLLINATIONS_KEYS`, `ANYAPI_KEYS` |
| Puter.js | `PUTER_TOKENS` |
| Web search | `TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, `SERPER_API_KEY`, `EXA_API_KEY`, `SEARXNG_URL`, `JINA_READER_URL`, `CRAWL4AI_URL` |

Provider keys accept comma-separated values; multiple keys are load-balanced with failover.

## Security

- Never commit a filled-in `.env`, `wrangler.toml`, or `docker-compose.yml` with real values.
- Prefer `wrangler secret put` (Workers) or your host's secret manager over plain environment files.
- Rotate any key that has ever been committed to git history.

See [`../gateway/README.md`](../gateway/README.md) for the full deployment matrix and
[`../gateway/SECURITY.md`](../gateway/SECURITY.md) for reporting vulnerabilities.
