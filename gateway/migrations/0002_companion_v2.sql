-- Phase 1 v2.1 D1 + SQLite schema extending 0001_init.sql
-- Adds workspace isolation, Ed25519 device pairing, agent run snapshots (<= 256 KB),
-- atomic approval tracking, idempotent tool execution ledger, monotonic process events,
-- Visual Mind nodes, and behavioral eval records.
-- Indexed on (workspace_id, run_id, created_at / expires_at) to minimize rows scanned
-- against Cloudflare D1 Free tier limits (5M rows read/day, 100k rows written/day).

CREATE TABLE IF NOT EXISTS gw_workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  default_stack_id TEXT,
  retention_days INTEGER NOT NULL DEFAULT 30,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gw_workspaces_owner
  ON gw_workspaces (owner_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gw_devices (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  platform TEXT NOT NULL, -- web | desktop | android_play | android_operator | cli
  pubkey_ed25519 TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member', -- owner | admin | member | viewer | agent_restricted
  revoked INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gw_devices_workspace_revoked
  ON gw_devices (workspace_id, revoked, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gw_devices_pubkey
  ON gw_devices (pubkey_ed25519);

CREATE TABLE IF NOT EXISTS gw_agent_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  status TEXT NOT NULL, -- running | awaiting_approval | completed | failed | expired | cancelled
  mode TEXT NOT NULL,   -- ask | plan | agent | auto | read_only
  step_count INTEGER NOT NULL DEFAULT 0,
  tool_call_count INTEGER NOT NULL DEFAULT 0,
  error_streak INTEGER NOT NULL DEFAULT 0,
  snapshot_json TEXT,   -- <= 256 KB, secrets redacted
  last_event_seq INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gw_agent_runs_workspace_status
  ON gw_agent_runs (workspace_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_gw_agent_runs_workspace_created
  ON gw_agent_runs (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gw_agent_runs_expires
  ON gw_agent_runs (status, expires_at);

CREATE TABLE IF NOT EXISTS gw_approvals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  args_preview_json TEXT NOT NULL,
  idempotency_key TEXT UNIQUE NOT NULL,
  decision TEXT,        -- approve | deny | expired
  decided_by_device TEXT,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gw_approvals_workspace_run
  ON gw_approvals (workspace_id, run_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gw_approvals_run_decision
  ON gw_approvals (run_id, decision, expires_at);

CREATE INDEX IF NOT EXISTS idx_gw_approvals_expires
  ON gw_approvals (decision, expires_at);

CREATE TABLE IF NOT EXISTS gw_tool_executions (
  idempotency_key TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  status TEXT NOT NULL, -- started | completed | unknown_outcome | failed
  result_json TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_gw_tool_executions_run_status
  ON gw_tool_executions (run_id, status, started_at DESC);

CREATE TABLE IF NOT EXISTS gw_process_events (
  run_id TEXT NOT NULL,
  event_seq INTEGER NOT NULL,
  workspace_id TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  tool TEXT,
  provider TEXT,
  model TEXT,
  credential_group TEXT,
  duration_ms INTEGER,
  payload_json TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (run_id, event_seq)
);

CREATE INDEX IF NOT EXISTS idx_gw_process_events_workspace_run_seq
  ON gw_process_events (workspace_id, run_id, event_seq ASC);

CREATE INDEX IF NOT EXISTS idx_gw_process_events_created
  ON gw_process_events (created_at);

CREATE TABLE IF NOT EXISTS gw_visual_nodes (
  id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  node_type TEXT NOT NULL, -- goal | step | tool | file | evidence | approval | error
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  meta_json TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (run_id, id)
);

CREATE INDEX IF NOT EXISTS idx_gw_visual_nodes_workspace_run
  ON gw_visual_nodes (workspace_id, run_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS gw_eval_runs (
  id TEXT PRIMARY KEY,
  suite TEXT NOT NULL, -- compaction | injection | failover | visual_mind_perf
  passed INTEGER NOT NULL,
  score REAL NOT NULL,
  details_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gw_eval_runs_suite_created
  ON gw_eval_runs (suite, created_at DESC);
