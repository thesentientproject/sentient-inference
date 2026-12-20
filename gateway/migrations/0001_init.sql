-- Phase 2 D1 schema for migrating mutable state off KV (1,000 writes/day free cap)
-- into existing `ai-gateway-soul` D1 database (5 GB free, strongly consistent).
-- Preserves existing tables: soul_plans, soul_audit, soul_devices, soul_bridge_cmds.

CREATE TABLE IF NOT EXISTS gw_tokens (
  token_hash TEXT PRIMARY KEY,
  id TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL,
  allowed_groups_json TEXT,
  rpm_limit INTEGER NOT NULL DEFAULT 60,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS gw_schedules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  task_type TEXT NOT NULL,
  daily_utc TEXT,
  interval_min INTEGER,
  target_id TEXT,
  input TEXT,
  params_json TEXT,
  notify_telegram INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  last_status TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gw_skills (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  preferred_group TEXT NOT NULL DEFAULT 'agent',
  triggers_json TEXT,
  system_prompt TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gw_memory (
  scope TEXT NOT NULL,
  id TEXT NOT NULL,
  type TEXT NOT NULL,
  content TEXT NOT NULL,
  importance REAL NOT NULL DEFAULT 0.5,
  salience REAL NOT NULL DEFAULT 0.4,
  confidence REAL NOT NULL DEFAULT 0.7,
  reinforcements INTEGER NOT NULL DEFAULT 0,
  permanent INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  encrypted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (scope, id)
);

CREATE INDEX IF NOT EXISTS idx_gw_memory_scope_status
  ON gw_memory (scope, status, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS gw_logs (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  level TEXT NOT NULL,
  source TEXT NOT NULL,
  grp TEXT,
  provider TEXT,
  model TEXT,
  status INTEGER,
  latency_ms INTEGER,
  message TEXT NOT NULL,
  detail TEXT
);

CREATE INDEX IF NOT EXISTS idx_gw_logs_level_ts
  ON gw_logs (level, ts DESC);

CREATE TABLE IF NOT EXISTS gw_publish_packs (
  id TEXT PRIMARY KEY,
  chapter_num INTEGER,
  title TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gw_rate_buckets (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);
