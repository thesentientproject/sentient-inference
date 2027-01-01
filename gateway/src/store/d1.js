/**
 * Clean D1 repository helpers (Phase 1 v2.1 / Phase 2 foundation).
 * Migrates high-write mutable state off KV (1k writes/day cap) onto `env.SOUL_DB`.
 * Strictly parameterized queries (<= 100 bound params per query), zero SQL interpolation,
 * Cloudflare Workers compatible (no Node-only APIs), and no module-level mutable request state.
 */
import { logError } from '../core/log.js';
import { redactSecrets } from '../core/redact.js';

export { redactSecrets };

export const SNAPSHOT_MAX_BYTES = 256 * 1024; // 262,144 bytes (256 KB hard cap)
export const MAX_D1_BOUND_PARAMS = 100;       // Cloudflare D1 per-query limit
export const DEFAULT_RETENTION_DAYS = 30;     // 30-day TTL for gw_logs & gw_process_events

const VALID_DEVICE_PLATFORMS = new Set([
  'web',
  'desktop',
  'android_play',
  'android_operator',
  'cli'
]);

const VALID_ROLES = new Set([
  'owner',
  'admin',
  'member',
  'viewer',
  'agent_restricted'
]);

const VALID_RUN_STATUSES = new Set([
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'expired',
  'cancelled'
]);

const VALID_RUN_MODES = new Set([
  'ask',
  'plan',
  'agent',
  'auto',
  'read_only'
]);

const VALID_TOOL_COMPLETE_STATUSES = new Set(['completed', 'failed']);

const utf8Encoder = new TextEncoder();

export function hasD1(env) {
  return Boolean(env?.SOUL_DB && typeof env.SOUL_DB.prepare === 'function');
}

export function utf8ByteLength(text) {
  if (text === null || text === undefined) return 0;
  return utf8Encoder.encode(String(text)).byteLength;
}

function d1UnavailableError() {
  return {
    ok: false,
    status: 503,
    code: 'd1_unavailable',
    error: { code: 'd1_unavailable', message: 'D1 database binding SOUL_DB is unavailable' }
  };
}

function validationError(code, message, extra = {}) {
  return {
    ok: false,
    status: 400,
    code,
    error: { code, message, ...extra },
    ...extra
  };
}

function prepareBound(db, sql, params = []) {
  if (!Array.isArray(params)) {
    throw new TypeError('D1 bound parameters must be an array');
  }
  if (params.length > MAX_D1_BOUND_PARAMS) {
    const err = new Error(`D1 query exceeded max bound parameters (${params.length} > ${MAX_D1_BOUND_PARAMS})`);
    err.code = 'd1_bound_params_exceeded';
    throw err;
  }
  const stmt = db.prepare(sql);
  return params.length > 0 ? stmt.bind(...params) : stmt;
}

function parseJsonSafe(raw, fallback = null) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function serializeBoundedJson(value, rawJson, { redact = true, maxBytes = null, env = null, store = null, extraSecrets = null } = {}) {
  let jsonStr = null;
  if (typeof rawJson === 'string') {
    jsonStr = rawJson;
  } else if (value !== null && value !== undefined) {
    jsonStr = JSON.stringify(value);
  }
  if (jsonStr === null) return { json: null, bytes: 0 };
  if (redact) {
    const secretCtx = (store || extraSecrets) ? { env, store, extraSecrets } : env;
    jsonStr = redactSecrets(jsonStr, secretCtx);
  }
  const bytes = utf8ByteLength(jsonStr);
  if (maxBytes !== null && bytes > maxBytes) {
    return { json: jsonStr, bytes, exceeded: true };
  }
  return { json: jsonStr, bytes, exceeded: false };
}

/* -------------------------------------------------------------------------- */
/* Existing Phase 1/2 log & rate-limit helpers (preserved)                    */
/* -------------------------------------------------------------------------- */

