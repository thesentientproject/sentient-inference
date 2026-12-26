import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SNAPSHOT_MAX_BYTES,
  MAX_D1_BOUND_PARAMS,
  hasD1,
  utf8ByteLength,
  redactSecrets,
  insertGatewayLog,
  queryRecentLogs,
  pruneLogsByAge,
  createWorkspace,
  getWorkspace,
  createDevice,
  getDevice,
  listWorkspaceDevices,
  revokeDevice,
  touchDeviceLastSeen,
  saveAgentRunSnapshot,
  getAgentRunSnapshot,
  createApprovalRequest,
  getApprovalRequest,
  claimPendingApproval,
  sweepExpiredApprovals,
  startToolExecution,
  completeToolExecution,
  markToolExecutionUnknownOutcome,
  getToolExecution,
  appendProcessEvent,
  queryProcessEventsSince,
  pruneOldProcessEvents,
  upsertVisualNode,
  listVisualNodes,
  recordEvalRun,
  listEvalRuns
} from '../src/store/d1.js';

import {
  STATE_KEY,
  KEYS_KEY,
  getStore,
  resetStoreCache,
  saveState,
  saveKeyOverrides,
  clearPersistentState,
  hasD1Binding,
  registerD1OffloadHooks,
  clearD1OffloadHooks,
  offloadToD1,
  debouncedKvPut,
  flushDebouncedKvWrites,
  getKvWriteMetrics
} from '../src/core/state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let passed = 0;
function pass(label, detail = '') {
  passed += 1;
  console.log(`PASS ${label}${detail ? ` — ${detail}` : ''}`);
}

function createMockKv() {
  const data = new Map();
  return {
    data,
    puts: 0,
    async get(key, type) {
      if (!data.has(key)) return null;
      const val = data.get(key);
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key, value) {
      this.puts += 1;
      data.set(key, String(value));
    },
    async delete(key) {
      data.delete(key);
    }
  };
}

/**
 * In-memory mock Cloudflare D1 binding simulating prepare/bind/first/all/run.
 * Enforces parameter binding count (<= 100) and executes parameterized SQL queries
 * emitted by `gateway/src/store/d1.js`.
 */
