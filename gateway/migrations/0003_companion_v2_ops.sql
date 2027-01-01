-- Phase 1 v2.1 completion migration: pairing challenges, scoped device tokens,
-- and workspace artifact ring-buffer tracking (extending 0001_init.sql and 0002_companion_v2.sql).
-- Keeps 0001_init.sql and 0002_companion_v2.sql untouched for strict backward compatibility.

CREATE TABLE IF NOT EXISTS gw_pairing_challenges (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  allowed_groups_json TEXT,
  rpm_limit INTEGER NOT NULL DEFAULT 60,
  created_by_user_id TEXT,
  claimed_by_device_id TEXT,
  expires_at TEXT NOT NULL,
  claimed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gw_pairing_challenges_workspace
  ON gw_pairing_challenges (workspace_id, expires_at);

CREATE INDEX IF NOT EXISTS idx_gw_pairing_challenges_expires
  ON gw_pairing_challenges (claimed_at, expires_at);

CREATE TABLE IF NOT EXISTS gw_device_tokens (
  token_hash TEXT PRIMARY KEY,
  id TEXT UNIQUE NOT NULL,
  device_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  allowed_groups_json TEXT,
  rpm_limit INTEGER NOT NULL DEFAULT 60,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_gw_device_tokens_device
  ON gw_device_tokens (workspace_id, device_id, revoked);

CREATE TABLE IF NOT EXISTS gw_artifacts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  run_id TEXT,
  kind TEXT NOT NULL DEFAULT 'artifact',
  path_or_key TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gw_artifacts_workspace_pinned_created
  ON gw_artifacts (workspace_id, pinned, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_gw_artifacts_created
  ON gw_artifacts (pinned, created_at);