export async function insertGatewayLog(env, item, opts = {}) {
  if (!hasD1(env) || !item) return false;
  const secretCtx = (opts?.store || opts?.extraSecrets || item?.store || item?.extraSecrets)
    ? { env, store: opts?.store || item?.store || null, extraSecrets: opts?.extraSecrets || item?.extraSecrets || null }
    : env;
  try {
    await prepareBound(
      env.SOUL_DB,
      `INSERT OR REPLACE INTO gw_logs
       (id, ts, level, source, grp, provider, model, status, latency_ms, message, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(item.id),
        String(item.ts || new Date().toISOString()),
        String(item.level || 'info'),
        String(item.source || 'edge'),
        item.group ?? null,
        item.provider ?? null,
        item.model ?? null,
        item.status ?? null,
        item.latencyMs ?? null,
        redactSecrets(String(item.message || ''), secretCtx).slice(0, 240),
        item.detail ? redactSecrets(String(item.detail), secretCtx).slice(0, 400) : null
      ]
    ).run();
    return true;
  } catch (err) {
    logError('d1', 'insert_log_failed', err);
    return false;
  }
}

export async function queryRecentLogs(env, { level = null, source = null, limit = 50 } = {}) {
  if (!hasD1(env)) return [];
  const clauses = [];
  const args = [];
  if (level && level !== 'all') { clauses.push('level = ?'); args.push(level); }
  if (source && source !== 'all') { clauses.push('source = ?'); args.push(source); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const capped = Math.max(1, Math.min(200, Number(limit) || 50));
  const res = await prepareBound(
    env.SOUL_DB,
    `SELECT id, ts, level, source, grp AS "group", provider, model, status, latency_ms AS latencyMs, message, detail
     FROM gw_logs ${where} ORDER BY ts DESC LIMIT ?`,
    [...args, capped]
  ).all();
  return res?.results || [];
}

/**
 * Atomic per-token RPM counter in D1 (consistent across all Cloudflare isolates).
 */
export async function checkD1RateLimit(env, bucketKey, limitPerMin = 60, nowMs = Date.now()) {
  if (!hasD1(env) || limitPerMin <= 0) return { ok: true, remaining: limitPerMin };
  const windowStart = Math.floor(nowMs / 60_000) * 60_000;
  try {
    await prepareBound(
      env.SOUL_DB,
      `INSERT INTO gw_rate_buckets (bucket_key, window_start, count)
       VALUES (?, ?, 1)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
         window_start = excluded.window_start`,
      [bucketKey, windowStart]
    ).run();
    const row = await prepareBound(
      env.SOUL_DB,
      'SELECT count FROM gw_rate_buckets WHERE bucket_key = ?',
      [bucketKey]
    ).first();
    const count = Number(row?.count || 1);
    return { ok: count <= limitPerMin, count, remaining: Math.max(0, limitPerMin - count) };
  } catch (err) {
    logError('d1', 'rate_limit_failed', err, { bucketKey });
    return { ok: true, degraded: true };
  }
}

/**
 * Retain only the newest `keepCount` logs in D1 to keep storage tidy.
 */
export async function pruneOldLogs(env, keepCount = 2000) {
  if (!hasD1(env)) return 0;
  try {
    const res = await prepareBound(
      env.SOUL_DB,
      `DELETE FROM gw_logs WHERE id NOT IN (
         SELECT id FROM gw_logs ORDER BY ts DESC LIMIT ?
       )`,
      [Math.max(100, Number(keepCount) || 2000)]
    ).run();
    return Number(res?.meta?.changes || 0);
  } catch (err) {
    logError('d1', 'prune_logs_failed', err);
    return 0;
  }
}

/**
 * 30-day TTL prune for gw_logs (Section 5.3 storage quota).
 */
export async function pruneLogsByAge(env, { retentionDays = DEFAULT_RETENTION_DAYS, nowMs = Date.now() } = {}) {
  if (!hasD1(env)) return { ok: false, deleted: 0, code: 'd1_unavailable' };
  const days = Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS);
  const cutoffIso = new Date(nowMs - days * 86_400_000).toISOString();
  try {
    const res = await prepareBound(
      env.SOUL_DB,
      'DELETE FROM gw_logs WHERE ts < ?',
      [cutoffIso]
    ).run();
    return { ok: true, deleted: Number(res?.meta?.changes || 0), cutoffIso };
  } catch (err) {
    logError('d1', 'prune_logs_by_age_failed', err, { cutoffIso });
    return { ok: false, deleted: 0, error: err.message };
  }
}

/* -------------------------------------------------------------------------- */
/* Workspaces & Devices (workspace isolation + RBAC + revocation)             */
/* -------------------------------------------------------------------------- */

export async function createWorkspace(env, {
  id,
  name,
  ownerUserId,
  defaultStackId = null,
  retentionDays = DEFAULT_RETENTION_DAYS,
  createdAt = new Date().toISOString()
} = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  if (!id || !name || !ownerUserId) {
    return validationError('invalid_workspace', 'id, name, and ownerUserId are required');
  }
  const days = Math.max(1, Math.min(3650, Number(retentionDays) || DEFAULT_RETENTION_DAYS));
  await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_workspaces (id, name, owner_user_id, default_stack_id, retention_days, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       default_stack_id = excluded.default_stack_id,
       retention_days = excluded.retention_days
     WHERE gw_workspaces.owner_user_id = excluded.owner_user_id`,
    [String(id), String(name), String(ownerUserId), defaultStackId ? String(defaultStackId) : null, days, String(createdAt)]
  ).run();
  const workspace = await getWorkspace(env, String(id));
  return { ok: true, workspace };
}

export async function getWorkspace(env, workspaceId) {
  if (!hasD1(env) || !workspaceId) return null;
  const row = await prepareBound(
    env.SOUL_DB,
    `SELECT id, name, owner_user_id AS ownerUserId, default_stack_id AS defaultStackId,
            retention_days AS retentionDays, created_at AS createdAt
     FROM gw_workspaces WHERE id = ?`,
    [String(workspaceId)]
  ).first();
  return row || null;
}

export async function createDevice(env, {
  id,
  workspaceId,
  userId,
  label,
  platform = 'web',
  pubkeyEd25519,
  role = 'member',
  createdAt = new Date().toISOString()
} = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  if (!id || !workspaceId || !userId || !label || !pubkeyEd25519) {
    return validationError('invalid_device', 'id, workspaceId, userId, label, and pubkeyEd25519 are required');
  }
  if (!VALID_DEVICE_PLATFORMS.has(platform)) {
    return validationError('invalid_platform', `Unsupported device platform: ${platform}`);
  }
  if (!VALID_ROLES.has(role)) {
    return validationError('invalid_role', `Unsupported role: ${role}`);
  }
  await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_devices
     (id, workspace_id, user_id, label, platform, pubkey_ed25519, role, revoked, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`,
    [
      String(id),
      String(workspaceId),
      String(userId),
      String(label).slice(0, 120),
      String(platform),
      String(pubkeyEd25519),
      String(role),
      String(createdAt)
    ]
  ).run();
  const device = await getDevice(env, String(workspaceId), String(id));
  return { ok: true, device };
}

export async function getDevice(env, workspaceId, deviceId) {
  if (!hasD1(env) || !workspaceId || !deviceId) return null;
  const row = await prepareBound(
    env.SOUL_DB,
    `SELECT id, workspace_id AS workspaceId, user_id AS userId, label, platform,
            pubkey_ed25519 AS pubkeyEd25519, role, revoked, last_seen_at AS lastSeenAt,
            created_at AS createdAt
     FROM gw_devices
     WHERE id = ? AND workspace_id = ?`,
    [String(deviceId), String(workspaceId)]
  ).first();
  if (!row) return null;
  return { ...row, revoked: Boolean(row.revoked) };
}

export async function listWorkspaceDevices(env, workspaceId, { includeRevoked = false, limit = 100 } = {}) {
  if (!hasD1(env) || !workspaceId) return [];
  const capped = Math.max(1, Math.min(200, Number(limit) || 100));
  const whereRevoked = includeRevoked ? '' : 'AND revoked = 0';
  const res = await prepareBound(
    env.SOUL_DB,
    `SELECT id, workspace_id AS workspaceId, user_id AS userId, label, platform,
            pubkey_ed25519 AS pubkeyEd25519, role, revoked, last_seen_at AS lastSeenAt,
            created_at AS createdAt
     FROM gw_devices
     WHERE workspace_id = ? ${whereRevoked}
     ORDER BY created_at DESC LIMIT ?`,
    [String(workspaceId), capped]
  ).all();
  return (res?.results || []).map(row => ({ ...row, revoked: Boolean(row.revoked) }));
}

export async function revokeDevice(env, workspaceId, deviceId) {
  if (!hasD1(env)) return d1UnavailableError();
  if (!workspaceId || !deviceId) {
    return validationError('invalid_device', 'workspaceId and deviceId are required');
  }
  const res = await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_devices SET revoked = 1
     WHERE id = ? AND workspace_id = ? AND revoked = 0`,
    [String(deviceId), String(workspaceId)]
  ).run();
  const changes = Number(res?.meta?.changes || 0);
  const device = await getDevice(env, String(workspaceId), String(deviceId));
  if (!device) {
    return {
      ok: false,
      status: 404,
      code: 'device_not_found',
      error: { code: 'device_not_found', message: 'Device not found in workspace' }
    };
  }
  return { ok: true, revoked: changes > 0 || device.revoked, changed: changes > 0, device };
}

export async function touchDeviceLastSeen(env, workspaceId, deviceId, seenAt = new Date().toISOString()) {
  if (!hasD1(env) || !workspaceId || !deviceId) return false;
  const res = await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_devices SET last_seen_at = ?
     WHERE id = ? AND workspace_id = ? AND revoked = 0`,
    [String(seenAt), String(deviceId), String(workspaceId)]
  ).run();
  return Number(res?.meta?.changes || 0) > 0;
}

/* -------------------------------------------------------------------------- */
/* Agent Runs & Approvals (256 KB cap, atomic CAS, 410-ready TTL sweep)       */
/* -------------------------------------------------------------------------- */

export async function saveAgentRunSnapshot(env, run = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const {
    id,
    workspaceId,
    conversationId,
    status = 'running',
    mode = 'agent',
    stepCount = 0,
    toolCallCount = 0,
    errorStreak = 0,
    snapshot = null,
    snapshotJson = null,
    lastEventSeq = 0,
    expiresAt = null,
    createdAt = new Date().toISOString(),
    updatedAt = new Date().toISOString()
  } = run;

  if (!id || !workspaceId || !conversationId) {
    return validationError('invalid_agent_run', 'id, workspaceId, and conversationId are required');
  }
  if (!VALID_RUN_STATUSES.has(status)) {
    return validationError('invalid_run_status', `Unsupported run status: ${status}`);
  }
  if (!VALID_RUN_MODES.has(mode)) {
    return validationError('invalid_run_mode', `Unsupported run mode: ${mode}`);
  }

  const encoded = serializeBoundedJson(snapshot, snapshotJson, {
    redact: true,
    maxBytes: SNAPSHOT_MAX_BYTES,
    env
  });
  if (encoded.exceeded) {
    return {
      ok: false,
      status: 413,
      code: 'approval_state_too_large',
      maxBytes: SNAPSHOT_MAX_BYTES,
      actualBytes: encoded.bytes,
      error: {
        code: 'approval_state_too_large',
        message: `Agent run snapshot (${encoded.bytes} bytes) exceeds ${SNAPSHOT_MAX_BYTES} byte limit`,
        maxBytes: SNAPSHOT_MAX_BYTES,
        actualBytes: encoded.bytes
      }
    };
  }

  await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_agent_runs
     (id, workspace_id, conversation_id, status, mode, step_count, tool_call_count,
      error_streak, snapshot_json, last_event_seq, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       mode = excluded.mode,
       step_count = excluded.step_count,
       tool_call_count = excluded.tool_call_count,
       error_streak = excluded.error_streak,
       snapshot_json = excluded.snapshot_json,
       last_event_seq = excluded.last_event_seq,
       expires_at = excluded.expires_at,
       updated_at = excluded.updated_at
     WHERE gw_agent_runs.workspace_id = excluded.workspace_id`,
    [
      String(id),
      String(workspaceId),
      String(conversationId),
      String(status),
      String(mode),
      Math.max(0, Number(stepCount) || 0),
      Math.max(0, Number(toolCallCount) || 0),
      Math.max(0, Number(errorStreak) || 0),
      encoded.json,
      Math.max(0, Number(lastEventSeq) || 0),
      expiresAt ? String(expiresAt) : null,
      String(createdAt),
      String(updatedAt)
    ]
  ).run();

  const saved = await getAgentRunSnapshot(env, String(workspaceId), String(id));
  if (!saved) {
    return {
      ok: false,
      status: 403,
      code: 'workspace_mismatch',
      error: { code: 'workspace_mismatch', message: 'Run belongs to a different workspace' }
    };
  }
  return { ok: true, bytes: encoded.bytes, run: saved };
}

