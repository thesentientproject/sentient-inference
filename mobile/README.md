# Sentient Mobile

Expo / React Native client for the Sentient Gateway. It talks to any OpenAI-compatible gateway
endpoint, including the Cloudflare Worker deployment.

## Compatibility with the Cloudflare gateway

The app uses the same public API surface as the gateway:

| Feature | Endpoint |
|---|---|
| Chat streaming | `POST /v1/chat/completions` (SSE) |
| Model list | `GET /v1/models` |
| Skills | `GET /v1/skills?all=true` |
| Remote MCP | `/v1/admin/mcp*` |
| Soul runs / approvals | `/v1/soul*` |
| Telemetry / watchdog | `/v1/admin/*` |

Authenticate with your gateway token as a `Bearer` token.

## Point it at your gateway

The default is the project's Cloudflare Worker. To use your own deployment, either:

1. Enter the URL on the login screen (**Cloudflare Live** preset), or
2. Set an environment variable before starting Expo:

```bash
EXPO_PUBLIC_GATEWAY_URL="https://your-worker.your-subdomain.workers.dev" pnpm start
```

`EXPO_PUBLIC_GATEWAY_URL` is read at build time and falls back to the default worker when unset or
invalid.

## Run locally

```bash
pnpm install
pnpm start        # Expo dev server
pnpm android      # Android
pnpm ios          # iOS (macOS only)
```

## Build

Native projects are generated with Expo Prebuild. The root GitHub workflow
(`.github/workflows/mobile-build-android.yml`) runs:

```bash
CI=1 pnpm exec expo prebuild --platform android --non-interactive --no-install
cd android && ./gradlew assembleRelease
```

## Notes

- The app is branded **Sentinel AI** in `app.json` (Android package `com.sentient.soul.rn`).
- Bluetooth and terminal features use native modules under `native-android/`.
- No secrets are stored in this repository; the gateway token is entered at runtime.
