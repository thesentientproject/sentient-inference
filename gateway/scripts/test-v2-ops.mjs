/**
 * Tests for v2.1 completion features (Gaps 3, 4, 6 + Discord outbound):
 * - Ed25519 QR device pairing (single-use CAS, expiry, signature verification, escalation guard)
 * - Scoped device tokens, 1-tap revocation, RPM limit, secret redaction (snt_dev_*)
 * - Workspace isolation and 5-role RBAC enforcement
 * - Monotonic ProcessEvent replay (JSON & SSE with Last-Event-ID), cancel, client_mutation_id dedup
 * - Worker KV 10 MB workspace virtual file quota (413 workspace_quota_exceeded)
 * - Local runtime 85% disk-pressure guard
 * - 0003_companion_v2_ops.sql schema, artifact 7d/500 FIFO ring buffer (pinned preserved), retention sweep
 * - Discord outbound delivery (interaction followup, webhook, validation, echo fallback)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import worker from '../src/worker.js';
import { getStore, resetStoreCache } from '../src/core/state.js';
import { redactSecrets } from '../src/core/redact.js';
import { createKvRuntime, runToolCall } from '../src/core/agent-tools.js';
import { checkDiskPressure, createLocalToolRuntime } from '../src/core/agent-local-runtime.js';
import { handleChannelMessage } from '../src/core/channels.js';
import {
  registerArtifact,
  listArtifacts,
  pruneArtifacts,
  runRetentionSweep
} from '../src/store/d1.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let passed = 0;
async function test(label, fn) {
  await fn();
  passed += 1;
  console.log(`PASS ${label}`);
}

function createMemoryKv() {
  const data = new Map();
  const meta = new Map();
  return {
    data,
    meta,
    async get(key, type) {
      if (!data.has(key)) return null;
      const val = data.get(key);
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key, value, opts = {}) {
      data.set(key, String(value));
      if (opts?.metadata) meta.set(key, opts.metadata);
    },
    async delete(key) {
      data.delete(key);
      meta.delete(key);
    },
    async list({ prefix = '', limit = 1000 } = {}) {
      const keys = [];
      for (const name of data.keys()) {
        if (name.startsWith(prefix)) {
          keys.push({ name, metadata: meta.get(name) });
          if (keys.length >= limit) break;
        }
      }
      return { keys, list_complete: true };
    }
  };
}

function createOpsMockD1() {
  const tables = {
    gw_workspaces: new Map(),
    gw_devices: new Map(),
    gw_pairing_challenges: new Map(),
    gw_device_tokens: new Map(),
    gw_artifacts: new Map(),
    gw_agent_runs: new Map(),
    gw_approvals: new Map(),
    gw_process_events: new Map(),
    gw_logs: new Map(),
    gw_rate_buckets: new Map()
  };

  function makeStmt(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim();
    return {
      bind(...args) { return makeStmt(sql, args); },
      async run() {
        let changes = 0;
        if (/^INSERT INTO gw_workspaces/i.test(s)) {
          const [id, name, owner_user_id, default_stack_id, retention_days, created_at] = params;
          tables.gw_workspaces.set(id, { id, name, owner_user_id, default_stack_id, retention_days, created_at });
          changes = 1;
        } else if (/^INSERT INTO gw_pairing_challenges/i.test(s)) {
          const [id, workspace_id, code_hash, role, allowed_groups_json, rpm_limit, created_by_user_id, expires_at, created_at] = params;
          tables.gw_pairing_challenges.set(id, {
            id, workspace_id, code_hash, role, allowed_groups_json, rpm_limit,
            created_by_user_id, claimed_by_device_id: null, expires_at, claimed_at: null, created_at
          });
          changes = 1;
        } else if (/^UPDATE gw_pairing_challenges SET claimed_at =/i.test(s)) {
          const [claimed_at, claimed_by_device_id, id, nowIso] = params;
          const row = tables.gw_pairing_challenges.get(id);
          if (row && !row.claimed_at && row.expires_at > nowIso) {
            row.claimed_at = claimed_at;
            row.claimed_by_device_id = claimed_by_device_id;
            changes = 1;
          }
        } else if (/^DELETE FROM gw_pairing_challenges/i.test(s)) {
          const hasWs = /workspace_id = \?/i.test(s);
          const ws = hasWs ? params[0] : null;
          const cutoff = hasWs ? params[1] : params[0];
          for (const [k, row] of tables.gw_pairing_challenges.entries()) {
            if ((!hasWs || row.workspace_id === ws) && row.expires_at < cutoff) {
              tables.gw_pairing_challenges.delete(k);
              changes += 1;
            }
          }
        } else if (/^INSERT INTO gw_devices/i.test(s)) {
          const [id, workspace_id, user_id, label, platform, pubkey_ed25519, role, created_at] = params;
          tables.gw_devices.set(`${workspace_id}::${id}`, {
            id, workspace_id, user_id, label, platform, pubkey_ed25519, role, revoked: 0, last_seen_at: null, created_at
          });
          changes = 1;
        } else if (/^UPDATE gw_devices SET revoked = 1/i.test(s)) {
          const [id, workspace_id] = params;
          const row = tables.gw_devices.get(`${workspace_id}::${id}`);
          if (row && row.revoked === 0) { row.revoked = 1; changes = 1; }
        } else if (/^UPDATE gw_devices SET last_seen_at =/i.test(s)) {
          const [last_seen_at, id, workspace_id] = params;
          const row = tables.gw_devices.get(`${workspace_id}::${id}`);
          if (row && row.revoked === 0) { row.last_seen_at = last_seen_at; changes = 1; }
        } else if (/^INSERT INTO gw_device_tokens/i.test(s)) {
          const [token_hash, id, device_id, workspace_id, role, allowed_groups_json, rpm_limit, created_at] = params;
          tables.gw_device_tokens.set(token_hash, {
            token_hash, id, device_id, workspace_id, role, allowed_groups_json, rpm_limit, revoked: 0, created_at, revoked_at: null
          });
          changes = 1;
        } else if (/^UPDATE gw_device_tokens SET revoked = 1/i.test(s)) {
          const [revoked_at, workspace_id, device_id] = params;
          for (const row of tables.gw_device_tokens.values()) {
            if (row.workspace_id === workspace_id && row.device_id === device_id && row.revoked === 0) {
              row.revoked = 1;
              row.revoked_at = revoked_at;
              changes += 1;
            }
          }
        } else if (/^INSERT OR REPLACE INTO gw_artifacts/i.test(s)) {
          const [id, workspace_id, run_id, kind, path_or_key, size_bytes, pinned, created_at] = params;
          tables.gw_artifacts.set(id, { id, workspace_id, run_id, kind, path_or_key, size_bytes, pinned, created_at });
          changes = 1;
        } else if (/^DELETE FROM gw_artifacts WHERE .*created_at < \?/i.test(s)) {
          const hasWs = /workspace_id = \?/i.test(s);
          const ws = hasWs ? params[0] : null;
          const cutoff = hasWs ? params[1] : params[0];
          for (const [k, row] of tables.gw_artifacts.entries()) {
            if ((!hasWs || row.workspace_id === ws) && row.pinned === 0 && row.created_at < cutoff) {
              tables.gw_artifacts.delete(k);
              changes += 1;
            }
          }
        } else if (/^DELETE FROM gw_artifacts WHERE workspace_id = \? AND pinned = 0 AND id NOT IN/i.test(s)) {
          const [ws, , limit] = params;
          const rows = [...tables.gw_artifacts.values()]
            .filter(r => r.workspace_id === ws && r.pinned === 0)
            .sort((a, b) => b.created_at.localeCompare(a.created_at));
          for (const drop of rows.slice(limit)) {
            tables.gw_artifacts.delete(drop.id);
            changes += 1;
          }
        } else if (/^DELETE FROM gw_logs WHERE ts < \?/i.test(s)) {
          const [cutoff] = params;
          for (const [k, row] of tables.gw_logs.entries()) {
            if (row.ts < cutoff) { tables.gw_logs.delete(k); changes += 1; }
          }
        } else if (/^DELETE FROM gw_process_events/i.test(s)) {
          const hasWs = /workspace_id = \?/i.test(s);
          const ws = hasWs ? params[0] : null;
          const cutoff = hasWs ? params[1] : params[0];
          for (const [k, row] of tables.gw_process_events.entries()) {
            if ((!hasWs || row.workspace_id === ws) && row.created_at < cutoff) {
              tables.gw_process_events.delete(k);
              changes += 1;
            }
          }
        } else if (/^INSERT INTO gw_rate_buckets/i.test(s)) {
          const [bucket_key, window_start] = params;
          const cur = tables.gw_rate_buckets.get(bucket_key);
          if (!cur || cur.window_start !== window_start) {
            tables.gw_rate_buckets.set(bucket_key, { bucket_key, window_start, count: 1 });
          } else {
            cur.count += 1;
          }
          changes = 1;
        }
        return { success: true, meta: { changes } };
      },
      async first() {
        if (/FROM gw_workspaces WHERE id = \?/i.test(s)) {
          const r = tables.gw_workspaces.get(params[0]);
          return r ? {
            id: r.id, name: r.name, ownerUserId: r.owner_user_id, defaultStackId: r.default_stack_id,
            retentionDays: r.retention_days, createdAt: r.created_at
          } : null;
        }
        if (/FROM gw_pairing_challenges WHERE id = \?/i.test(s)) {
          const r = tables.gw_pairing_challenges.get(params[0]);
          return r ? {
            id: r.id, workspaceId: r.workspace_id, codeHash: r.code_hash, role: r.role,
            allowedGroupsJson: r.allowed_groups_json, rpmLimit: r.rpm_limit,
            createdByUserId: r.created_by_user_id, claimedByDeviceId: r.claimed_by_device_id,
            expiresAt: r.expires_at, claimedAt: r.claimed_at, createdAt: r.created_at
          } : null;
        }
        if (/FROM gw_devices WHERE id = \? AND workspace_id = \?/i.test(s)) {
          const r = tables.gw_devices.get(`${params[1]}::${params[0]}`);
          return r ? {
            id: r.id, workspaceId: r.workspace_id, userId: r.user_id, label: r.label,
            platform: r.platform, pubkeyEd25519: r.pubkey_ed25519, role: r.role,
            revoked: r.revoked, lastSeenAt: r.last_seen_at, createdAt: r.created_at
          } : null;
        }
        if (/FROM gw_device_tokens WHERE token_hash = \?/i.test(s)) {
          const r = tables.gw_device_tokens.get(params[0]);
          return r ? {
            tokenHash: r.token_hash, id: r.id, deviceId: r.device_id, workspaceId: r.workspace_id,
            role: r.role, allowedGroupsJson: r.allowed_groups_json, rpmLimit: r.rpm_limit,
            revoked: r.revoked, createdAt: r.created_at, revokedAt: r.revoked_at
          } : null;
        }
        if (/SELECT count FROM gw_rate_buckets WHERE bucket_key = \?/i.test(s)) {
          const r = tables.gw_rate_buckets.get(params[0]);
          return r ? { count: r.count } : null;
        }
        return null;
      },
      async all() {
        if (/FROM gw_workspaces/i.test(s)) {
          const results = [...tables.gw_workspaces.values()].map(r => ({
            id: r.id, name: r.name, ownerUserId: r.owner_user_id, defaultStackId: r.default_stack_id,
            retentionDays: r.retention_days, createdAt: r.created_at
          }));
          return { results };
        }
        if (/FROM gw_devices WHERE workspace_id = \?/i.test(s)) {
          const ws = params[0];
          const includeRevoked = !/AND revoked = 0/i.test(s);
          const results = [...tables.gw_devices.values()]
            .filter(r => r.workspace_id === ws && (includeRevoked || r.revoked === 0))
            .map(r => ({
              id: r.id, workspaceId: r.workspace_id, userId: r.user_id, label: r.label,
              platform: r.platform, pubkeyEd25519: r.pubkey_ed25519, role: r.role,
              revoked: r.revoked, lastSeenAt: r.last_seen_at, createdAt: r.created_at
            }));
          return { results };
        }
        if (/SELECT DISTINCT workspace_id AS workspaceId FROM gw_artifacts/i.test(s)) {
          const set = new Set([...tables.gw_artifacts.values()].filter(r => r.pinned === 0).map(r => r.workspace_id));
          return { results: [...set].map(workspaceId => ({ workspaceId })) };
        }
        if (/FROM gw_artifacts WHERE workspace_id = \?/i.test(s)) {
          const ws = params[0];
          const includePinned = !/AND pinned = 0/i.test(s);
          const results = [...tables.gw_artifacts.values()]
            .filter(r => r.workspace_id === ws && (includePinned || r.pinned === 0))
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map(r => ({
              id: r.id, workspaceId: r.workspace_id, runId: r.run_id, kind: r.kind,
              pathOrKey: r.path_or_key, sizeBytes: r.size_bytes, pinned: r.pinned, createdAt: r.created_at
            }));
          return { results };
        }
        return { results: [] };
      }
    };
  }

  return {
    tables,
    prepare(sql) { return makeStmt(sql); },
    async exec() { return { count: 0 }; }
  };
}

function req(urlPath, { method = 'GET', token = null, body = null, headers = {} } = {}) {
  const h = new Headers(headers);
  if (token) h.set('Authorization', `Bearer ${token}`);
  if (body !== null && !h.has('Content-Type')) h.set('Content-Type', 'application/json');
  return new Request(`https://gw.test${urlPath}`, {
    method,
    headers: h,
    body: body !== null ? JSON.stringify(body) : undefined
  });
}

async function generateEd25519B64() {
  try {
    const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
    const pubB64 = Buffer.from(spki).toString('base64');
    return {
      pubB64,
      async sign(msg) {
        const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new TextEncoder().encode(msg)));
        return Buffer.from(sig).toString('base64');
      }
    };
  } catch {
    // Fallback deterministic 32-byte key if runtime lacks Ed25519 keygen
    return { pubB64: Buffer.alloc(32, 7).toString('base64'), sign: null };
  }
}

async function run() {
  // 1. 0003 migration SQL check
  await test('0003_companion_v2_ops.sql defines pairing, device token, and artifact tables', async () => {
    const sql = fs.readFileSync(path.join(ROOT, 'migrations', '0003_companion_v2_ops.sql'), 'utf8');
    assert.match(sql, /CREATE TABLE IF NOT EXISTS gw_pairing_challenges/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS gw_device_tokens/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS gw_artifacts/);
    assert.match(sql, /idx_gw_artifacts_workspace_pinned_created/);
  });

  // 2. snt_dev_ secret redaction
  await test('redactSecrets scrubs paired device tokens (snt_dev_*)', async () => {
    const leaked = 'Authorization failed for token snt_dev_abcdef0123456789abcdef0123456789';
    const out = redactSecrets(leaked);
    assert.ok(!out.includes('snt_dev_abcdef'), `expected redaction, got: ${out}`);
    assert.match(out, /\[REDACTED\]/);
  });

  // 3. Ed25519 QR device pairing, CAS double-claim, revocation, RBAC, workspace isolation, RPM
  await test('device pairing, Ed25519 verify, single-claim, RBAC, workspace isolation, RPM & 1-tap revoke', async () => {
    resetStoreCache();
    const kv = createMemoryKv();
    const db = createOpsMockD1();
    const env = {
      GATEWAY_TOKEN: 'master_secret_token_12345',
      GATEWAY_KV: kv,
      SOUL_DB: db,
      AGENT_MUTATIONS: 'ask'
    };

    // Create workspace ws_a
    const wsRes = await worker.fetch(req('/v1/workspaces', {
      method: 'POST',
      token: env.GATEWAY_TOKEN,
      body: { id: 'ws_a', name: 'Workspace A' }
    }), env);
    assert.equal(wsRes.status, 201);

    // Init pairing for member in ws_a
    const initRes = await worker.fetch(req('/v1/devices/pair/init', {
      method: 'POST',
      token: env.GATEWAY_TOKEN,
      body: { workspace_id: 'ws_a', role: 'member', rpm_limit: 5, allowed_groups: ['free_pool'] }
    }), env);
    assert.equal(initRes.status, 201);
    const challenge = await initRes.json();
    assert.equal(challenge.workspace_id, 'ws_a');
    assert.equal(challenge.qr_payload.challenge_id, challenge.challenge_id);

    const kp = await generateEd25519B64();
    const sig = kp.sign ? await kp.sign(`${challenge.challenge_id}:${challenge.code}:${kp.pubB64}`) : undefined;

    // Bad signature rejected if crypto supports Ed25519
    if (kp.sign) {
      const badSigRes = await worker.fetch(req('/v1/devices/pair/claim', {
        method: 'POST',
        body: {
          challenge_id: challenge.challenge_id,
          code: challenge.code,
          label: 'Bad Phone',
          platform: 'android_play',
          pubkey_ed25519: kp.pubB64,
          signature: Buffer.alloc(64, 1).toString('base64')
        }
      }), env);
      assert.equal(badSigRes.status, 401);
    }

    // Wrong code rejected
    const badCodeRes = await worker.fetch(req('/v1/devices/pair/claim', {
      method: 'POST',
      body: {
        challenge_id: challenge.challenge_id,
        code: 'wrong_code',
        label: 'Phone',
        platform: 'android_play',
        pubkey_ed25519: kp.pubB64
      }
    }), env);
    assert.equal(badCodeRes.status, 401);

    // Valid claim succeeds
    const claimRes = await worker.fetch(req('/v1/devices/pair/claim', {
      method: 'POST',
      body: {
        challenge_id: challenge.challenge_id,
        code: challenge.code,
        label: 'Pixel 9',
        platform: 'android_play',
        pubkey_ed25519: kp.pubB64,
        ...(sig ? { signature: sig } : {})
      }
    }), env);
    assert.equal(claimRes.status, 201);
    const claimed = await claimRes.json();
    assert.ok(claimed.token.startsWith('snt_dev_'));
    assert.equal(claimed.role, 'member');
    assert.equal(claimed.workspace_id, 'ws_a');
    if (kp.sign) assert.equal(claimed.device.signature_verified, true);

    // Second claim on same challenge fails closed with 409
    const dupClaimRes = await worker.fetch(req('/v1/devices/pair/claim', {
      method: 'POST',
      body: {
        challenge_id: challenge.challenge_id,
        code: challenge.code,
        label: 'Clone',
        platform: 'cli',
        pubkey_ed25519: kp.pubB64
      }
    }), env);
    assert.equal(dupClaimRes.status, 409);

    // Device can read /auth/me scoped to ws_a
    const meRes = await worker.fetch(req('/auth/me', { token: claimed.token }), env);
    assert.equal(meRes.status, 200);
    const me = await meRes.json();
    assert.equal(me.workspace_id, 'ws_a');
    assert.equal(me.role, 'member');

    // Cross-workspace header rejected with 403
    const crossWs = await worker.fetch(req('/auth/me', {
      token: claimed.token,
      headers: { 'X-Workspace-Id': 'ws_other' }
    }), env);
    assert.equal(crossWs.status, 403);

    // Member cannot access admin device init (403)
    const escRes = await worker.fetch(req('/v1/devices/pair/init', {
      method: 'POST',
      token: claimed.token,
      body: { role: 'owner' }
    }), env);
    assert.equal(escRes.status, 403);

    // RPM limit enforced (rpm_limit=5; cross-ws 403 exits before rate bucket, so 1 more fills 5/5)
    await worker.fetch(req('/auth/me', { token: claimed.token }), env);
    await worker.fetch(req('/auth/me', { token: claimed.token }), env);
    await worker.fetch(req('/auth/me', { token: claimed.token }), env);
    const rlRes = await worker.fetch(req('/auth/me', { token: claimed.token }), env);
    assert.equal(rlRes.status, 429);

    // 1-tap revoke immediately blocks token
    const revRes = await worker.fetch(req(`/v1/devices/${claimed.device.id}/revoke`, {
      method: 'POST',
      token: env.GATEWAY_TOKEN,
      body: { workspace_id: 'ws_a' }
    }), env);
    assert.equal(revRes.status, 200);
    const revData = await revRes.json();
    assert.equal(revData.revoked, true);
    assert.equal(revData.tokens_revoked, 1);

    const afterRev = await worker.fetch(req('/auth/me', { token: claimed.token }), env);
    assert.equal(afterRev.status, 401);

    // Viewer role cannot run agent or approve
    const vInit = await (await worker.fetch(req('/v1/devices/pair/init', {
      method: 'POST',
      token: env.GATEWAY_TOKEN,
      body: { workspace_id: 'ws_a', role: 'viewer', rpm_limit: 50 }
    }), env)).json();
    const vClaim = await (await worker.fetch(req('/v1/devices/pair/claim', {
      method: 'POST',
      body: { challenge_id: vInit.challenge_id, code: vInit.code, label: 'Viewer Tab', platform: 'web', pubkey_ed25519: kp.pubB64 }
    }), env)).json();
    const vModels = await worker.fetch(req('/v1/models', { token: vClaim.token }), env);
    assert.equal(vModels.status, 200);
    const vAgent = await worker.fetch(req('/v1/agent', {
      method: 'POST',
      token: vClaim.token,
      body: { model: 'auto', messages: [{ role: 'user', content: 'hi' }] }
    }), env);
    assert.equal(vAgent.status, 403);
    const vApprove = await worker.fetch(req('/v1/agent/approve', {
      method: 'POST',
      token: vClaim.token,
      body: { run_id: 'run_x', decision: 'approve' }
    }), env);
    assert.equal(vApprove.status, 403);
  });

  // 4. Expired pairing challenge returns 410
  await test('expired pairing challenge returns 410 challenge_expired', async () => {
    resetStoreCache();
    const kv = createMemoryKv();
    const db = createOpsMockD1();
    const env = { GATEWAY_TOKEN: 'master_secret_token_12345', GATEWAY_KV: kv, SOUL_DB: db };
    const initRes = await worker.fetch(req('/v1/devices/pair/init', {
      method: 'POST',
      token: env.GATEWAY_TOKEN,
      body: { workspace_id: 'default', ttl_ms: 30000 }
    }), env);
    const ch = await initRes.json();
    // Force expiry in DB
    db.tables.gw_pairing_challenges.get(ch.challenge_id).expires_at = '2020-01-01T00:00:00.000Z';
    const kp = await generateEd25519B64();
    const claimRes = await worker.fetch(req('/v1/devices/pair/claim', {
      method: 'POST',
      body: { challenge_id: ch.challenge_id, code: ch.code, label: 'Late', platform: 'cli', pubkey_ed25519: kp.pubB64 }
    }), env);
    assert.equal(claimRes.status, 410);
  });

  // 5. Monotonic ProcessEvent replay (JSON & SSE with Last-Event-ID), cancel, client_mutation_id dedup
  await test('ProcessEvent replay via Last-Event-ID (JSON + SSE) and cancel idempotency', async () => {
    resetStoreCache();
    const kv = createMemoryKv();
    const env = {
      GATEWAY_TOKEN: 'master_secret_token_12345',
      GATEWAY_KV: kv,
      AGENT_MUTATIONS: 'ask',
      GROQ_KEYS: 'gsk_testkey_1234567890'
    };

    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({
      id: 'chatcmpl_1',
      object: 'chat.completion',
      model: 'llama-3.3-70b-versatile',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'file_write', arguments: JSON.stringify({ path: 'a.txt', content: 'hi' }) } }]
        },
        finish_reason: 'tool_calls'
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });

    try {
      const pauseRes = await worker.fetch(req('/v1/agent', {
        method: 'POST',
        token: env.GATEWAY_TOKEN,
        body: { model: 'groq/openai/gpt-oss-20b', messages: [{ role: 'user', content: 'write a.txt' }] }
      }), env);
      assert.equal(pauseRes.status, 409);
      const paused = await pauseRes.json();
      assert.ok(paused.run_id);

      // Full JSON events
      const evAllRes = await worker.fetch(req(`/v1/agent/runs/${paused.run_id}/events`, {
        token: env.GATEWAY_TOKEN
      }), env);
      assert.equal(evAllRes.status, 200);
      const evAll = await evAllRes.json();
      assert.ok(evAll.events.length >= 2);
      assert.equal(evAll.events[0].event_seq, 1);
      assert.equal(evAll.events[evAll.events.length - 1].type, 'approval_required');

      // Replay after seq 1 using Last-Event-ID header in SSE mode
      const sseRes = await worker.fetch(req(`/v1/agent/runs/${paused.run_id}/events?stream=1`, {
        token: env.GATEWAY_TOKEN,
        headers: { 'Last-Event-ID': '1' }
      }), env);
      assert.equal(sseRes.status, 200);
      assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
      const sseText = await sseRes.text();
      assert.ok(sseText.includes('id: 2'));
      assert.ok(!sseText.includes('id: 1\n'));
      assert.ok(sseText.includes('approval_required'));

      // Cancel with client_mutation_id twice -> second is idempotent replay
      const c1 = await worker.fetch(req(`/v1/agent/runs/${paused.run_id}/cancel`, {
        method: 'POST',
        token: env.GATEWAY_TOKEN,
        body: { client_mutation_id: 'mut_cancel_01' }
      }), env);
      assert.equal(c1.status, 200);
      const c1Data = await c1.json();
      assert.equal(c1Data.status, 'cancelled');

      const c2 = await worker.fetch(req(`/v1/agent/runs/${paused.run_id}/cancel`, {
        method: 'POST',
        token: env.GATEWAY_TOKEN,
        body: { client_mutation_id: 'mut_cancel_01' }
      }), env);
      assert.equal(c2.status, 200);
      const c2Data = await c2.json();
      assert.equal(c2Data.idempotent_replay, true);

      // Replay after previous max seq shows run_cancelled event
      const evAfterCancel = await (await worker.fetch(req(`/v1/agent/runs/${paused.run_id}/events`, {
        token: env.GATEWAY_TOKEN,
        headers: { 'Last-Event-ID': String(evAll.last_event_seq) }
      }), env)).json();
      assert.equal(evAfterCancel.events.length, 1);
      assert.equal(evAfterCancel.events[0].type, 'run_cancelled');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  // 6. KV 10 MB workspace virtual file quota enforcement
  await test('KV virtual filesystem enforces workspace quota (413 workspace_quota_exceeded)', async () => {
    const kv = createMemoryKv();
    const rt = createKvRuntime(kv, { prefix: 'ws1:', maxWorkspaceBytes: 100 });
    const r1 = await runToolCall(rt, 'file_write', { path: 'a.txt', content: 'x'.repeat(70) });
    assert.equal(r1.ok, true);
    const r2 = await runToolCall(rt, 'file_write', { path: 'b.txt', content: 'y'.repeat(50) });
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'workspace_quota_exceeded');
    assert.equal(r2.status, 413);
    // Existing file not overwritten beyond quota
    const r3 = await runToolCall(rt, 'file_write', { path: 'a.txt', content: 'z'.repeat(90) });
    assert.equal(r3.ok, true);
  });

  // 7. Local runtime 85% disk-pressure guard
  await test('local runtime 85% disk-pressure guard pauses non-essential artifact writes', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-disk-'));
    try {
      const highPressure = await checkDiskPressure(tmp, {
        threshold: 0.85,
        statfsImpl: async () => ({ bsize: 4096, blocks: 100, bavail: 10 }) // 90% used
      });
      assert.equal(highPressure.pressured, true);
      assert.equal(highPressure.usedPct, 90);

      const rtHigh = createLocalToolRuntime({
        workspaceDir: tmp,
        statfsImpl: async () => ({ bsize: 4096, blocks: 100, bavail: 10 })
      });
      const paused = await rtHigh.writeArtifact('shots/s1.txt', 'data');
      assert.equal(paused.ok, false);
      assert.equal(paused.paused, true);
      assert.equal(paused.code, 'disk_pressure');

      const rtLow = createLocalToolRuntime({
        workspaceDir: tmp,
        statfsImpl: async () => ({ bsize: 4096, blocks: 100, bavail: 50 })
      });
      const ok = await rtLow.writeArtifact('shots/s1.txt', 'data');
      assert.equal(ok.ok, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // 8. Artifact 7d/500 FIFO ring buffer + pinned preservation + retention sweep endpoint
  await test('artifact ring buffer preserves pinned items and retention sweep runs via API & scheduled()', async () => {
    resetStoreCache();
    const db = createOpsMockD1();
    const env = { GATEWAY_TOKEN: 'master_secret_token_12345', SOUL_DB: db };
    const nowMs = Date.parse('2027-01-01T00:00:00.000Z');
    const oldIso = new Date(nowMs - 10 * 86_400_000).toISOString();

    await registerArtifact(env, { id: 'art_old_pinned', workspaceId: 'ws1', pathOrKey: 'p.png', pinned: true, createdAt: oldIso });
    await registerArtifact(env, { id: 'art_old_unpinned', workspaceId: 'ws1', pathOrKey: 'u.png', pinned: false, createdAt: oldIso });
    for (let i = 0; i < 4; i++) {
      await registerArtifact(env, {
        id: `art_new_${i}`,
        workspaceId: 'ws1',
        pathOrKey: `n${i}.png`,
        pinned: false,
        createdAt: new Date(nowMs - (4 - i) * 1000).toISOString()
      });
    }

    const pruned = await pruneArtifacts(env, { workspaceId: 'ws1', retentionDays: 7, maxItemsPerWorkspace: 2, nowMs });
    assert.equal(pruned.ok, true);
    assert.equal(pruned.deletedAge, 1);
    assert.equal(pruned.deletedOverflow, 2);
    const remaining = (await listArtifacts(env, 'ws1')).map(a => a.id).sort();
    assert.deepEqual(remaining, ['art_new_2', 'art_new_3', 'art_old_pinned']);

    // Expired log & pairing challenge swept via HTTP endpoint
    db.tables.gw_logs.set('old_log', { id: 'old_log', ts: '2020-01-01T00:00:00.000Z' });
    db.tables.gw_pairing_challenges.set('old_pair', { id: 'old_pair', workspace_id: 'ws1', expires_at: '2020-01-01T00:00:00.000Z' });
    const sweepRes = await worker.fetch(req('/v1/admin/retention/sweep', {
      method: 'POST',
      token: env.GATEWAY_TOKEN,
      body: { retention_days: 30 }
    }), env);
    assert.equal(sweepRes.status, 200);
    const sweep = await sweepRes.json();
    assert.equal(sweep.ok, true);
    assert.equal(sweep.logsDeleted, 1);
    assert.equal(sweep.pairingChallengesDeleted, 1);

    // scheduled() handler invokes cleanly
    let waited = false;
    await worker.scheduled({}, env, { waitUntil(p) { waited = true; return p; } });
    assert.equal(waited, true);
  });

  // 9. Discord outbound delivery
  await test('Discord channel supports interaction followup and webhook outbound delivery', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('discord.com')) {
        return new Response('{}', { status: 200 });
      }
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'pong from discord' } }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const env = {
      GATEWAY_KV: createMemoryKv(),
      DISCORD_CHANNEL_SECRET: 'disc_secret',
      DISCORD_APPLICATION_ID: '12345',
      GROQ_KEYS: 'gsk_test_1234567890',
      AGENT_DEFAULT_MODEL: 'groq/openai/gpt-oss-20b'
    };
    const headers = new Headers({ 'x-channel-secret': 'disc_secret' });
    const store = await getStore(env);
    store.memoryKv = createMemoryKv();
    const res = await handleChannelMessage({
      channel: 'discord',
      payload: {
        type: 1,
        id: 'int_1',
        token: 'tok_follow_1',
        channel_id: 'chan_1',
        member: { user: { id: 'u1', username: 'dev' } },
        data: { name: 'ask', options: [{ name: 'prompt', value: 'hello' }] }
      },
      headers,
      env,
      store,
      fetchImpl: mockFetch
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.delivered, true);
    assert.equal(res.body.mode, 'discord_interaction');
    assert.ok(calls.some(c => c.url.includes('discord.com/api/v10/webhooks/12345/tok_follow_1')));

    // Webhook fallback mode + URL validation
    const badWh = await handleChannelMessage({
      channel: 'discord',
      payload: {
        type: 1,
        id: 'int_2',
        channel_id: 'chan_1',
        member: { user: { id: 'u1', username: 'dev' } },
        data: { name: 'ask', options: [{ name: 'prompt', value: 'hello' }] }
      },
      headers,
      env: { ...env, DISCORD_APPLICATION_ID: '', DISCORD_WEBHOOK_URL: 'https://evil.example/hook' },
      store,
      fetchImpl: mockFetch
    });
    assert.equal(badWh.body.delivered, false);
    assert.equal(badWh.body.deliveryError, 'invalid_discord_webhook_url');
  });

  console.log(`\n${passed}/${passed} passed`);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
