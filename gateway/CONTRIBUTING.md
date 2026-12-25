# Contributing to The Sentient Project (`sentient-gateway`)

Thanks for contributing to **The Sentient Project**!

## Policy: 100% Free-Only Principle
This repository strictly enforces `FREE_ONLY_PRINCIPLE`:
- Only free-tier, zero-credit-card providers and models belong in default routing pools.
- Paid-only hubs or unsubscribed tiers must remain blocked or isolated by `isFreeOnlyBlockedCandidate()`.
- Never commit API keys, tokens, emails, account IDs, or `.secrets.local.json`. Every public push runs `scripts/prepare-github.mjs` to scan for leaked secrets before publishing.

## Local Development Setup

```bash
git clone https://github.com/thesentientproject/sentient-inference.git
cd sentient/gateway
cp .env.example .env
# Add one or more free provider keys (e.g., GROQ_KEYS, GEMINI_KEYS, OPENROUTER_KEYS)

# Bundle the Cloudflare Worker modules
npm run bundle

# Run unit tests
npm run test:unit
```

## Pull Request Checklist
1. Keep module identifiers unique across `src/*.js` (all modules are concatenated cleanly via `scripts/bundle.mjs`).
2. Run `npm run bundle && npm run test:unit` and verify 0 failures.
3. Add or update unit tests in `scripts/test-research-upgrades.mjs` for any router, protocol, or quota change.
4. Keep documentation accurate and links relative or valid.
