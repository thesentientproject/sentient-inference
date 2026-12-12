# Configuration Templates

Sanitized, ready-to-copy configuration for self-hosting the Sentient Gateway. Every value here is a
placeholder — no account IDs, tokens, or keys are included.

| File | Use it for |
|---|---|
| [`.env.example`](.env.example) | Environment variables for the gateway (Cloudflare deploy, Node server, Docker) |
| [`wrangler.toml.example`](wrangler.toml.example) | Cloudflare Workers bindings: KV, optional D1, Workers AI, cron trigger |
| [`render.yaml.example`](render.yaml.example) | Optional Render companion service for probe offload |
| [`docker-compose.yml`](docker-compose.yml) | Self-hosted Docker stack |

## Quick start — Cloudflare Workers

```bash
cp config/.env.example .env          # fill in your own values
cp config/wrangler.toml.example wrangler.toml
# replace REPLACE_WITH_YOUR_KV_NAMESPACE_ID (create one with: npx wrangler kv namespace create GATEWAY_KV)
npx wrangler deploy
```

Then set the secrets that must never live in git:

```bash
npx wrangler secret put GATEWAY_TOKEN
npx wrangler secret put GROQ_KEYS
# ...repeat for each provider key you use
```

## Quick start — Docker

```bash
cp config/.env.example .env
docker compose -f config/docker-compose.yml up -d --build
```

> `docker-compose.yml` builds from the repository root. Copy it there, or run it with
> `-f config/docker-compose.yml` from the root as shown above.

## Environment variables

| Group | Variables |
|---|---|
| Cloudflare | `CF_ACCOUNT_ID`, `CF_EMAIL`, `CF_API_TOKEN`, `CF_GLOBAL_API_KEY`, `CF_KV_NAMESPACE_ID` |
| Gateway | `GATEWAY_TOKEN`, `NOVE_GATEWAY_TOKEN` |
| Providers | `GROQ_KEYS`, `GEMINI_KEYS`, `OPENROUTER_KEYS`, `NVIDIA_KEYS`, `MISTRAL_KEYS`, `GITHUB_KEYS`, `COHERE_KEYS`, `XKIRO_KEYS`, `FREEMODEL_KEYS`, `ANYAPI_KEYS` |
| Puter.js | `PUTER_TOKENS` |

Provider keys accept comma-separated values; multiple keys are load-balanced with failover.

## Security

- Never commit a filled-in `.env`, `wrangler.toml`, or `docker-compose.yml` with real values.
- Prefer `wrangler secret put` (Workers) or your host's secret manager over plain environment files.
- Rotate any key that has ever been committed to git history.

See [`../gateway/README.md`](../gateway/README.md) for the full deployment matrix and
[`../gateway/SECURITY.md`](../gateway/SECURITY.md) for reporting vulnerabilities.