export async function getAgentRunSnapshot(env, workspaceId, runId) {
  if (!hasD1(env) || !workspaceId || !runId) return null;
  const row = await prepareBound(
    env.SOUL_DB,
    `SELECT id, workspace_id AS workspaceId, conversation_id AS conversationId, status, mode,
            step_count AS stepCount, tool_call_count AS toolCallCount, error_streak AS errorStreak,
            snapshot_json AS snapshotJson, last_event_seq AS lastEventSeq,
            expires_at AS expiresAt, created_at AS createdAt, updated_at AS updatedAt
     FROM gw_agent_runs
     WHERE id = ? AND workspace_id = ?`,
    [String(runId), String(workspaceId)]
  ).first();
  if (!row) return null;
  return {
    ...row,
    snapshot: parseJsonSafe(row.snapshotJson, null)
  };
}

export async function createApprovalRequest(env, approval = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const {
    id,
    runId,
    workspaceId,
    toolName,
    riskLevel = 'consequential',
    argsPreview = {},
    argsPreviewJson = null,
    idempotencyKey,
    expiresAt,
    createdAt = new Date().toISOString()
  } = approval;

  if (!id || !runId || !workspaceId || !toolName || !idempotencyKey || !expiresAt) {
    return validationError(
      'invalid_approval',
      'id, runId, workspaceId, toolName, idempotencyKey, and expiresAt are required'
    );
  }

  const previewEncoded = serializeBoundedJson(argsPreview, argsPreviewJson, {
    redact: true,
    maxBytes: 16 * 1024,
    env
  });
  const previewJson = previewEncoded.exceeded
    ? JSON.stringify({ truncated: true, preview: String(previewEncoded.json).slice(0, 1024) })
    : (previewEncoded.json || '{}');

  await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_approvals
     (id, run_id, workspace_id, tool_name, risk_level, args_preview_json,
      idempotency_key, decision, decided_by_device, expires_at, decided_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?)`,
    [
      String(id),
      String(runId),
      String(workspaceId),
      String(toolName),
      String(riskLevel),
      previewJson,
      String(idempotencyKey),
      String(expiresAt),
      String(createdAt)
    ]
  ).run();

  const saved = await getApprovalRequest(env, String(workspaceId), String(id));
  return { ok: true, approval: saved };
}

export async function getApprovalRequest(env, workspaceId, approvalId) {
  if (!hasD1(env) || !workspaceId || !approvalId) return null;
  const row = await prepareBound(
    env.SOUL_DB,
    `SELECT id, run_id AS runId, workspace_id AS workspaceId, tool_name AS toolName,
            risk_level AS riskLevel, args_preview_json AS argsPreviewJson,
            idempotency_key AS idempotencyKey, decision, decided_by_device AS decidedByDevice,
            expires_at AS expiresAt, decided_at AS decidedAt, created_at AS createdAt
     FROM gw_approvals
     WHERE id = ? AND workspace_id = ?`,
    [String(approvalId), String(workspaceId)]
  ).first();
  if (!row) return null;
  return {
    ...row,
    argsPreview: parseJsonSafe(row.argsPreviewJson, {})
  };
}

/**
 * Atomic Compare-And-Swap claim transitioning `awaiting_approval -> running`.
 * Guarantees at most one concurrent caller wins the claim; expired runs return
 * a 410 `approval_expired` response state.
 */
export async function claimPendingApproval(env, {
  workspaceId,
  runId,
  approvalId = null,
  decision = 'approve',
  decidedByDevice = null,
  nowIso = new Date().toISOString()
} = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  if (!workspaceId || !runId) {
    return validationError('invalid_claim', 'workspaceId and runId are required');
  }
  if (decision !== 'approve' && decision !== 'deny') {
    return validationError('invalid_decision', 'decision must be approve or deny');
  }

  const wsId = String(workspaceId);
  const rId = String(runId);
  const nowStr = String(nowIso);

  const casRes = await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_agent_runs
     SET status = 'running', updated_at = ?
     WHERE id = ? AND workspace_id = ? AND status = 'awaiting_approval'
       AND (expires_at IS NULL OR expires_at > ?)`,
    [nowStr, rId, wsId, nowStr]
  ).run();

  const claimed = Number(casRes?.meta?.changes || 0) === 1;
  if (claimed) {
    let approval = null;
    if (approvalId) {
      await prepareBound(
        env.SOUL_DB,
        `UPDATE gw_approvals
         SET decision = ?, decided_by_device = ?, decided_at = ?
         WHERE id = ? AND run_id = ? AND workspace_id = ? AND decision IS NULL AND expires_at > ?`,
        [
          String(decision),
          decidedByDevice ? String(decidedByDevice) : null,
          nowStr,
          String(approvalId),
          rId,
          wsId,
          nowStr
        ]
      ).run();
      approval = await getApprovalRequest(env, wsId, String(approvalId));
    }
    const run = await getAgentRunSnapshot(env, wsId, rId);
    return { ok: true, claimed: true, status: 200, runStatus: 'running', run, approval };
  }

  const existing = await getAgentRunSnapshot(env, wsId, rId);
  if (!existing) {
    return {
      ok: false,
      claimed: false,
      status: 404,
      code: 'run_not_found',
      error: { code: 'run_not_found', message: 'Agent run not found in workspace' }
    };
  }

  const isExpired = existing.status === 'expired' ||
    (existing.status === 'awaiting_approval' && existing.expiresAt && existing.expiresAt <= nowStr);

  if (isExpired) {
    if (existing.status === 'awaiting_approval') {
      await prepareBound(
        env.SOUL_DB,
        `UPDATE gw_agent_runs
         SET status = 'expired', updated_at = ?
         WHERE id = ? AND workspace_id = ? AND status = 'awaiting_approval'`,
        [nowStr, rId, wsId]
      ).run();
      await prepareBound(
        env.SOUL_DB,
        `UPDATE gw_approvals
         SET decision = 'expired', decided_at = ?
         WHERE run_id = ? AND workspace_id = ? AND decision IS NULL`,
        [nowStr, rId, wsId]
      ).run();
    }
    const expiredRun = await getAgentRunSnapshot(env, wsId, rId);
    return {
      ok: false,
      claimed: false,
      expired: true,
      status: 410,
      code: 'approval_expired',
      error: { code: 'approval_expired', message: 'Approval window expired' },
      run: expiredRun
    };
  }

  return {
    ok: false,
    claimed: false,
    conflict: true,
    status: 409,
    code: 'already_claimed',
    currentStatus: existing.status,
    error: { code: 'already_claimed', message: `Agent run is already ${existing.status}` },
    run: existing
  };
}

