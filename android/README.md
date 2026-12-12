# Sentient Android (Kotlin)

Native Android client for the Sentient Gateway, built with **Kotlin + Jetpack Compose** (Material 3).
It is a mobile-first companion for a Cloudflare Worker (or any OpenAI-compatible gateway) and
includes chat, an admin command center, provider-key management, voice I/O and a Bluetooth LE bridge.

## Gateway compatibility

| Feature | Endpoint |
|---|---|
| Streaming chat | `POST /v1/chat/completions` (SSE) |
| Status / telemetry | `GET /v1/status` |
| Models | `GET /v1/models` |
| Providers & keys | `GET/POST /v1/admin/providers`, `POST /v1/admin/keys` |
| Manager controls | `POST /v1/admin/manager`, `/v1/admin/manager/action` |
| Maintenance / watchdog | `POST /v1/admin/maintenance/run`, `POST /v1/admin/watchdog/run` |
| SOUL workflows | `/v1/soul/runs`, `/v1/soul/execute` |
| Bluetooth bridge | `/v1/bridge/register`, `/v1/bridge/poll`, `/v1/bridge/result` |

Auth is a `Bearer` gateway token. The base URL and token are entered in the **Login** tab and stored
in `SharedPreferences`; the default points at the project's Cloudflare Worker. No secrets are
compiled into the APK.

## Build

Requirements: **JDK 17**, **Android SDK 35** (platform + build-tools). A Gradle 8.9 wrapper is included.

```bash
cd android
./gradlew assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

Install on a connected device:

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## CI

`.github/workflows/android-build-apk.yml` builds the debug APK on pushes that touch `android/**` and
uploads it as a workflow artifact.

## Permissions

- `INTERNET`
- `RECORD_AUDIO` (voice input)
- `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE*` (bridge service)
- `BLUETOOTH_SCAN` / `BLUETOOTH_CONNECT` (Android 12+), legacy Bluetooth/location on older versions

## Notes

- Application ID: `com.sentient.soul` · min SDK 26 · target SDK 35 · app label "SOUL Companion".
- Source packages live under `app/src/main/java/com/sentient/soul/`.
