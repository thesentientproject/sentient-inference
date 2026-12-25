# Companion updates: GitHub Releases + doctor bot

Status: implemented in this repository for the gateway, doctor bot, CLI, and
apply engine. The Android APK and static web app live in the separate companion
repository and consume the manifest/CLI contract below.

## Release source of truth

The separate companion repository publishes GitHub Releases. Each release must
contain:

- `update-manifest.json` — the machine-readable manifest (schema below).
- Platform artifacts: Android APK/AAB, web bundle, self-hosted gateway archive.
- Published SHA-256 checksums for every artifact (in the manifest; optionally a
  `SHA256SUMS` file).

The gateway never pulls from a git branch. It reads `/repos/{owner}/{repo}/releases/latest`, fetches the manifest asset, selects the platform/arch entry, and verifies the artifact SHA-256 before any apply.

### Manifest schema

```json
{
  "schemaVersion": 1,
  "repo": "owner/companion",
  "tag": "v1.2.0",
  "publishedAt": "2026-12-25T00:00:00Z",
  "minVersion": "1.1.0",
  "platforms": [
    {
      "id": "android",
      "arch": "arm64",
      "version": "1.2.0",
      "url": "https://github.com/owner/companion/releases/download/v1.2.0/app-release.apk",
      "sha256": "<64 hex chars>",
      "size": 12345,
      "notes": "Fixed session restore."
    },
    {
      "id": "web",
      "arch": "any",
      "version": "1.2.0",
      "url": "https://github.com/owner/companion/releases/download/v1.2.0/web.tar.gz",
      "sha256": "<64 hex chars>",
      "size": 67890,
      "notes": "Static web build."
    },
    {
      "id": "gateway",
      "arch": "any",
      "version": "1.2.0",
      "url": "https://github.com/owner/companion/releases/download/v1.2.0/gateway.tar.gz",
      "sha256": "<64 hex chars>",
      "size": 456789,
      "notes": "Self-hosted gateway."
    }
  ]
}
```

Rules: `schemaVersion` 1; `repo` must match the configured repo; `tag` must
match the release; each platform needs a unique id, a version, an HTTPS URL
(loopback `http://` is allowed only for local fixtures), and a SHA-256. The
checker skips prereleases, ignores downgrades, and marks an update `required`
when the running version is below `minVersion`.

A copy-ready workflow for the companion repo is in
`docs/ops/companion-release-workflow.yml`.

## Doctor bot

The gateway exposes `/doctor` and `/update` to allowed chats. Telegram is the
first adapter; Discord/Slack use the same normalized command contract.

| Command | Effect |
|---|---|
| `/doctor` | Report current/latest version, reason, notes, URL, and SHA-256 (or "up to date"). |
| `/update` | Check, then create a 15-minute, single-use approval bound to the admin/chat. Replies with the download link when apply is not enabled. |
| `/update approve <id>` | Apply on a self-hosted Node backend with an updater registered; consumes the approval once. |
| `/update ignore <id>` | Acknowledge; no apply is started. |

Only chats/users listed in `UPDATE_ADMIN_CHATS` (comma-separated IDs/usernames)
can run these commands. Non-admin replies are refused before any check.

Nothing is applied by a check. Applying requires an explicit `/update approve`
from the admin who created the approval. Approvals are stored in KV (or the
Node state store), expire in 15 minutes, are single-use, and are bound to the
approving chat/sender.

## Apply safety (self-hosted Node runtime)

`createUpdater` (`gateway/src/core/update-apply.js`) runs only on the Node runtime
when `UPDATE_APPLY=1` and a target is configured. The Cloudflare Worker never
registers an updater, so its `/update approve` reports that apply is not enabled.

Flow, with every side effect injectable:

1. Refuse if another apply holds the lock (in-memory + KV lock, TTL 15 minutes).
2. Download the artifact to a temp path.
3. Recompute SHA-256 and compare with the manifest; mismatch = abort, no replace.
4. Back up the current target (file or directory).
5. Replace the target (plain file, or extract tar.gz/tgz/zip for a directory).
6. Run the configured restart command.
7. Check the health URL; on failure, restore the backup, restart, and report
   `rolledBack: true`.
8. Write audit entries (`doctor:audit:*`) and log each step.

A failed pre-flight (admin token, missing adapters, bad approval) throws and
changes nothing. The bot marks the approval consumed either way.

### Configuration (local Node runtime)

```bash
UPDATE_APPLY=1
UPDATE_REPO=owner/companion
UPDATE_PLATFORM=gateway
UPDATE_ARCH=any
UPDATE_TARGET=/srv/sentient-gateway          # file or directory to replace
UPDATE_BACKUP_DIR=/srv/backups               # default: <target parent>/backups
UPDATE_RESTART_CMD='systemctl restart sentient-gateway'
UPDATE_HEALTH_URL=http://127.0.0.1:8787/health
# Optional: require a shared token for direct updater calls (chat stays admin-gated).
UPDATE_ADMIN_TOKEN=
```

`UPDATE_TOKEN` is only a GitHub token for a private release repo; it stays
server-side and is never sent to chats or logged. `scripts/node-updater.mjs`
contains the production adapters; it is not bundled into the Worker.

## Deployment targets

| Target | Update behavior |
|---|---|
| Android APK (direct/enterprise) | Checker reports version/link/SHA; user downloads and installs/overwrites. No silent update. |
| Web (static host) | Checker reports the web build; the host deploys the new static build, then users reload. The panel does not write the web root. |
| CLI / self-hosted Node gateway | `/update approve` applies in-process with backup/rollback and audit when configured. |
| Cloudflare Worker | No runtime code swap. Use the deployed CI/CD pipeline; the bot reports and the operator deploys an approved release. |

The standalone CLI checks any platform without a gateway:

```bash
node tools/update-check.mjs \
  --repo owner/companion --platform android --arch arm64 --current 1.0.0 \
  --json --download
```

Exit codes: `0` up to date or verified download, `1` error/checksum mismatch,
`2` no asset for the platform/arch. Add `--api-base` for a GitHub Enterprise
host; `--token` is optional and server-side only.

## Limits and non-claims

- Android direct-APK installs require the user/enterprise management; the app
  cannot silently overwrite itself. Web updates require the static host to
  deploy the new build.
- A Cloudflare Worker cannot swap code at runtime; updates go through the deploy
  pipeline.
- The in-process lock is per gateway process/instance. Multi-instance
  deployments need an external lock or a single rollout host.
- Rollback restores the previous target and restarts it; it does not migrate
  database schemas. Include migrations in a tested release plan.
- This is a self-hosted update mechanism. It is not a claim of parity, security
  equivalence, or feature parity with Hermes, OpenClaw, or any other agent
  framework.