/**
 * Sweep expired `awaiting_approval` runs and pending `gw_approvals`, marking them
 * `expired` and returning a 410-ready state summary for callers/endpoints.
 */
export async function sweepExpiredApprovals(env, {
  workspaceId = null,
  nowIso = new Date().toISOString(),
  limit = 100
} = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const nowStr = String(nowIso);
  const capped = Math.max(1, Math.min(500, Number(limit) || 100));

  const runClauses = [`status = 'awaiting_approval'`, 'expires_at IS NOT NULL', 'expires_at <= ?'];
  const runParams = [nowStr];
  if (workspaceId) {
    runClauses.push('workspace_id = ?');
    runParams.push(String(workspaceId));
  }

  const expiringRunsRes = await prepareBound(
    env.SOUL_DB,
    `SELECT id, workspace_id AS workspaceId, expires_at AS expiresAt
     FROM gw_agent_runs
     WHERE ${runClauses.join(' AND ')}
     ORDER BY expires_at ASC
     LIMIT ?`,
    [...runParams, capped]
  ).all();
  const expiringRuns = expiringRunsRes?.results || [];

  const runsUpdate = await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_agent_runs
     SET status = 'expired', updated_at = ?
     WHERE ${runClauses.join(' AND ')}`,
    [nowStr, ...runParams]
  ).run();

  const aprClauses = ['decision IS NULL', 'expires_at <= ?'];
  const aprParams = [nowStr];
  if (workspaceId) {
    aprClauses.push('workspace_id = ?');
    aprParams.push(String(workspaceId));
  }
  const aprUpdate = await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_approvals
     SET decision = 'expired', decided_at = ?
     WHERE ${aprClauses.join(' AND ')}`,
    [nowStr, ...aprParams]
  ).run();

  const expiredRuns = Number(runsUpdate?.meta?.changes || 0);
  const expiredApprovals = Number(aprUpdate?.meta?.changes || 0);

  return {
    ok: true,
    httpStatus: 410,
    code: 'approval_expired',
    error: { code: 'approval_expired', message: 'Approval window expired' },
    expiredRuns,
    expiredApprovals,
    expiredRunIds: expiringRuns.map(r => r.id),
    sweptAt: nowStr
  };
}

/* -------------------------------------------------------------------------- */
/* Tool Executions (idempotency_key ledger + unknown_outcome fail-closed)     */
/* -------------------------------------------------------------------------- */

