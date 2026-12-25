# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **Sentient Gateway**, please do **not** open a public GitHub issue containing sensitive details or exploit payloads.

Instead, open a [GitHub Security Advisory](https://github.com/thesentientproject/sentient-inference/security/advisories/new) on this repository with:
- A clear description of the vulnerability and affected files or endpoints
- Minimal reproduction steps
- Any suggested remediation

We aim to acknowledge reports within 48 hours and publish fixes promptly.

## Built-In Safety Guarantees

- **Strict Secret Hygiene**: Public releases are built through `scripts/prepare-github.mjs`, which enforces regex and literal-secret scanning across all tracked source files before any public push is permitted.
- **100% Free-Only Routing**: `FREE_ONLY_PRINCIPLE` blocks paid-only endpoints and unsubscribed commercial hubs from accidental billing exposure.
- **Bearer Isolation**: Gateway bearer tokens (`GATEWAY_TOKEN`) and per-user client tokens (`userTokens`) remain strictly separated from upstream provider credentials stored in Cloudflare Worker secrets/KV.
