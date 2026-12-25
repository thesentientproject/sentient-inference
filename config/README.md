# Configuration Templates

Sanitized, ready-to-copy configuration for self-hosting the Sentient Gateway. Every value here is a
placeholder — no account IDs, tokens, or keys are included.

| File | Use it for |
|---|---|
| [`.env.example`](.env.example) | Environment variables for the gateway — mirror of [`../gateway/.env.example`](../gateway/.env.example) |
| [`wrangler.toml.example`](wrangler.toml.example) | Cloudflare Workers bindings: KV namespace |
| [`render.yaml.example`](render.yaml.example) | Render Blueprint running the gateway directly (`rootDir: gateway`) |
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

## Quick start — Render

Render Blueprints must be named `render.yaml` at the repository root (or supplied explicitly in the
dashboard). The repository root already ships one with `rootDir: gateway`; `gateway/render.yaml`
covers a standalone gateway checkout. Render runs the same Node runtime as local/Docker via
`node render/server.mjs`; set `GATEWAY_TOKEN` in the Render dashboard. Render free instances spin
down on idle and have an ephemeral filesystem, so use Workers, Docker, or a persistent host for
durable state.

## Environment variables

| Group | Variables |
|---|---|
| Cloudflare deploy | `CF_ACCOUNT_ID`, `CF_EMAIL`, `CF_API_TOKEN`, `CF_GLOBAL_API_KEY`, `CF_WORKER_NAME` |
| Gateway | `GATEWAY_TOKEN`, `ENABLE_PAID`, `PAID_TOKEN`, `ALLOWED_ORIGINS`, `PROBE_TTL_MS`, `ALLOW_INSECURE_CUSTOM` |
| Providers | One env var per credential group in `gateway/providers.json`, e.g. `GROQ_KEYS`, `GROQ_PAID_KEYS`, `GEMINI_KEYS`, `OPENROUTER_KEYS`, `NVIDIA_KEYS`, `MISTRAL_KEYS`, `GITHUB_KEYS`, `CEREBRAS_KEYS`, `ANTHROPIC_KEYS`; optional base URL overrides like `GROQ_BASE_URL` |
| Custom providers | `CUSTOM_PROVIDERS_JSON` and whatever group env vars it references |

Provider keys accept comma-separated values or JSON arrays; stack more keys per group with `_2`, `_3`, ... suffixes.

## Security

- Never commit a filled-in `.env`, `wrangler.toml`, or `docker-compose.yml` with real values.
- Prefer `wrangler secret put` (Workers) or your host's secret manager over plain environment files.
- Rotate any key that has ever been committed to git history.

See [`../gateway/README.md`](../gateway/README.md) for the full deployment matrix and
[`../gateway/SECURITY.md`](../gateway/SECURITY.md) for reporting vulnerabilities.