export async function startToolExecution(env, {
  idempotencyKey,
  runId,
  toolName,
  startedAt = new Date().toISOString()
} = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  if (!idempotencyKey || !runId || !toolName) {
    return validationError('invalid_tool_execution', 'idempotencyKey, runId, and toolName are required');
  }
  const res = await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_tool_executions
     (idempotency_key, run_id, tool_name, status, result_json, started_at, finished_at)
     VALUES (?, ?, ?, 'started', NULL, ?, NULL)
     ON CONFLICT(idempotency_key) DO NOTHING`,
    [String(idempotencyKey), String(runId), String(toolName), String(startedAt)]
  ).run();

  if (Number(res?.meta?.changes || 0) === 1) {
    return {
      ok: true,
      started: true,
      duplicate: false,
      status: 'started',
      idempotencyKey: String(idempotencyKey)
    };
  }

  const existing = await getToolExecution(env, String(idempotencyKey));
  return {
    ok: false,
    started: false,
    duplicate: true,
    status: existing?.status || 'unknown_outcome',
    execution: existing
  };
}

export async function completeToolExecution(env, {
  idempotencyKey,
  status = 'completed',
  result = null,
  resultJson = null,
  finishedAt = new Date().toISOString()
} = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  if (!idempotencyKey) {
    return validationError('invalid_tool_execution', 'idempotencyKey is required');
  }
  if (!VALID_TOOL_COMPLETE_STATUSES.has(status)) {
    return validationError('invalid_tool_status', `completeToolExecution status must be completed or failed (got ${status})`);
  }

  const encoded = serializeBoundedJson(result, resultJson, { redact: true, env });
  const res = await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_tool_executions
     SET status = ?, result_json = ?, finished_at = ?
     WHERE idempotency_key = ? AND status = 'started'`,
    [String(status), encoded.json, String(finishedAt), String(idempotencyKey)]
  ).run();

  const execution = await getToolExecution(env, String(idempotencyKey));
  return {
    ok: Number(res?.meta?.changes || 0) === 1,
    changed: Number(res?.meta?.changes || 0),
    status: execution?.status || status,
    execution
  };
}

/**
 * Fail-closed recovery marker for tool executions interrupted mid-flight.
 * Never retries or replays side effects.
 */
export async function markToolExecutionUnknownOutcome(env, {
  idempotencyKey,
  reason = 'worker_timeout_or_abort',
  finishedAt = new Date().toISOString()
} = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  if (!idempotencyKey) {
    return validationError('invalid_tool_execution', 'idempotencyKey is required');
  }

  const payload = JSON.stringify({
    code: 'unknown_outcome',
    reason: redactSecrets(String(reason || 'worker_timeout_or_abort'), env)
  });

  const res = await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_tool_executions
     SET status = 'unknown_outcome', result_json = ?, finished_at = ?
     WHERE idempotency_key = ? AND status = 'started'`,
    [payload, String(finishedAt), String(idempotencyKey)]
  ).run();

  const execution = await getToolExecution(env, String(idempotencyKey));
  return {
    ok: Number(res?.meta?.changes || 0) === 1,
    changed: Number(res?.meta?.changes || 0),
    status: execution?.status || 'unknown_outcome',
    code: 'unknown_outcome',
    execution
  };
}

export async function getToolExecution(env, idempotencyKey) {
  if (!hasD1(env) || !idempotencyKey) return null;
  const row = await prepareBound(
    env.SOUL_DB,
    `SELECT idempotency_key AS idempotencyKey, run_id AS runId, tool_name AS toolName,
            status, result_json AS resultJson, started_at AS startedAt, finished_at AS finishedAt
     FROM gw_tool_executions
     WHERE idempotency_key = ?`,
    [String(idempotencyKey)]
  ).first();
  if (!row) return null;
  return {
    ...row,
    result: parseJsonSafe(row.resultJson, null)
  };
}

/* -------------------------------------------------------------------------- */
/* Process Events (monotonic event_seq, replay query, 30-day TTL prune)       */
/* -------------------------------------------------------------------------- */

export async function appendProcessEvent(env, event = {}, opts = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const {
    runId,
    workspaceId,
    type,
    status,
    title,
    tool = null,
    provider = null,
    model = null,
    credentialGroup = null,
    durationMs = null,
    payload = null,
    payloadJson = null,
    eventSeq = null,
    createdAt = new Date().toISOString()
  } = event;

  if (!runId || !workspaceId || !type || !status || !title) {
    return validationError(
      'invalid_process_event',
      'runId, workspaceId, type, status, and title are required'
    );
  }

  const secretStore = opts?.store || event?.store || null;
  const extraSecrets = opts?.extraSecrets || event?.extraSecrets || null;
  const secretCtx = (secretStore || extraSecrets) ? { env, store: secretStore, extraSecrets } : env;
  const encoded = serializeBoundedJson(payload, payloadJson, {
    redact: true,
    env,
    store: secretStore,
    extraSecrets
  });
  const explicitSeq = eventSeq !== null && eventSeq !== undefined ? Number(eventSeq) : null;
  if (explicitSeq !== null && (!Number.isInteger(explicitSeq) || explicitSeq < 1)) {
    return validationError('invalid_event_seq', 'eventSeq must be a positive integer');
  }

  const rId = String(runId);
  const wsId = String(workspaceId);
  const createdStr = String(createdAt);

  if (explicitSeq !== null) {
    await prepareBound(
      env.SOUL_DB,
      `INSERT INTO gw_process_events
       (run_id, event_seq, workspace_id, type, status, title, tool, provider, model,
        credential_group, duration_ms, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        rId, explicitSeq, wsId, String(type), String(status), redactSecrets(String(title), secretCtx).slice(0, 240),
        tool ? String(tool) : null,
        provider ? String(provider) : null,
        model ? String(model) : null,
        credentialGroup ? String(credentialGroup) : null,
        durationMs !== null && durationMs !== undefined ? Number(durationMs) : null,
        encoded.json,
        createdStr
      ]
    ).run();

    await prepareBound(
      env.SOUL_DB,
      `UPDATE gw_agent_runs
       SET last_event_seq = CASE WHEN last_event_seq < ? THEN ? ELSE last_event_seq END,
           updated_at = ?
       WHERE id = ? AND workspace_id = ?`,
      [explicitSeq, explicitSeq, createdStr, rId, wsId]
    ).run();

    return { ok: true, runId: rId, workspaceId: wsId, eventSeq: explicitSeq };
  }

  await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_process_events
     (run_id, event_seq, workspace_id, type, status, title, tool, provider, model,
      credential_group, duration_ms, payload_json, created_at)
     VALUES (
       ?,
       (SELECT COALESCE(MAX(event_seq), 0) + 1 FROM gw_process_events WHERE run_id = ?),
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     )`,
    [
      rId, rId, wsId, String(type), String(status), redactSecrets(String(title), secretCtx).slice(0, 240),
      tool ? String(tool) : null,
      provider ? String(provider) : null,
      model ? String(model) : null,
      credentialGroup ? String(credentialGroup) : null,
      durationMs !== null && durationMs !== undefined ? Number(durationMs) : null,
      encoded.json,
      createdStr
    ]
  ).run();

  const latest = await prepareBound(
    env.SOUL_DB,
    'SELECT MAX(event_seq) AS eventSeq FROM gw_process_events WHERE run_id = ? AND workspace_id = ?',
    [rId, wsId]
  ).first();
  const assignedSeq = Number(latest?.eventSeq || 1);

  await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_agent_runs
     SET last_event_seq = CASE WHEN last_event_seq < ? THEN ? ELSE last_event_seq END,
         updated_at = ?
     WHERE id = ? AND workspace_id = ?`,
    [assignedSeq, assignedSeq, createdStr, rId, wsId]
  ).run();

  return { ok: true, runId: rId, workspaceId: wsId, eventSeq: assignedSeq };
}

