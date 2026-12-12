# Sentient AI — Android client (Kotlin)

Native Android client for the Sentient Gateway, written in **Kotlin** with **Jetpack Compose** and
Material 3. It is the same product as the Sentient Operator front end, rebuilt as a first-party
Android app instead of a WebView.

The design rule is simple: **your gateway, not a vendor.** The app has no account system, no
telemetry and no bundled keys. It talks to the URL and token you give it, or directly to a provider
you choose.

## Features

| Area | What you get |
|---|---|
| Chat | Streaming replies over SSE, model picker, stop/regenerate, copy, image input for vision models |
| Connection | Gateway URL + bearer token, one-tap `/v1/status` check, saved locally |
| Providers | Built-in OpenAI, Anthropic, Gemini, Groq, Mistral, DeepSeek, Ollama and the Sentient Gateway; add custom OpenAI-compatible providers |
| Generation | Temperature, max tokens, system prompt, personality voice, streaming and memory toggles |
| Memory | Durable facts injected into the system prompt; add, forget, clear |
| Voice | Dictation through the Android speech recognizer, spoken replies through Text-to-Speech |
| Activity | Local request log with timestamps |
| Start screen | Branded loading page (swap in the uploaded artwork) |

## Protocol

The app speaks three wire protocols directly:

| Protocol | Chat endpoint | Auth |
|---|---|---|
| OpenAI-compatible (incl. the Sentient Gateway) | `POST /v1/chat/completions` | `Authorization: Bearer <key>` |
| Anthropic | `POST /v1/messages` | `x-api-key` + `anthropic-version` |
| Google Gemini | `POST /v1beta/models/{model}:streamGenerateContent` | `?key=` |

Models come from `GET /v1/models`, `GET /v1/models` (Anthropic) or `GET /v1beta/models` (Gemini).
The gateway connection check uses `GET /v1/status`.

Nothing is compiled into the APK. The default gateway URL is a placeholder deployment, and the
token is empty until the user enters one.

## Privacy

Everything the user types stays on the device: connection settings, provider keys, conversation
text, memory facts and the activity log live in the app's private `SharedPreferences`. Requests go
only to the configured gateway or provider. Speech recognition is delegated to the Android speech
recognizer, and spoken replies are rendered by the installed TTS engine.

## Build

Requirements: **JDK 17** and **Android SDK 35** (platform + build-tools). A Gradle 8.9 wrapper is
included.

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

`.github/workflows/android-build-apk.yml` builds the debug APK on pushes that touch `android/**`
and uploads `sentient-android-debug` as a workflow artifact.

## Layout

```text
app/src/main/java/com/sentient/operator/
├── MainActivity.kt          # splash install, theme, app root
├── data/
│   ├── Models.kt            # settings, messages, providers, personality
│   ├── ProviderCatalog.kt   # built-in provider catalogue
│   └── Store.kt             # SharedPreferences persistence
├── network/ChatClient.kt    # OkHttp client, SSE streaming, model fetch
├── ui/
│   ├── AppRoot.kt           # drawer, top bar, screen routing
│   ├── AppViewModel.kt      # app state and request orchestration
│   ├── LoadingScreen.kt     # start / loading page
│   ├── components/          # shared cards, fields, image reader
│   ├── screens/             # Chat, Connection, Providers, Generation, Voice, Memory, Activity, About
│   └── theme/Theme.kt       # purple/teal Material 3 palette
└── voice/                   # SpeechRecognizer + TextToSpeech wrappers
```

## Branding assets

The launcher icon and the in-app start page currently use placeholder vectors:

- `app/src/main/res/drawable/ic_splash_logo.xml` — system splash icon
- `app/src/main/res/drawable/ic_launcher_foreground.xml` — adaptive icon foreground
- `app/src/main/res/drawable/ic_launcher_background.xml` — adaptive icon background
- `app/src/main/java/com/sentient/operator/ui/LoadingScreen.kt` — Compose loading page

When the final logo and start artwork arrive, they replace these placeholders: drop the images into
`res/drawable/` and point the adaptive icon, the splash icon and `LoadingScreen` at them.

## Permissions

- `INTERNET`
- `RECORD_AUDIO` (dictation)
- `POST_NOTIFICATIONS` (reserved for future background jobs)

Application ID `com.sentient.operator` · min SDK 26 · target SDK 35 · label **Sentient AI**.