function createMockD1() {
  const tables = {
    gw_workspaces: new Map(),
    gw_devices: new Map(),
    gw_agent_runs: new Map(),
    gw_approvals: new Map(),
    gw_tool_executions: new Map(),
    gw_process_events: new Map(), // key `${run_id}::${event_seq}`
    gw_visual_nodes: new Map(),   // key `${run_id}::${id}`
    gw_eval_runs: new Map(),
    gw_logs: new Map(),
    gw_rate_buckets: new Map()
  };
  const queryLog = [];

  function normalizeSql(sql) {
    return sql.replace(/\s+/g, ' ').trim();
  }

  function execute(rawSql, params, mode) {
    const sql = normalizeSql(rawSql);
    const placeholders = (sql.match(/\?/g) || []).length;
    assert.equal(params.length, placeholders, `Placeholder count mismatch for SQL: ${sql}`);
    assert.ok(params.length <= MAX_D1_BOUND_PARAMS, `Bound param count ${params.length} exceeds ${MAX_D1_BOUND_PARAMS}`);
    queryLog.push({ sql, paramCount: params.length });

    // gw_workspaces
    if (sql.startsWith('INSERT INTO gw_workspaces')) {
      const [id, name, owner_user_id, default_stack_id, retention_days, created_at] = params;
      const existing = tables.gw_workspaces.get(id);
      if (!existing) {
        tables.gw_workspaces.set(id, { id, name, owner_user_id, default_stack_id, retention_days, created_at });
        return { meta: { changes: 1 } };
      }
      if (existing.owner_user_id === owner_user_id) {
        tables.gw_workspaces.set(id, { ...existing, name, default_stack_id, retention_days });
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.includes('FROM gw_workspaces WHERE id = ?')) {
      const row = tables.gw_workspaces.get(params[0]);
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        ownerUserId: row.owner_user_id,
        defaultStackId: row.default_stack_id,
        retentionDays: row.retention_days,
        createdAt: row.created_at
      };
    }

    // gw_devices
    if (sql.startsWith('INSERT INTO gw_devices')) {
      const [id, workspace_id, user_id, label, platform, pubkey_ed25519, role, created_at] = params;
      if (tables.gw_devices.has(id)) throw new Error('UNIQUE constraint failed: gw_devices.id');
      tables.gw_devices.set(id, {
        id, workspace_id, user_id, label, platform, pubkey_ed25519, role,
        revoked: 0, last_seen_at: null, created_at
      });
      return { meta: { changes: 1 } };
    }
    if (sql.includes('FROM gw_devices WHERE id = ? AND workspace_id = ?')) {
      const row = tables.gw_devices.get(params[0]);
      if (!row || row.workspace_id !== params[1]) return null;
      return {
        id: row.id,
        workspaceId: row.workspace_id,
        userId: row.user_id,
        label: row.label,
        platform: row.platform,
        pubkeyEd25519: row.pubkey_ed25519,
        role: row.role,
        revoked: row.revoked,
        lastSeenAt: row.last_seen_at,
        createdAt: row.created_at
      };
    }
    if (sql.includes('FROM gw_devices WHERE workspace_id = ?')) {
      const [wsId, limit] = params;
      const excludeRevoked = sql.includes('AND revoked = 0');
      const results = [...tables.gw_devices.values()]
        .filter(d => d.workspace_id === wsId && (!excludeRevoked || d.revoked === 0))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, limit)
        .map(row => ({
          id: row.id,
          workspaceId: row.workspace_id,
          userId: row.user_id,
          label: row.label,
          platform: row.platform,
          pubkeyEd25519: row.pubkey_ed25519,
          role: row.role,
          revoked: row.revoked,
          lastSeenAt: row.last_seen_at,
          createdAt: row.created_at
        }));
      return { results };
    }
    if (sql.startsWith('UPDATE gw_devices SET revoked = 1')) {
      const [id, wsId] = params;
      const row = tables.gw_devices.get(id);
      if (row && row.workspace_id === wsId && row.revoked === 0) {
        row.revoked = 1;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.startsWith('UPDATE gw_devices SET last_seen_at = ?')) {
      const [seenAt, id, wsId] = params;
      const row = tables.gw_devices.get(id);
      if (row && row.workspace_id === wsId && row.revoked === 0) {
        row.last_seen_at = seenAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }

    // gw_agent_runs
    if (sql.startsWith('INSERT INTO gw_agent_runs')) {
      const [
        id, workspace_id, conversation_id, status, modeVal, step_count, tool_call_count,
        error_streak, snapshot_json, last_event_seq, expires_at, created_at, updated_at
      ] = params;
      const existing = tables.gw_agent_runs.get(id);
      if (!existing) {
        tables.gw_agent_runs.set(id, {
          id, workspace_id, conversation_id, status, mode: modeVal, step_count,
          tool_call_count, error_streak, snapshot_json, last_event_seq, expires_at,
          created_at, updated_at
        });
        return { meta: { changes: 1 } };
      }
      if (existing.workspace_id === workspace_id) {
        tables.gw_agent_runs.set(id, {
          ...existing,
          status, mode: modeVal, step_count, tool_call_count, error_streak,
          snapshot_json, last_event_seq, expires_at, updated_at
        });
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.includes('FROM gw_agent_runs WHERE id = ? AND workspace_id = ?')) {
      const row = tables.gw_agent_runs.get(params[0]);
      if (!row || row.workspace_id !== params[1]) return null;
      return {
        id: row.id,
        workspaceId: row.workspace_id,
        conversationId: row.conversation_id,
        status: row.status,
        mode: row.mode,
        stepCount: row.step_count,
        toolCallCount: row.tool_call_count,
        errorStreak: row.error_streak,
        snapshotJson: row.snapshot_json,
        lastEventSeq: row.last_event_seq,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      };
    }
    if (sql.startsWith("UPDATE gw_agent_runs SET status = 'running'")) {
      const [updatedAt, id, wsId, nowStr] = params;
      const row = tables.gw_agent_runs.get(id);
      if (
        row &&
        row.workspace_id === wsId &&
        row.status === 'awaiting_approval' &&
        (row.expires_at === null || row.expires_at > nowStr)
      ) {
        row.status = 'running';
        row.updated_at = updatedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.startsWith("UPDATE gw_agent_runs SET status = 'expired', updated_at = ? WHERE id = ?")) {
      const [updatedAt, id, wsId] = params;
      const row = tables.gw_agent_runs.get(id);
      if (row && row.workspace_id === wsId && row.status === 'awaiting_approval') {
        row.status = 'expired';
        row.updated_at = updatedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.startsWith('SELECT id, workspace_id AS workspaceId, expires_at AS expiresAt FROM gw_agent_runs')) {
      const hasWs = sql.includes('workspace_id = ?');
      const nowStr = params[0];
      const wsId = hasWs ? params[1] : null;
      const limit = hasWs ? params[2] : params[1];
      const results = [...tables.gw_agent_runs.values()]
        .filter(r =>
          r.status === 'awaiting_approval' &&
          r.expires_at !== null &&
          r.expires_at <= nowStr &&
          (!hasWs || r.workspace_id === wsId)
        )
        .sort((a, b) => a.expires_at.localeCompare(b.expires_at))
        .slice(0, limit)
        .map(r => ({ id: r.id, workspaceId: r.workspace_id, expiresAt: r.expires_at }));
      return { results };
    }
    if (sql.startsWith("UPDATE gw_agent_runs SET status = 'expired', updated_at = ? WHERE status = 'awaiting_approval'")) {
      const hasWs = sql.includes('workspace_id = ?');
      const [updatedAt, nowStr] = params;
      const wsId = hasWs ? params[2] : null;
      let changes = 0;
      for (const row of tables.gw_agent_runs.values()) {
        if (
          row.status === 'awaiting_approval' &&
          row.expires_at !== null &&
          row.expires_at <= nowStr &&
          (!hasWs || row.workspace_id === wsId)
        ) {
          row.status = 'expired';
          row.updated_at = updatedAt;
          changes += 1;
        }
      }
      return { meta: { changes } };
    }
    if (sql.startsWith('UPDATE gw_agent_runs SET last_event_seq')) {
      const [seqCmp, seqSet, updatedAt, id, wsId] = params;
      const row = tables.gw_agent_runs.get(id);
      if (row && row.workspace_id === wsId) {
        if (row.last_event_seq < seqCmp) row.last_event_seq = seqSet;
        row.updated_at = updatedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }

    // gw_approvals
    if (sql.startsWith('INSERT INTO gw_approvals')) {
      const [id, run_id, workspace_id, tool_name, risk_level, args_preview_json, idempotency_key, expires_at, created_at] = params;
      for (const existing of tables.gw_approvals.values()) {
        if (existing.idempotency_key === idempotency_key) {
          throw new Error('UNIQUE constraint failed: gw_approvals.idempotency_key');
        }
      }
      tables.gw_approvals.set(id, {
        id, run_id, workspace_id, tool_name, risk_level, args_preview_json,
        idempotency_key, decision: null, decided_by_device: null, expires_at,
        decided_at: null, created_at
      });
      return { meta: { changes: 1 } };
    }
    if (sql.includes('FROM gw_approvals WHERE id = ? AND workspace_id = ?')) {
      const row = tables.gw_approvals.get(params[0]);
      if (!row || row.workspace_id !== params[1]) return null;
      return {
        id: row.id,
        runId: row.run_id,
        workspaceId: row.workspace_id,
        toolName: row.tool_name,
        riskLevel: row.risk_level,
        argsPreviewJson: row.args_preview_json,
        idempotencyKey: row.idempotency_key,
        decision: row.decision,
        decidedByDevice: row.decided_by_device,
        expiresAt: row.expires_at,
        decidedAt: row.decided_at,
        createdAt: row.created_at
      };
    }
    if (sql.startsWith('UPDATE gw_approvals SET decision = ?, decided_by_device = ?, decided_at = ?')) {
      const [decision, device, decidedAt, id, runId, wsId, nowStr] = params;
      const row = tables.gw_approvals.get(id);
      if (
        row &&
        row.run_id === runId &&
        row.workspace_id === wsId &&
        row.decision === null &&
        row.expires_at > nowStr
      ) {
        row.decision = decision;
        row.decided_by_device = device;
        row.decided_at = decidedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.startsWith("UPDATE gw_approvals SET decision = 'expired', decided_at = ? WHERE run_id = ?")) {
      const [decidedAt, runId, wsId] = params;
      let changes = 0;
      for (const row of tables.gw_approvals.values()) {
        if (row.run_id === runId && row.workspace_id === wsId && row.decision === null) {
          row.decision = 'expired';
          row.decided_at = decidedAt;
          changes += 1;
        }
      }
      return { meta: { changes } };
    }
    if (sql.startsWith("UPDATE gw_approvals SET decision = 'expired', decided_at = ? WHERE decision IS NULL")) {
      const hasWs = sql.includes('workspace_id = ?');
      const [decidedAt, nowStr] = params;
      const wsId = hasWs ? params[2] : null;
      let changes = 0;
      for (const row of tables.gw_approvals.values()) {
        if (row.decision === null && row.expires_at <= nowStr && (!hasWs || row.workspace_id === wsId)) {
          row.decision = 'expired';
          row.decided_at = decidedAt;
          changes += 1;
        }
      }
      return { meta: { changes } };
    }

    // gw_tool_executions
    if (sql.startsWith('INSERT INTO gw_tool_executions')) {
      const [idempotency_key, run_id, tool_name, started_at] = params;
      if (tables.gw_tool_executions.has(idempotency_key)) {
        return { meta: { changes: 0 } };
      }
      tables.gw_tool_executions.set(idempotency_key, {
        idempotency_key, run_id, tool_name, status: 'started',
        result_json: null, started_at, finished_at: null
      });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith('UPDATE gw_tool_executions SET status = ?, result_json = ?, finished_at = ?')) {
      const [status, resultJson, finishedAt, key] = params;
      const row = tables.gw_tool_executions.get(key);
      if (row && row.status === 'started') {
        row.status = status;
        row.result_json = resultJson;
        row.finished_at = finishedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.startsWith("UPDATE gw_tool_executions SET status = 'unknown_outcome'")) {
      const [resultJson, finishedAt, key] = params;
      const row = tables.gw_tool_executions.get(key);
      if (row && row.status === 'started') {
        row.status = 'unknown_outcome';
        row.result_json = resultJson;
        row.finished_at = finishedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.includes('FROM gw_tool_executions WHERE idempotency_key = ?')) {
      const row = tables.gw_tool_executions.get(params[0]);
      if (!row) return null;
      return {
        idempotencyKey: row.idempotency_key,
        runId: row.run_id,
        toolName: row.tool_name,
        status: row.status,
        resultJson: row.result_json,
        startedAt: row.started_at,
        finishedAt: row.finished_at
      };
    }

    // gw_process_events
    if (sql.startsWith('INSERT INTO gw_process_events')) {
      let run_id, event_seq, workspace_id, type, status, title, tool, provider, model, credential_group, duration_ms, payload_json, created_at;
      if (sql.includes('SELECT COALESCE(MAX(event_seq), 0) + 1')) {
        let runForMax;
        [
          run_id, runForMax, workspace_id, type, status, title, tool,
          provider, model, credential_group, duration_ms, payload_json, created_at
        ] = params;
        let maxSeq = 0;
        for (const ev of tables.gw_process_events.values()) {
          if (ev.run_id === runForMax && ev.event_seq > maxSeq) maxSeq = ev.event_seq;
        }
        event_seq = maxSeq + 1;
      } else {
        [
          run_id, event_seq, workspace_id, type, status, title, tool,
          provider, model, credential_group, duration_ms, payload_json, created_at
        ] = params;
      }
      const pk = `${run_id}::${event_seq}`;
      if (tables.gw_process_events.has(pk)) throw new Error('UNIQUE constraint failed: gw_process_events');
      tables.gw_process_events.set(pk, {
        run_id, event_seq, workspace_id, type, status, title, tool,
        provider, model, credential_group, duration_ms, payload_json, created_at
      });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith('SELECT MAX(event_seq) AS eventSeq FROM gw_process_events')) {
      const [runId, wsId] = params;
      let maxSeq = null;
      for (const ev of tables.gw_process_events.values()) {
        if (ev.run_id === runId && ev.workspace_id === wsId) {
          if (maxSeq === null || ev.event_seq > maxSeq) maxSeq = ev.event_seq;
        }
      }
      return { eventSeq: maxSeq };
    }
    if (sql.includes('FROM gw_process_events WHERE workspace_id = ? AND run_id = ? AND event_seq > ?')) {
      const [wsId, runId, seq, limit] = params;
      const results = [...tables.gw_process_events.values()]
        .filter(ev => ev.workspace_id === wsId && ev.run_id === runId && ev.event_seq > seq)
        .sort((a, b) => a.event_seq - b.event_seq)
        .slice(0, limit)
        .map(ev => ({
          runId: ev.run_id,
          eventSeq: ev.event_seq,
          workspaceId: ev.workspace_id,
          type: ev.type,
          status: ev.status,
          title: ev.title,
          tool: ev.tool,
          provider: ev.provider,
          model: ev.model,
          credentialGroup: ev.credential_group,
          durationMs: ev.duration_ms,
          payloadJson: ev.payload_json,
          createdAt: ev.created_at
        }));
      return { results };
    }
    if (sql.startsWith('DELETE FROM gw_process_events')) {
      const hasWs = sql.includes('workspace_id = ?');
      const wsId = hasWs ? params[0] : null;
      const cutoff = hasWs ? params[1] : params[0];
      let changes = 0;
      for (const [k, ev] of tables.gw_process_events.entries()) {
        if (ev.created_at < cutoff && (!hasWs || ev.workspace_id === wsId)) {
          tables.gw_process_events.delete(k);
          changes += 1;
        }
      }
      return { meta: { changes } };
    }

    // gw_visual_nodes
    if (sql.startsWith('INSERT INTO gw_visual_nodes')) {
      const [id, run_id, workspace_id, node_type, status, title, meta_json, updated_at] = params;
      const pk = `${run_id}::${id}`;
      const existing = tables.gw_visual_nodes.get(pk);
      if (!existing || existing.workspace_id === workspace_id) {
        tables.gw_visual_nodes.set(pk, {
          id, run_id, workspace_id, node_type, status, title, meta_json, updated_at
        });
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.includes('FROM gw_visual_nodes WHERE workspace_id = ? AND run_id = ?')) {
      const [wsId, runId, limit] = params;
      const results = [...tables.gw_visual_nodes.values()]
        .filter(n => n.workspace_id === wsId && n.run_id === runId)
        .sort((a, b) => a.updated_at.localeCompare(b.updated_at))
        .slice(0, limit)
        .map(n => ({
          id: n.id,
          runId: n.run_id,
          workspaceId: n.workspace_id,
          nodeType: n.node_type,
          status: n.status,
          title: n.title,
          metaJson: n.meta_json,
          updatedAt: n.updated_at
        }));
      return { results };
    }

    // gw_eval_runs
    if (sql.startsWith('INSERT INTO gw_eval_runs')) {
      const [id, suite, passedFlag, score, details_json, created_at] = params;
      tables.gw_eval_runs.set(id, { id, suite, passed: passedFlag, score, details_json, created_at });
      return { meta: { changes: 1 } };
    }
    if (sql.includes('FROM gw_eval_runs')) {
      const hasSuite = sql.includes('WHERE suite = ?');
      const suite = hasSuite ? params[0] : null;
      const limit = hasSuite ? params[1] : params[0];
      const results = [...tables.gw_eval_runs.values()]
        .filter(e => !hasSuite || e.suite === suite)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, limit)
        .map(e => ({
          id: e.id,
          suite: e.suite,
          passed: e.passed,
          score: e.score,
          detailsJson: e.details_json,
          createdAt: e.created_at
        }));
      return { results };
    }

    // gw_logs
    if (sql.startsWith('INSERT OR REPLACE INTO gw_logs')) {
      const [id, ts, level, source, grp, provider, model, status, latency_ms, message, detail] = params;
      tables.gw_logs.set(id, { id, ts, level, source, grp, provider, model, status, latency_ms, message, detail });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith('SELECT') && sql.includes('FROM gw_logs')) {
      const limit = params[params.length - 1];
      const results = [...tables.gw_logs.values()]
        .sort((a, b) => b.ts.localeCompare(a.ts))
        .slice(0, limit)
        .map(l => ({
          id: l.id,
          ts: l.ts,
          level: l.level,
          source: l.source,
          group: l.grp,
          provider: l.provider,
          model: l.model,
          status: l.status,
          latencyMs: l.latency_ms,
          message: l.message,
          detail: l.detail
        }));
      return { results };
    }
    if (sql.startsWith('DELETE FROM gw_logs WHERE ts < ?')) {
      const [cutoff] = params;
      let changes = 0;
      for (const [id, row] of tables.gw_logs.entries()) {
        if (row.ts < cutoff) {
          tables.gw_logs.delete(id);
          changes += 1;
        }
      }
      return { meta: { changes } };
    }

    throw new Error(`MockD1 unsupported SQL (${mode}): ${sql}`);
  }

  return {
    tables,
    queryLog,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() {
          return execute(sql, bound, 'first');
        },
        async all() {
          return execute(sql, bound, 'all');
        },
        async run() {
          return execute(sql, bound, 'run');
        }
      };
      return stmt;
    }
  };
}

async function main() {
  /* ------------------------------------------------------------------------ */
  /* 1. Schema SQL Validity (0001_init.sql + 0002_companion_v2.sql)           */
  /* ------------------------------------------------------------------------ */
  const sql0001 = fs.readFileSync(path.join(ROOT, 'migrations', '0001_init.sql'), 'utf-8');
  const sql0002 = fs.readFileSync(path.join(ROOT, 'migrations', '0002_companion_v2.sql'), 'utf-8');

  const expectedV2Tables = [
    'gw_workspaces',
    'gw_devices',
    'gw_agent_runs',
    'gw_approvals',
    'gw_tool_executions',
    'gw_process_events',
    'gw_visual_nodes',
    'gw_eval_runs'
  ];
  for (const table of expectedV2Tables) {
    assert.match(
      sql0002,
      new RegExp(`CREATE TABLE IF NOT EXISTS\\s+${table}\\s*\\(`),
      `0002_companion_v2.sql defines ${table}`
    );
  }
  const expectedIndexes = [
    'idx_gw_workspaces_owner',
    'idx_gw_devices_workspace_revoked',
    'idx_gw_agent_runs_workspace_status',
    'idx_gw_agent_runs_workspace_created',
    'idx_gw_agent_runs_expires',
    'idx_gw_approvals_workspace_run',
    'idx_gw_approvals_expires',
    'idx_gw_tool_executions_run_status',
    'idx_gw_process_events_workspace_run_seq',
    'idx_gw_process_events_created',
    'idx_gw_visual_nodes_workspace_run',
    'idx_gw_eval_runs_suite_created'
  ];
  for (const idx of expectedIndexes) {
    assert.match(
      sql0002,
      new RegExp(`CREATE INDEX IF NOT EXISTS\\s+${idx}\\s+ON\\s+`),
      `0002_companion_v2.sql defines index ${idx}`
    );
  }

  let sqliteValidated = false;
  try {
    const sqlite = await import('node:sqlite');
    const db = new sqlite.DatabaseSync(':memory:');
    db.exec(sql0001);
    db.exec(sql0002);
    // Re-run 0002 to prove idempotency
    db.exec(sql0002);
    const createdTables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name)
    );
    const createdIndexes = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(r => r.name)
    );
    for (const t of expectedV2Tables) {
      assert.ok(createdTables.has(t), `SQLite created table ${t}`);
    }
    for (const idx of expectedIndexes) {
      assert.ok(createdIndexes.has(idx), `SQLite created index ${idx}`);
    }
    db.close();
    sqliteValidated = true;
  } catch (err) {
    if (err?.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw err;
  }
  pass('schema SQL validity', `8 v2 tables + ${expectedIndexes.length} indexes (sqlite_exec=${sqliteValidated})`);

  /* ------------------------------------------------------------------------ */
  /* 2. Workspaces & Devices + Workspace Isolation                            */
  /* ------------------------------------------------------------------------ */
  const mockD1 = createMockD1();
  const env = { SOUL_DB: mockD1, GATEWAY_KV: createMockKv() };
  assert.equal(hasD1(env), true, 'hasD1 detects mock D1');

  const wsA = await createWorkspace(env, { id: 'ws_a', name: 'Workspace A', ownerUserId: 'usr_1' });
  const wsB = await createWorkspace(env, { id: 'ws_b', name: 'Workspace B', ownerUserId: 'usr_2' });
  assert.equal(wsA.ok, true);
  assert.equal(wsB.ok, true);
  assert.equal((await getWorkspace(env, 'ws_a')).ownerUserId, 'usr_1');

  const devRes = await createDevice(env, {
    id: 'dev_1',
    workspaceId: 'ws_a',
    userId: 'usr_1',
    label: 'Pixel 9 Pro',
    platform: 'android_play',
    pubkeyEd25519: 'ed25519:abc123',
    role: 'admin'
  });
  assert.equal(devRes.ok, true);
  assert.equal(devRes.device.revoked, false);
  assert.equal(await getDevice(env, 'ws_b', 'dev_1'), null, 'cross-workspace getDevice returns null');
  assert.equal((await revokeDevice(env, 'ws_b', 'dev_1')).code, 'device_not_found');

  const touchedBefore = await touchDeviceLastSeen(env, 'ws_a', 'dev_1', '2026-12-26T10:00:00.000Z');
  assert.equal(touchedBefore, true);

  const revoked = await revokeDevice(env, 'ws_a', 'dev_1');
  assert.equal(revoked.ok, true);
  assert.equal(revoked.revoked, true);
  assert.equal((await listWorkspaceDevices(env, 'ws_a')).length, 0);
  assert.equal((await listWorkspaceDevices(env, 'ws_a', { includeRevoked: true })).length, 1);
  assert.equal(await touchDeviceLastSeen(env, 'ws_a', 'dev_1'), false);
  pass('workspaces & devices isolation/revocation');

  /* ------------------------------------------------------------------------ */
  /* 3. 256 KB Snapshot Cap (`approval_state_too_large`) + Secret Redaction   */
  /* ------------------------------------------------------------------------ */
  const baseNowMs = Date.parse('2026-12-26T12:00:00.000Z');
  const futureExpiry = new Date(baseNowMs + 15 * 60 * 1000).toISOString();

  const smallSave = await saveAgentRunSnapshot(env, {
    id: 'run_cap_1',
    workspaceId: 'ws_a',
    conversationId: 'conv_1',
    status: 'awaiting_approval',
    mode: 'ask',
    snapshot: {
      messages: [{ role: 'user', content: 'Use key sk-test-secret-9876543210 safely' }],
      pendingTool: { name: 'file_write', args: { path: 'notes.txt', content: 'hi' } }
    },
    expiresAt: futureExpiry,
    createdAt: new Date(baseNowMs).toISOString(),
    updatedAt: new Date(baseNowMs).toISOString()
  });
  assert.equal(smallSave.ok, true);
  assert.ok(!smallSave.run.snapshotJson.includes('sk-test-secret-9876543210'), 'secret redacted from snapshot');
  assert.ok(smallSave.run.snapshotJson.includes('[REDACTED]'));
  assert.equal(await getAgentRunSnapshot(env, 'ws_b', 'run_cap_1'), null, 'cross-workspace snapshot hidden');

  // Test exact 256 KB limit boundary: 256 KB ok, 256 KB + 1 byte rejected (including multi-byte UTF-8)
  const overhead = utf8ByteLength(JSON.stringify({ blob: '' }));
  const exactPayload = 'a'.repeat(SNAPSHOT_MAX_BYTES - overhead);
  const exactSave = await saveAgentRunSnapshot(env, {
    id: 'run_exact_256k',
    workspaceId: 'ws_a',
    conversationId: 'conv_1',
    status: 'awaiting_approval',
    mode: 'ask',
    snapshot: { blob: exactPayload },
    expiresAt: futureExpiry
  });
  assert.equal(exactSave.ok, true, 'exactly 256 KB snapshot succeeds');
  assert.equal(exactSave.bytes, SNAPSHOT_MAX_BYTES);

  const oversizeSave = await saveAgentRunSnapshot(env, {
    id: 'run_cap_1',
    workspaceId: 'ws_a',
    conversationId: 'conv_1',
    status: 'awaiting_approval',
    mode: 'ask',
    snapshot: { blob: 'é'.repeat(SNAPSHOT_MAX_BYTES) }, // 2 bytes per char -> 512 KB
    expiresAt: futureExpiry
  });
  assert.equal(oversizeSave.ok, false);
  assert.equal(oversizeSave.code, 'approval_state_too_large');
  assert.equal(oversizeSave.error.code, 'approval_state_too_large');
  assert.equal(oversizeSave.status, 413);
  assert.ok(oversizeSave.actualBytes > SNAPSHOT_MAX_BYTES);

  // Previous valid snapshot for run_cap_1 must remain intact
  const intact = await getAgentRunSnapshot(env, 'ws_a', 'run_cap_1');
  assert.equal(intact.snapshot.pendingTool.name, 'file_write');
  pass('256 KB snapshot cap & secret redaction', `cap=${SNAPSHOT_MAX_BYTES} bytes`);

  /* ------------------------------------------------------------------------ */
  /* 4. Atomic CAS Single-Claim Lock (`awaiting_approval -> running`)         */
  /* ------------------------------------------------------------------------ */
  const aprCreate = await createApprovalRequest(env, {
    id: 'apr_1',
    runId: 'run_cap_1',
    workspaceId: 'ws_a',
    toolName: 'file_write',
    riskLevel: 'consequential',
    argsPreview: { path: 'notes.txt', token: 'AIzaSyTestSecretKey12345' },
    idempotencyKey: 'run_cap_1:step_1:call_001',
    expiresAt: futureExpiry,
    createdAt: new Date(baseNowMs).toISOString()
  });
  assert.equal(aprCreate.ok, true);
  assert.ok(!aprCreate.approval.argsPreviewJson.includes('AIzaSyTestSecretKey12345'));

  const claims = await Promise.all([1, 2, 3, 4, 5].map(i =>
    claimPendingApproval(env, {
      workspaceId: 'ws_a',
      runId: 'run_cap_1',
      approvalId: 'apr_1',
      decision: 'approve',
      decidedByDevice: `dev_${i}`,
      nowIso: new Date(baseNowMs + 1000).toISOString()
    })
  ));
  const winners = claims.filter(c => c.claimed === true);
  const conflicts = claims.filter(c => c.claimed === false && c.code === 'already_claimed');
  assert.equal(winners.length, 1, 'exactly 1 concurrent caller wins CAS claim');
  assert.equal(conflicts.length, 4, 'other 4 callers receive 409 already_claimed');
  assert.equal(winners[0].run.status, 'running');
  assert.equal(winners[0].approval.decision, 'approve');
  pass('atomic CAS single-claim lock', '1 winner / 4 conflicts out of 5 concurrent claims');

  /* ------------------------------------------------------------------------ */
  /* 5. Expired TTL Sweep returning 410-ready state                           */
  /* ------------------------------------------------------------------------ */
  const pastExpiry = new Date(baseNowMs - 60_000).toISOString();
  await saveAgentRunSnapshot(env, {
    id: 'run_expired_1',
    workspaceId: 'ws_a',
    conversationId: 'conv_2',
    status: 'awaiting_approval',
    mode: 'ask',
    snapshot: { step: 1 },
    expiresAt: pastExpiry
  });
  await createApprovalRequest(env, {
    id: 'apr_exp_1',
    runId: 'run_expired_1',
    workspaceId: 'ws_a',
    toolName: 'file_delete',
    riskLevel: 'consequential',
    argsPreview: { path: 'old.txt' },
    idempotencyKey: 'run_expired_1:step_1:call_001',
    expiresAt: pastExpiry
  });

  const expiredClaim = await claimPendingApproval(env, {
    workspaceId: 'ws_a',
    runId: 'run_expired_1',
    approvalId: 'apr_exp_1',
    decision: 'approve',
    nowIso: new Date(baseNowMs).toISOString()
  });
  assert.equal(expiredClaim.ok, false);
  assert.equal(expiredClaim.expired, true);
  assert.equal(expiredClaim.status, 410);
  assert.equal(expiredClaim.code, 'approval_expired');
  assert.equal((await getApprovalRequest(env, 'ws_a', 'apr_exp_1')).decision, 'expired');

  // Batch TTL sweep on another stale run + active run
  await saveAgentRunSnapshot(env, {
    id: 'run_expired_2',
    workspaceId: 'ws_a',
    conversationId: 'conv_3',
    status: 'awaiting_approval',
    mode: 'ask',
    snapshot: { step: 2 },
    expiresAt: pastExpiry
  });
  await createApprovalRequest(env, {
    id: 'apr_exp_2',
    runId: 'run_expired_2',
    workspaceId: 'ws_a',
    toolName: 'exec',
    riskLevel: 'consequential',
    argsPreview: { cmd: 'ls' },
    idempotencyKey: 'run_expired_2:step_1:call_001',
    expiresAt: pastExpiry
  });
  await saveAgentRunSnapshot(env, {
    id: 'run_active_1',
    workspaceId: 'ws_a',
    conversationId: 'conv_4',
    status: 'awaiting_approval',
    mode: 'ask',
    snapshot: { step: 1 },
    expiresAt: futureExpiry
  });

  const sweep = await sweepExpiredApprovals(env, {
    workspaceId: 'ws_a',
    nowIso: new Date(baseNowMs).toISOString()
  });
  assert.equal(sweep.ok, true);
  assert.equal(sweep.httpStatus, 410);
  assert.equal(sweep.code, 'approval_expired');
  assert.equal(sweep.expiredRuns, 1);
  assert.equal(sweep.expiredApprovals, 1);
  assert.deepEqual(sweep.expiredRunIds, ['run_expired_2']);
  assert.equal((await getAgentRunSnapshot(env, 'ws_a', 'run_active_1')).status, 'awaiting_approval');
  pass('expired TTL sweep & 410-ready state');

  /* ------------------------------------------------------------------------ */
  /* 6. Tool Executions (`start` / `complete` / `unknown_outcome`)            */
  /* ------------------------------------------------------------------------ */
  const key1 = 'run_cap_1:step_1:call_001';
  const start1 = await startToolExecution(env, { idempotencyKey: key1, runId: 'run_cap_1', toolName: 'file_write' });
  assert.equal(start1.ok, true);
  assert.equal(start1.started, true);
  assert.equal(start1.duplicate, false);

  const dupStart1 = await startToolExecution(env, { idempotencyKey: key1, runId: 'run_cap_1', toolName: 'file_write' });
  assert.equal(dupStart1.ok, false);
  assert.equal(dupStart1.duplicate, true);
  assert.equal(dupStart1.status, 'started');

  const comp1 = await completeToolExecution(env, {
    idempotencyKey: key1,
    status: 'completed',
    result: { bytesWritten: 42 }
  });
  assert.equal(comp1.ok, true);
  assert.equal(comp1.status, 'completed');
  assert.equal(comp1.execution.result.bytesWritten, 42);

  // Unknown outcome fail-closed test
  const key2 = 'run_cap_1:step_2:call_002';
  await startToolExecution(env, { idempotencyKey: key2, runId: 'run_cap_1', toolName: 'exec' });
  const unk = await markToolExecutionUnknownOutcome(env, {
    idempotencyKey: key2,
    reason: 'worker_aborted_mid_exec'
  });
  assert.equal(unk.ok, true);
  assert.equal(unk.status, 'unknown_outcome');
  assert.equal(unk.code, 'unknown_outcome');

  // Cannot complete or restart after unknown_outcome
  const lateComplete = await completeToolExecution(env, { idempotencyKey: key2, status: 'completed', result: { ok: true } });
  assert.equal(lateComplete.ok, false);
  assert.equal(lateComplete.changed, 0);
  assert.equal((await getToolExecution(env, key2)).status, 'unknown_outcome');
  const retryUnk = await startToolExecution(env, { idempotencyKey: key2, runId: 'run_cap_1', toolName: 'exec' });
  assert.equal(retryUnk.duplicate, true);
  assert.equal(retryUnk.status, 'unknown_outcome');
  pass('tool execution idempotency & unknown_outcome fail-closed marker');

  /* ------------------------------------------------------------------------ */
  /* 7. Process Events (`event_seq`, replay query, 30-day TTL prune)          */
  /* ------------------------------------------------------------------------ */
  const oldIso = new Date(baseNowMs - 35 * 86_400_000).toISOString();
  const recentIso = new Date(baseNowMs - 1 * 86_400_000).toISOString();

  const ev1 = await appendProcessEvent(env, {
    runId: 'run_cap_1', workspaceId: 'ws_a', type: 'plan', status: 'done', title: 'Step 1', createdAt: oldIso
  });
  const ev2 = await appendProcessEvent(env, {
    runId: 'run_cap_1', workspaceId: 'ws_a', type: 'tool', status: 'running', title: 'Run tool', tool: 'file_write', createdAt: oldIso
  });
  const ev3 = await appendProcessEvent(env, {
    runId: 'run_cap_1', workspaceId: 'ws_a', type: 'approval', status: 'done', title: 'Approved', createdAt: recentIso
  });
  const ev4 = await appendProcessEvent(env, {
    runId: 'run_cap_1', workspaceId: 'ws_a', type: 'answer', status: 'done', title: 'Finished gw_tok_secret12345', createdAt: recentIso
  });
  assert.deepEqual([ev1.eventSeq, ev2.eventSeq, ev3.eventSeq, ev4.eventSeq], [1, 2, 3, 4]);
  assert.equal((await getAgentRunSnapshot(env, 'ws_a', 'run_cap_1')).lastEventSeq, 4);

  const replay = await queryProcessEventsSince(env, 'ws_a', 'run_cap_1', { lastEventSeq: 2 });
  assert.deepEqual(replay.map(e => e.eventSeq), [3, 4]);
  assert.ok(!replay[1].title.includes('gw_tok_secret12345'));
  assert.deepEqual(await queryProcessEventsSince(env, 'ws_b', 'run_cap_1', { lastEventSeq: 0 }), []);

  const prunedEvents = await pruneOldProcessEvents(env, { retentionDays: 30, nowMs: baseNowMs });
  assert.equal(prunedEvents.ok, true);
  assert.equal(prunedEvents.deleted, 2);
  const remaining = await queryProcessEventsSince(env, 'ws_a', 'run_cap_1', { lastEventSeq: 0 });
  assert.deepEqual(remaining.map(e => e.eventSeq), [3, 4]);

  // 30-day log prune
  await insertGatewayLog(env, { id: 'log_old', ts: oldIso, level: 'info', source: 'edge', message: 'old' });
  await insertGatewayLog(env, { id: 'log_new', ts: recentIso, level: 'info', source: 'edge', message: 'new' });
  const prunedLogs = await pruneLogsByAge(env, { retentionDays: 30, nowMs: baseNowMs });
  assert.equal(prunedLogs.ok, true);
  assert.equal(prunedLogs.deleted, 1);
  assert.deepEqual((await queryRecentLogs(env)).map(l => l.id), ['log_new']);
  pass('process_events monotonic seq, replay query & 30d TTL prune');

  /* ------------------------------------------------------------------------ */
  /* 8. Visual Nodes, Eval Runs & <= 100 Bound Param Verification             */
  /* ------------------------------------------------------------------------ */
  await upsertVisualNode(env, {
    id: 'node_1', runId: 'run_cap_1', workspaceId: 'ws_a',
    nodeType: 'goal', status: 'completed', title: 'Write notes.txt', meta: { step: 1 }
  });
  const nodes = await listVisualNodes(env, 'ws_a', 'run_cap_1');
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].meta.step, 1);

  await recordEvalRun(env, {
    id: 'eval_1', suite: 'failover', passed: true, score: 1.0, details: { cases: 10 }
  });
  const evals = await listEvalRuns(env, { suite: 'failover' });
  assert.equal(evals.length, 1);
  assert.equal(evals[0].passed, true);

  assert.ok(mockD1.queryLog.every(q => q.paramCount <= MAX_D1_BOUND_PARAMS), 'all D1 queries <= 100 params');
  pass('visual nodes, eval runs & <=100 bound params check', `${mockD1.queryLog.length} queries checked`);

  /* ------------------------------------------------------------------------ */
  /* 9. state.js KV Fallback, Debounced KV Writes & D1 Offload Hooks          */
  /* ------------------------------------------------------------------------ */
  clearD1OffloadHooks();

  // Environment WITHOUT SOUL_DB (KV-only fallback)
  const kvOnlyEnv = { GATEWAY_KV: createMockKv() };
  assert.equal(hasD1Binding(kvOnlyEnv), false);
  const noD1Result = await offloadToD1(kvOnlyEnv, 'onStateSaved', {});
  assert.equal(noD1Result.ok, false);
  assert.equal(noD1Result.reason, 'no_d1');

  const store = await getStore(kvOnlyEnv);
  store.state.overrides.routing = { defaultGroup: 'free' };
  await saveState(kvOnlyEnv, { immediate: true });
  assert.ok(kvOnlyEnv.GATEWAY_KV.data.has(STATE_KEY));
  assert.equal(kvOnlyEnv.GATEWAY_KV.puts, 1);

  // Rapid debounced writes coalesce instead of burning KV 1k/day quota
  for (let i = 0; i < 5; i += 1) {
    store.state.runtime.groups = { free: { rpm: i + 1 } };
    await saveState(kvOnlyEnv, { immediate: false, debounceMs: 5000, minIntervalMs: 60000 });
  }
  const metricsBeforeFlush = await getKvWriteMetrics(kvOnlyEnv);
  assert.equal(metricsBeforeFlush.totalKvPuts, 1, 'rapid debounced saves did not write eagerly to KV');
  assert.equal(metricsBeforeFlush.coalescedWrites, 4, '4 repeated saves coalesced');
  assert.deepEqual(metricsBeforeFlush.pendingKeys, [STATE_KEY]);

  const flushed = await flushDebouncedKvWrites(kvOnlyEnv);
  assert.equal(flushed.flushedCount, 1);
  assert.equal(kvOnlyEnv.GATEWAY_KV.puts, 2);
  const persistedState = await kvOnlyEnv.GATEWAY_KV.get(STATE_KEY, 'json');
  assert.equal(persistedState.runtime.groups.free.rpm, 5);

  // Optional D1 offload hooks work when SOUL_DB is present
  let hookCalls = 0;
  registerD1OffloadHooks({
    async onStateSaved(_env, stateObj) {
      hookCalls += 1;
      return { savedAt: stateObj.updatedAt };
    }
  });
  const d1KvEnv = { GATEWAY_KV: createMockKv(), SOUL_DB: mockD1 };
  assert.equal(hasD1Binding(d1KvEnv), true);
  await saveState(d1KvEnv, { immediate: true });
  assert.equal(hookCalls, 1, 'optional D1 offload hook invoked when SOUL_DB is present');

  store.keyOverrides = { GROQ_KEYS: 'sk-test-1234' };
  await saveKeyOverrides(kvOnlyEnv);
  assert.ok(kvOnlyEnv.GATEWAY_KV.data.has(KEYS_KEY));
  await clearPersistentState(kvOnlyEnv);
  assert.equal(kvOnlyEnv.GATEWAY_KV.data.has(STATE_KEY), false);
  assert.equal(kvOnlyEnv.GATEWAY_KV.data.has(KEYS_KEY), false);

  // Extra debounce helper sanity check
  await debouncedKvPut(kvOnlyEnv, 'custom:key', { v: 1 }, { immediate: true });
  await debouncedKvPut(kvOnlyEnv, 'custom:key', { v: 2 }, { immediate: false, debounceMs: 5000, minIntervalMs: 60000 });
  await flushDebouncedKvWrites(kvOnlyEnv, 'custom:key');
  assert.equal((await kvOnlyEnv.GATEWAY_KV.get('custom:key', 'json')).v, 2);

  resetStoreCache(kvOnlyEnv);
  resetStoreCache(d1KvEnv);
  clearD1OffloadHooks();
  pass('state.js KV fallback, debounced writes & D1 offload hooks');

  console.log(`\n${passed}/${passed} passed`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