export async function queryProcessEventsSince(env, workspaceId, runId, { lastEventSeq = 0, limit = 200 } = {}) {
  if (!hasD1(env) || !workspaceId || !runId) return [];
  const seq = Math.max(0, Number(lastEventSeq) || 0);
  const capped = Math.max(1, Math.min(1000, Number(limit) || 200));
  const res = await prepareBound(
    env.SOUL_DB,
    `SELECT run_id AS runId, event_seq AS eventSeq, workspace_id AS workspaceId,
            type, status, title, tool, provider, model, credential_group AS credentialGroup,
            duration_ms AS durationMs, payload_json AS payloadJson, created_at AS createdAt
     FROM gw_process_events
     WHERE workspace_id = ? AND run_id = ? AND event_seq > ?
     ORDER BY event_seq ASC
     LIMIT ?`,
    [String(workspaceId), String(runId), seq, capped]
  ).all();
  return (res?.results || []).map(row => ({
    ...row,
    payload: parseJsonSafe(row.payloadJson, null)
  }));
}

export async function pruneOldProcessEvents(env, {
  retentionDays = DEFAULT_RETENTION_DAYS,
  workspaceId = null,
  nowMs = Date.now()
} = {}) {
  if (!hasD1(env)) return { ok: false, deleted: 0, code: 'd1_unavailable' };
  const days = Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS);
  const cutoffIso = new Date(nowMs - days * 86_400_000).toISOString();

  const res = workspaceId
    ? await prepareBound(
      env.SOUL_DB,
      'DELETE FROM gw_process_events WHERE workspace_id = ? AND created_at < ?',
      [String(workspaceId), cutoffIso]
    ).run()
    : await prepareBound(
      env.SOUL_DB,
      'DELETE FROM gw_process_events WHERE created_at < ?',
      [cutoffIso]
    ).run();

  return {
    ok: true,
    deleted: Number(res?.meta?.changes || 0),
    cutoffIso,
    retentionDays: days
  };
}

/* -------------------------------------------------------------------------- */
/* Visual Mind Nodes & Eval Runs                                              */
/* -------------------------------------------------------------------------- */

export async function upsertVisualNode(env, node = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const {
    id,
    runId,
    workspaceId,
    nodeType,
    status,
    title,
    meta = null,
    metaJson = null,
    updatedAt = new Date().toISOString()
  } = node;

  if (!id || !runId || !workspaceId || !nodeType || !status || !title) {
    return validationError('invalid_visual_node', 'id, runId, workspaceId, nodeType, status, and title are required');
  }

  const encoded = serializeBoundedJson(meta, metaJson, { redact: true, env });
  await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_visual_nodes
     (id, run_id, workspace_id, node_type, status, title, meta_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(run_id, id) DO UPDATE SET
       node_type = excluded.node_type,
       status = excluded.status,
       title = excluded.title,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at
     WHERE gw_visual_nodes.workspace_id = excluded.workspace_id`,
    [
      String(id),
      String(runId),
      String(workspaceId),
      String(nodeType),
      String(status),
      redactSecrets(String(title), env).slice(0, 240),
      encoded.json,
      String(updatedAt)
    ]
  ).run();

  return { ok: true, id: String(id), runId: String(runId), workspaceId: String(workspaceId) };
}

export async function listVisualNodes(env, workspaceId, runId, { limit = 500 } = {}) {
  if (!hasD1(env) || !workspaceId || !runId) return [];
  const capped = Math.max(1, Math.min(1000, Number(limit) || 500));
  const res = await prepareBound(
    env.SOUL_DB,
    `SELECT id, run_id AS runId, workspace_id AS workspaceId, node_type AS nodeType,
            status, title, meta_json AS metaJson, updated_at AS updatedAt
     FROM gw_visual_nodes
     WHERE workspace_id = ? AND run_id = ?
     ORDER BY updated_at ASC
     LIMIT ?`,
    [String(workspaceId), String(runId), capped]
  ).all();
  return (res?.results || []).map(row => ({
    ...row,
    meta: parseJsonSafe(row.metaJson, null)
  }));
}

export async function recordEvalRun(env, evalRun = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const {
    id,
    suite,
    passed,
    score,
    details = {},
    detailsJson = null,
    createdAt = new Date().toISOString()
  } = evalRun;

  if (!id || !suite || score === undefined || score === null) {
    return validationError('invalid_eval_run', 'id, suite, and score are required');
  }

  const encoded = serializeBoundedJson(details, detailsJson, { redact: true, env });
  await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_eval_runs (id, suite, passed, score, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      String(id),
      String(suite),
      passed ? 1 : 0,
      Number(score),
      encoded.json || '{}',
      String(createdAt)
    ]
  ).run();

  return { ok: true, id: String(id), suite: String(suite), passed: Boolean(passed), score: Number(score) };
}

export async function listEvalRuns(env, { suite = null, limit = 50 } = {}) {
  if (!hasD1(env)) return [];
  const capped = Math.max(1, Math.min(200, Number(limit) || 50));
  const where = suite ? 'WHERE suite = ?' : '';
  const params = suite ? [String(suite), capped] : [capped];
  const res = await prepareBound(
    env.SOUL_DB,
    `SELECT id, suite, passed, score, details_json AS detailsJson, created_at AS createdAt
     FROM gw_eval_runs ${where}
     ORDER BY created_at DESC
     LIMIT ?`,
    params
  ).all();
  return (res?.results || []).map(row => ({
    ...row,
    passed: Boolean(row.passed),
    details: parseJsonSafe(row.detailsJson, {})
  }));
}

/* -------------------------------------------------------------------------- */
/* Workspaces listing, pairing challenges, device tokens & artifact retention */
/* -------------------------------------------------------------------------- */

export const DEFAULT_ARTIFACT_RETENTION_DAYS = 7;
export const DEFAULT_MAX_ARTIFACTS_PER_WORKSPACE = 500;

function timingEqHash(a, b) {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  if (!sa || !sb || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

export async function listWorkspaces(env, { ownerUserId = null, limit = 100 } = {}) {
  if (!hasD1(env)) return [];
  const capped = Math.max(1, Math.min(200, Number(limit) || 100));
  const where = ownerUserId ? 'WHERE owner_user_id = ?' : '';
  const params = ownerUserId ? [String(ownerUserId), capped] : [capped];
  const res = await prepareBound(
    env.SOUL_DB,
    `SELECT id, name, owner_user_id AS ownerUserId, default_stack_id AS defaultStackId,
            retention_days AS retentionDays, created_at AS createdAt
     FROM gw_workspaces ${where}
     ORDER BY created_at DESC
     LIMIT ?`,
    params
  ).all();
  return res?.results || [];
}

export async function createPairingChallenge(env, challenge = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const {
    id,
    workspaceId,
    codeHash,
    role = 'member',
    allowedGroupsJson = null,
    rpmLimit = 60,
    createdByUserId = null,
    expiresAt,
    createdAt = new Date().toISOString()
  } = challenge;
  if (!id || !workspaceId || !codeHash || !expiresAt) {
    return validationError('invalid_challenge', 'id, workspaceId, codeHash, and expiresAt are required');
  }
  if (!VALID_ROLES.has(role)) {
    return validationError('invalid_role', `Unsupported role: ${role}`);
  }
  await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_pairing_challenges
     (id, workspace_id, code_hash, role, allowed_groups_json, rpm_limit,
      created_by_user_id, claimed_by_device_id, expires_at, claimed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?)`,
    [
      String(id),
      String(workspaceId),
      String(codeHash),
      String(role),
      allowedGroupsJson ? String(allowedGroupsJson) : null,
      Math.max(0, Number(rpmLimit) || 0),
      createdByUserId ? String(createdByUserId) : null,
      String(expiresAt),
      String(createdAt)
    ]
  ).run();
  return { ok: true, id: String(id), workspaceId: String(workspaceId) };
}

