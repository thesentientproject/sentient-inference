# Phase 2 Migration Guide (Modular TypeScript + D1)

This branch lays the foundation without breaking existing CI (`gateway-ci.yml`) or the 79 unit checks.

## Already Added
- `.github/workflows/gateway-deploy.yml` — automated Wrangler deploy on push to `main` (resolves `ai-gateway-state` KV + `ai-gateway-soul` D1 IDs dynamically, preserves all 16 Worker secrets, runs unit tests before deploy, and smoke-tests `/health`).
- `gateway/migrations/0001_init.sql` — D1 schema for migrating mutable state off KV (`gw_tokens`, `gw_schedules`, `gw_skills`, `gw_memory`, `gw_logs`, `gw_publish_packs`, `gw_rate_buckets`).
- `gateway/src/core/log.js` — structured single-line JSON logger for Cloudflare Workers Logs & Traces.
- `gateway/src/core/auth.js` — request-scoped constant-time auth + header-only token extraction + scoped CORS helper.
- `gateway/src/store/d1.js` — D1 repository helpers (`insertGatewayLog`, `queryRecentLogs`, `checkD1RateLimit`, `pruneOldLogs`).

## Next Safe Incremental Steps
1. **Apply D1 migration** once merged (preserves existing `soul_*` tables):
   ```bash
   cd gateway
   npx wrangler d1 execute ai-gateway-soul --remote --file=migrations/0001_init.sql
   ```
2. **Adopt `wrangler types` + Hono + Zod + TypeScript**:
   - Add `devDependencies`: `typescript`, `wrangler`, `vitest`, `@cloudflare/vitest-pool-workers`
   - Add runtime `dependencies`: `hono`, `zod`
   - Split `src/worker.js` (4,252 L) into `src/routes/{openai,anthropic,responses,media,agent,mcp,memory,admin}.ts`.
3. **Move high-write KV keys onto D1**:
   - Dual-write `logs:v1` -> `gw_logs`, `tokens:v1` -> `gw_tokens`, `schedules:v1` -> `gw_schedules`, `skills:v1` -> `gw_skills`.
   - Backfill existing live rows, switch reads to D1, then remove `KV_WRITE_CAP = 600` hack from `quota.js`.
4. **Drop dead weight**:
   - Remove orphaned `nove-ai-companion.js`, `nove-ai-config.js`, `nove-ai-README.md`, duplicate `render.yaml` & `wrangler.toml.example`.
   - Retire `scripts/bundle.mjs` & `scripts/deploy-cf.mjs` once `gateway-deploy.yml` has deployed cleanly from `main`.