export async function claimPairingChallenge(env, { id, codeHash, deviceId, nowIso = new Date().toISOString() } = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const row = await prepareBound(
    env.SOUL_DB,
    `SELECT id, workspace_id AS workspaceId, code_hash AS codeHash, role,
            allowed_groups_json AS allowedGroupsJson, rpm_limit AS rpmLimit,
            created_by_user_id AS createdByUserId, claimed_by_device_id AS claimedByDeviceId,
            expires_at AS expiresAt, claimed_at AS claimedAt, created_at AS createdAt
     FROM gw_pairing_challenges WHERE id = ?`,
    [String(id)]
  ).first();
  if (!row) {
    return {
      ok: false,
      status: 404,
      code: 'challenge_not_found',
      error: { code: 'challenge_not_found', message: 'Pairing challenge not found' }
    };
  }
  if (row.claimedAt) {
    return {
      ok: false,
      status: 409,
      code: 'challenge_already_claimed',
      error: { code: 'challenge_already_claimed', message: 'Pairing challenge already claimed' }
    };
  }
  if (row.expiresAt && row.expiresAt <= String(nowIso)) {
    return {
      ok: false,
      status: 410,
      code: 'challenge_expired',
      error: { code: 'challenge_expired', message: 'Pairing challenge expired' }
    };
  }
  if (!timingEqHash(row.codeHash, codeHash)) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_pairing_code',
      error: { code: 'invalid_pairing_code', message: 'Invalid pairing code' }
    };
  }
  // Atomic single-claim CAS guard.
  const res = await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_pairing_challenges
     SET claimed_at = ?, claimed_by_device_id = ?
     WHERE id = ? AND claimed_at IS NULL AND expires_at > ?`,
    [String(nowIso), String(deviceId), String(id), String(nowIso)]
  ).run();
  if (Number(res?.meta?.changes || 0) !== 1) {
    return {
      ok: false,
      status: 409,
      code: 'challenge_already_claimed',
      error: { code: 'challenge_already_claimed', message: 'Pairing challenge already claimed' }
    };
  }
  return { ok: true, challenge: { ...row, claimedAt: String(nowIso), claimedByDeviceId: String(deviceId) } };
}

export async function createDeviceToken(env, tok = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const {
    tokenHash,
    id,
    deviceId,
    workspaceId,
    role = 'member',
    allowedGroupsJson = null,
    rpmLimit = 60,
    createdAt = new Date().toISOString()
  } = tok;
  if (!tokenHash || !id || !deviceId || !workspaceId) {
    return validationError('invalid_device_token', 'tokenHash, id, deviceId, and workspaceId are required');
  }
  if (!VALID_ROLES.has(role)) {
    return validationError('invalid_role', `Unsupported role: ${role}`);
  }
  await prepareBound(
    env.SOUL_DB,
    `INSERT INTO gw_device_tokens
     (token_hash, id, device_id, workspace_id, role, allowed_groups_json, rpm_limit, revoked, created_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)`,
    [
      String(tokenHash),
      String(id),
      String(deviceId),
      String(workspaceId),
      String(role),
      allowedGroupsJson ? String(allowedGroupsJson) : null,
      Math.max(0, Number(rpmLimit) || 0),
      String(createdAt)
    ]
  ).run();
  return { ok: true, id: String(id), deviceId: String(deviceId), workspaceId: String(workspaceId) };
}

export async function getDeviceTokenByHash(env, tokenHash) {
  if (!hasD1(env) || !tokenHash) return null;
  const row = await prepareBound(
    env.SOUL_DB,
    `SELECT token_hash AS tokenHash, id, device_id AS deviceId, workspace_id AS workspaceId,
            role, allowed_groups_json AS allowedGroupsJson, rpm_limit AS rpmLimit,
            revoked, created_at AS createdAt, revoked_at AS revokedAt
     FROM gw_device_tokens WHERE token_hash = ?`,
    [String(tokenHash)]
  ).first();
  if (!row) return null;
  return {
    ...row,
    revoked: Boolean(row.revoked),
    allowedGroups: parseJsonSafe(row.allowedGroupsJson, null)
  };
}

export async function revokeDeviceTokens(env, workspaceId, deviceId, revokedAt = new Date().toISOString()) {
  if (!hasD1(env) || !workspaceId || !deviceId) return 0;
  const res = await prepareBound(
    env.SOUL_DB,
    `UPDATE gw_device_tokens SET revoked = 1, revoked_at = ?
     WHERE workspace_id = ? AND device_id = ? AND revoked = 0`,
    [String(revokedAt), String(workspaceId), String(deviceId)]
  ).run();
  return Number(res?.meta?.changes || 0);
}

export async function registerArtifact(env, artifact = {}) {
  if (!hasD1(env)) return d1UnavailableError();
  const {
    id,
    workspaceId,
    runId = null,
    kind = 'artifact',
    pathOrKey,
    sizeBytes = 0,
    pinned = false,
    createdAt = new Date().toISOString()
  } = artifact;
  if (!id || !workspaceId || !pathOrKey) {
    return validationError('invalid_artifact', 'id, workspaceId, and pathOrKey are required');
  }
  await prepareBound(
    env.SOUL_DB,
    `INSERT OR REPLACE INTO gw_artifacts
     (id, workspace_id, run_id, kind, path_or_key, size_bytes, pinned, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      String(id),
      String(workspaceId),
      runId ? String(runId) : null,
      String(kind).slice(0, 48),
      String(pathOrKey).slice(0, 512),
      Math.max(0, Number(sizeBytes) || 0),
      pinned ? 1 : 0,
      String(createdAt)
    ]
  ).run();
  return { ok: true, id: String(id), workspaceId: String(workspaceId) };
}

export async function listArtifacts(env, workspaceId, { includePinned = true, limit = 200 } = {}) {
  if (!hasD1(env) || !workspaceId) return [];
  const capped = Math.max(1, Math.min(1000, Number(limit) || 200));
  const wherePinned = includePinned ? '' : 'AND pinned = 0';
  const res = await prepareBound(
    env.SOUL_DB,
    `SELECT id, workspace_id AS workspaceId, run_id AS runId, kind,
            path_or_key AS pathOrKey, size_bytes AS sizeBytes, pinned, created_at AS createdAt
     FROM gw_artifacts
     WHERE workspace_id = ? ${wherePinned}
     ORDER BY created_at DESC LIMIT ?`,
    [String(workspaceId), capped]
  ).all();
  return (res?.results || []).map(row => ({ ...row, pinned: Boolean(row.pinned) }));
}

export async function pruneArtifacts(env, {
  workspaceId = null,
  retentionDays = DEFAULT_ARTIFACT_RETENTION_DAYS,
  maxItemsPerWorkspace = DEFAULT_MAX_ARTIFACTS_PER_WORKSPACE,
  nowMs = Date.now()
} = {}) {
  if (!hasD1(env)) return { ok: false, deletedAge: 0, deletedOverflow: 0, code: 'd1_unavailable' };
  const days = Math.max(1, Number(retentionDays) || DEFAULT_ARTIFACT_RETENTION_DAYS);
  const maxItems = Math.max(1, Number(maxItemsPerWorkspace) || DEFAULT_MAX_ARTIFACTS_PER_WORKSPACE);
  const cutoffIso = new Date(nowMs - days * 86_400_000).toISOString();

  // 1. Prune unpinned artifacts older than retentionDays (7d default).
  const ageRes = workspaceId
    ? await prepareBound(
      env.SOUL_DB,
      'DELETE FROM gw_artifacts WHERE workspace_id = ? AND pinned = 0 AND created_at < ?',
      [String(workspaceId), cutoffIso]
    ).run()
    : await prepareBound(
      env.SOUL_DB,
      'DELETE FROM gw_artifacts WHERE pinned = 0 AND created_at < ?',
      [cutoffIso]
    ).run();
  const deletedAge = Number(ageRes?.meta?.changes || 0);

  // 2. Enforce FIFO ring-buffer cap (500 unpinned items/workspace default).
  let workspaces = [];
  if (workspaceId) {
    workspaces = [String(workspaceId)];
  } else {
    const wsRes = await prepareBound(
      env.SOUL_DB,
      'SELECT DISTINCT workspace_id AS workspaceId FROM gw_artifacts WHERE pinned = 0',
      []
    ).all();
    workspaces = (wsRes?.results || []).map(r => r.workspaceId).filter(Boolean);
  }

  let deletedOverflow = 0;
  for (const ws of workspaces) {
    const ovRes = await prepareBound(
      env.SOUL_DB,
      `DELETE FROM gw_artifacts
       WHERE workspace_id = ? AND pinned = 0 AND id NOT IN (
         SELECT id FROM gw_artifacts
         WHERE workspace_id = ? AND pinned = 0
         ORDER BY created_at DESC LIMIT ?
       )`,
      [String(ws), String(ws), maxItems]
    ).run();
    deletedOverflow += Number(ovRes?.meta?.changes || 0);
  }

  return { ok: true, deletedAge, deletedOverflow, deleted: deletedAge + deletedOverflow, cutoffIso, maxItems };
}

export async function runRetentionSweep(env, {
  workspaceId = null,
  retentionDays = DEFAULT_RETENTION_DAYS,
  artifactRetentionDays = DEFAULT_ARTIFACT_RETENTION_DAYS,
  maxArtifactsPerWorkspace = DEFAULT_MAX_ARTIFACTS_PER_WORKSPACE,
  nowMs = Date.now(),
  vacuum = false
} = {}) {
  if (!hasD1(env)) return { ok: false, code: 'd1_unavailable' };
  const nowIso = new Date(nowMs).toISOString();
  const summary = {
    ok: true,
    sweptAt: nowIso,
    approvalsExpired: 0,
    runsExpired: 0,
    processEventsDeleted: 0,
    logsDeleted: 0,
    pairingChallengesDeleted: 0,
    artifactsDeleted: 0,
    vacuumed: false
  };

  try {
    const exp = await sweepExpiredApprovals(env, { workspaceId, nowIso });
    summary.approvalsExpired = Number(exp?.expiredApprovals ?? exp?.approvalsExpired ?? 0);
    summary.runsExpired = Number(exp?.expiredRuns ?? exp?.runsExpired ?? 0);
  } catch (err) {
    logError('d1', 'retention_approvals_failed', err);
  }

  try {
    const ev = await pruneOldProcessEvents(env, { retentionDays, workspaceId, nowMs });
    summary.processEventsDeleted = Number(ev?.deleted || 0);
  } catch (err) {
    logError('d1', 'retention_events_failed', err);
  }

  try {
    const logs = await pruneLogsByAge(env, { retentionDays, nowMs });
    summary.logsDeleted = Number(logs?.deleted || 0);
  } catch (err) {
    logError('d1', 'retention_logs_failed', err);
  }

  try {
    const pairRes = workspaceId
      ? await prepareBound(
        env.SOUL_DB,
        'DELETE FROM gw_pairing_challenges WHERE workspace_id = ? AND expires_at < ?',
        [String(workspaceId), nowIso]
      ).run()
      : await prepareBound(
        env.SOUL_DB,
        'DELETE FROM gw_pairing_challenges WHERE expires_at < ?',
        [nowIso]
      ).run();
    summary.pairingChallengesDeleted = Number(pairRes?.meta?.changes || 0);
  } catch {
    // Table optional until 0003 migration is applied.
  }

  try {
    const art = await pruneArtifacts(env, {
      workspaceId,
      retentionDays: artifactRetentionDays,
      maxItemsPerWorkspace: maxArtifactsPerWorkspace,
      nowMs
    });
    summary.artifactsDeleted = Number(art?.deleted || 0);
  } catch {
    // Table optional until 0003 migration is applied.
  }

  if (vacuum && typeof env.SOUL_DB.exec === 'function') {
    try {
      await env.SOUL_DB.exec('VACUUM;');
      summary.vacuumed = true;
    } catch {
      summary.vacuumed = false;
    }
  }

  return summary;
}
