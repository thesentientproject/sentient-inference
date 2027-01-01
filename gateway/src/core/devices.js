/**
 * Ed25519 QR device pairing, scoped device tokens, workspace isolation, and RBAC.
 * Cloudflare Workers compatible (Web Crypto only, zero Node-only APIs).
 * Supports D1 (`env.SOUL_DB`) when migrated with 0002/0003, with KV / in-memory fallback.
 */
import {
  checkD1RateLimit,
  createDevice,
  createDeviceToken,
  createPairingChallenge,
  claimPairingChallenge,
  getDevice,
  getDeviceTokenByHash,
  hasD1,
  listWorkspaceDevices,
  revokeDevice,
  revokeDeviceTokens,
  touchDeviceLastSeen
} from '../store/d1.js';
import { constantTimeEqual, extractBearerToken, isAdminAuthorized } from './http.js';

export const DEVICE_TOKEN_PREFIX = 'snt_dev_';
export const DEFAULT_PAIRING_TTL_MS = 5 * 60 * 1000;
export const MAX_PAIRING_TTL_MS = 10 * 60 * 1000;

const DEVICE_ROLE_RANK = Object.freeze({
  agent_restricted: 0,
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4
});

const DEVICE_PLATFORMS_SET = new Set([
  'web',
  'desktop',
  'android_play',
  'android_operator',
  'cli'
]);

const memPairingChallenges = new Map();
const memDeviceRecords = new Map(); // `${wsId}::${deviceId}` -> device
const memDeviceTokens = new Map();  // tokenHash -> tokenRecord
const memTokenRateBuckets = new Map(); // `${tokenHash}::${windowStart}` -> count

const pairingClaimQueues = new Map();

function withPairingLock(key, fn) {
  const prev = pairingClaimQueues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.then(() => {
    if (pairingClaimQueues.get(key) === tail) pairingClaimQueues.delete(key);
  }, () => {
    if (pairingClaimQueues.get(key) === tail) pairingClaimQueues.delete(key);
  });
  pairingClaimQueues.set(key, tail);
  return next;
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex) {
  const clean = String(hex || '').trim().toLowerCase();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64ToBytes(input) {
  let clean = String(input || '').trim();
  if (!clean) return null;
  if (clean.includes('BEGIN PUBLIC KEY')) {
    clean = clean.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  }
  clean = clean.replace(/-/g, '+').replace(/_/g, '/');
  while (clean.length % 4 !== 0) clean += '=';
  try {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function parseEd25519KeyBytes(pubkey) {
  const raw = String(pubkey || '').trim();
  if (!raw) return null;
  const fromHex = /^[0-9a-fA-F]{64}$/.test(raw) ? hexToBytes(raw) : null;
  if (fromHex && fromHex.length === 32) return { bytes: fromHex, format: 'raw' };
  const fromB64 = base64ToBytes(raw);
  if (!fromB64) return null;
  if (fromB64.length === 32) return { bytes: fromB64, format: 'raw' };
  // Standard X.509 SPKI DER Ed25519 public key length is 44 bytes.
  if (fromB64.length === 44) return { bytes: fromB64, format: 'spki' };
  return null;
}

async function sha256HexDevice(text) {
  const data = new TextEncoder().encode(String(text ?? ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function randomHexDevice(byteLen = 16) {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return bytesToHex(arr);
}

function normalizeRole(role, fallback = 'member') {
  const clean = String(role || fallback).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(DEVICE_ROLE_RANK, clean) ? clean : null;
}

function normalizeAllowedGroups(groups) {
  if (groups === null || groups === undefined || groups === '') return null;
  if (Array.isArray(groups)) {
    const cleaned = [...new Set(groups.map(g => String(g || '').trim()).filter(Boolean))];
    return cleaned.length > 0 ? cleaned : null;
  }
  if (typeof groups === 'string') {
    try {
      const parsed = JSON.parse(groups);
      return Array.isArray(parsed) ? normalizeAllowedGroups(parsed) : null;
    } catch {
      const split = groups.split(',').map(s => s.trim()).filter(Boolean);
      return split.length > 0 ? split : null;
    }
  }
  return null;
}

export function roleAtLeast(role, minRole) {
  const r = DEVICE_ROLE_RANK[String(role || '').toLowerCase()];
  const m = DEVICE_ROLE_RANK[String(minRole || '').toLowerCase()];
  if (r === undefined || m === undefined) return false;
  return r >= m;
}

export function sanitizeWorkspaceId(raw, fallback = 'default') {
  const clean = String(raw || '').trim();
  if (!clean) return fallback;
  if (!/^[a-zA-Z0-9._:-]{1,64}$/.test(clean)) return null;
  return clean;
}

function checkMemRateLimit(tokenHash, limitPerMin, nowMs) {
  if (!limitPerMin || limitPerMin <= 0) return { ok: true, remaining: limitPerMin };
  const windowStart = Math.floor(nowMs / 60_000) * 60_000;
  const key = `${tokenHash}::${windowStart}`;
  const count = (memTokenRateBuckets.get(key) || 0) + 1;
  memTokenRateBuckets.set(key, count);
  // Keep in-memory bucket map bounded.
  if (memTokenRateBuckets.size > 5000) {
    const cutoff = windowStart - 120_000;
    for (const k of memTokenRateBuckets.keys()) {
      const ts = Number(k.split('::')[1] || 0);
      if (ts < cutoff) memTokenRateBuckets.delete(k);
    }
  }
  return { ok: count <= limitPerMin, count, remaining: Math.max(0, limitPerMin - count) };
}

async function verifyEd25519SignatureIfProvided({ pubkeyInfo, message, signature }) {
  if (!signature) return { ok: true, verified: false };
  const sigBytes = /^[0-9a-fA-F]{128}$/.test(String(signature).trim())
    ? hexToBytes(signature)
    : base64ToBytes(signature);
  if (!sigBytes || sigBytes.length !== 64) {
    return { ok: false, code: 'invalid_signature', message: 'Ed25519 signature must be 64 bytes (base64 or hex)' };
  }
  if (!globalThis.crypto?.subtle?.importKey || !globalThis.crypto?.subtle?.verify) {
    return { ok: true, verified: false, skipped: 'webcrypto_unavailable' };
  }
  try {
    const cryptoKey = await crypto.subtle.importKey(
      pubkeyInfo.format,
      pubkeyInfo.bytes,
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      { name: 'Ed25519' },
      cryptoKey,
      sigBytes,
      new TextEncoder().encode(message)
    );
    if (!valid) {
      return { ok: false, code: 'invalid_signature', message: 'Ed25519 signature verification failed' };
    }
    return { ok: true, verified: true };
  } catch (err) {
    // Graceful only if runtime lacks Ed25519 algorithm support; fail closed on verify failure.
    const msg = String(err?.message || err);
    if (/not supported|unrecognized|not implemented/i.test(msg)) {
      return { ok: true, verified: false, skipped: 'ed25519_unsupported' };
    }
    return { ok: false, code: 'invalid_signature', message: `Ed25519 verification error: ${msg}` };
  }
}

function kvPairingKey(id) {
  return `device:pair:${id}`;
}

function kvTokenKey(tokenHash) {
  return `device:tok:${tokenHash}`;
}

function kvDeviceKey(wsId, deviceId) {
  return `device:rec:${wsId}:${deviceId}`;
}

function kvDeviceListKey(wsId) {
  return `device:idx:${wsId}`;
}

async function savePairingFallback(env, challenge, ttlMs) {
  memPairingChallenges.set(challenge.id, challenge);
  if (env?.GATEWAY_KV?.put) {
    const ttlSec = Math.max(60, Math.ceil(ttlMs / 1000) + 60);
    await env.GATEWAY_KV.put(kvPairingKey(challenge.id), JSON.stringify(challenge), { expirationTtl: ttlSec });
  }
}

async function loadPairingFallback(env, challengeId) {
  if (env?.GATEWAY_KV?.get) {
    const raw = await env.GATEWAY_KV.get(kvPairingKey(challengeId));
    if (raw) {
      try { return JSON.parse(raw); } catch {}
    }
  }
  return memPairingChallenges.get(challengeId) || null;
}

async function saveDeviceFallback(env, device) {
  memDeviceRecords.set(`${device.workspaceId}::${device.id}`, device);
  if (env?.GATEWAY_KV?.put) {
    await env.GATEWAY_KV.put(kvDeviceKey(device.workspaceId, device.id), JSON.stringify(device));
    const idxRaw = await env.GATEWAY_KV.get(kvDeviceListKey(device.workspaceId));
    let ids = [];
    if (idxRaw) { try { ids = JSON.parse(idxRaw); } catch {} }
    if (!Array.isArray(ids)) ids = [];
    if (!ids.includes(device.id)) {
      ids.push(device.id);
      await env.GATEWAY_KV.put(kvDeviceListKey(device.workspaceId), JSON.stringify(ids.slice(-500)));
    }
  }
}

async function loadDeviceFallback(env, workspaceId, deviceId) {
  if (env?.GATEWAY_KV?.get) {
    const raw = await env.GATEWAY_KV.get(kvDeviceKey(workspaceId, deviceId));
    if (raw) {
      try { return JSON.parse(raw); } catch {}
    }
  }
  return memDeviceRecords.get(`${workspaceId}::${deviceId}`) || null;
}

async function listDevicesFallback(env, workspaceId, includeRevoked = false) {
  const byId = new Map();
  for (const [k, d] of memDeviceRecords.entries()) {
    if (k.startsWith(`${workspaceId}::`)) byId.set(d.id, d);
  }
  if (env?.GATEWAY_KV?.get) {
    const idxRaw = await env.GATEWAY_KV.get(kvDeviceListKey(workspaceId));
    let ids = [];
    if (idxRaw) { try { ids = JSON.parse(idxRaw); } catch {} }
    for (const id of Array.isArray(ids) ? ids : []) {
      const rec = await loadDeviceFallback(env, workspaceId, id);
      if (rec) byId.set(rec.id, rec);
    }
  }
  return [...byId.values()]
    .filter(d => includeRevoked || !d.revoked)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

async function saveTokenFallback(env, tok) {
  memDeviceTokens.set(tok.tokenHash, tok);
  if (env?.GATEWAY_KV?.put) {
    await env.GATEWAY_KV.put(kvTokenKey(tok.tokenHash), JSON.stringify(tok));
  }
}

async function loadTokenFallback(env, tokenHash) {
  if (env?.GATEWAY_KV?.get) {
    const raw = await env.GATEWAY_KV.get(kvTokenKey(tokenHash));
    if (raw) {
      try { return JSON.parse(raw); } catch {}
    }
  }
  return memDeviceTokens.get(tokenHash) || null;
}

async function revokeTokensFallback(env, workspaceId, deviceId, revokedAt) {
  let count = 0;
  for (const [hash, tok] of memDeviceTokens.entries()) {
    if (tok.workspaceId === workspaceId && tok.deviceId === deviceId && !tok.revoked) {
      const updated = { ...tok, revoked: true, revokedAt };
      memDeviceTokens.set(hash, updated);
      if (env?.GATEWAY_KV?.put) {
        await env.GATEWAY_KV.put(kvTokenKey(hash), JSON.stringify(updated));
      }
      count += 1;
    }
  }
  return count;
}

export async function resolveAuthContext(request, env, store, { nowMs = Date.now(), checkRateLimit = true, paidTokenOverride = null } = {}) {
  const headerWsRaw = request.headers.get('x-workspace-id') || '';
  const defaultWs = sanitizeWorkspaceId(env?.AGENT_DEFAULT_WORKSPACE_ID || env?.DEFAULT_WORKSPACE_ID || 'default', 'default');
  const requestedWs = headerWsRaw ? sanitizeWorkspaceId(headerWsRaw, null) : defaultWs;

  if (headerWsRaw && !requestedWs) {
    return { authorized: false, status: 400, code: 'invalid_workspace_id', error: 'Invalid X-Workspace-Id header' };
  }

  // 1. Master admin token
  if (isAdminAuthorized(request, env)) {
    return {
      authorized: true,
      isAdminCaller: true,
      role: 'owner',
      workspaceId: requestedWs || defaultWs,
      deviceId: null,
      userId: 'owner',
      allowedGroups: null,
      rpmLimit: 0,
      source: 'master'
    };
  }

  // 2. Paid token (preserved legacy behavior)
  const bearer = extractBearerToken(request);
  const paidHeader = (request.headers.get('x-paid-token') || '').trim();
  const presented = paidHeader || bearer;
  const paidToken = String(paidTokenOverride ?? env?.PAID_TOKEN ?? store?.routing?.paidToken ?? store?.routingOverrides?.paidToken ?? '').trim();
  if (paidToken && constantTimeEqual(presented, paidToken)) {
    return {
      authorized: true,
      isAdminCaller: false,
      role: 'member',
      workspaceId: requestedWs || defaultWs,
      deviceId: null,
      userId: 'paid_token',
      allowedGroups: null,
      rpmLimit: 0,
      source: 'paid_token'
    };
  }

  // 3. Scoped paired device token
  if (presented && presented.startsWith(DEVICE_TOKEN_PREFIX)) {
    const tokenHash = await sha256HexDevice(presented);
    let tok = null;
    if (hasD1(env)) {
      try { tok = await getDeviceTokenByHash(env, tokenHash); } catch { tok = null; }
    }
    if (!tok) {
      tok = await loadTokenFallback(env, tokenHash);
    }
    if (!tok || tok.revoked) {
      return { authorized: false, status: 401, code: 'token_revoked', error: 'Device token is invalid or revoked' };
    }

    let device = null;
    if (hasD1(env)) {
      try { device = await getDevice(env, tok.workspaceId, tok.deviceId); } catch { device = null; }
    }
    if (!device) {
      device = await loadDeviceFallback(env, tok.workspaceId, tok.deviceId);
    }
    if (!device || device.revoked) {
      return { authorized: false, status: 401, code: 'device_revoked', error: 'Paired device has been revoked' };
    }

    // Strict workspace isolation for scoped device tokens.
    if (headerWsRaw && requestedWs !== tok.workspaceId) {
      return {
        authorized: false,
        status: 403,
        code: 'workspace_forbidden',
        error: `Device token is scoped to workspace "${tok.workspaceId}"`
      };
    }

    const rpmLimit = Math.max(0, Number(tok.rpmLimit) || 0);
    if (checkRateLimit && rpmLimit > 0) {
      const bucketKey = `dev:${tok.id}`;
      const rl = hasD1(env)
        ? await checkD1RateLimit(env, bucketKey, rpmLimit, nowMs)
        : checkMemRateLimit(tokenHash, rpmLimit, nowMs);
      if (!rl.ok) {
        return {
          authorized: false,
          status: 429,
          code: 'rate_limit_exceeded',
          error: `Device token exceeded RPM limit (${rpmLimit}/min)`
        };
      }
    }

    const seenIso = new Date(nowMs).toISOString();
    if (hasD1(env)) {
      touchDeviceLastSeen(env, tok.workspaceId, tok.deviceId, seenIso).catch(() => {});
    } else {
      const updated = { ...device, lastSeenAt: seenIso };
      memDeviceRecords.set(`${tok.workspaceId}::${tok.deviceId}`, updated);
    }

    const allowedGroups = normalizeAllowedGroups(tok.allowedGroups ?? tok.allowedGroupsJson);
    const role = normalizeRole(tok.role || device.role, 'member') || 'member';
    return {
      authorized: true,
      isAdminCaller: roleAtLeast(role, 'admin'),
      role,
      workspaceId: tok.workspaceId,
      deviceId: tok.deviceId,
      userId: device.userId || tok.deviceId,
      allowedGroups,
      rpmLimit,
      source: 'device'
    };
  }

  return { authorized: false, status: 401, code: 'unauthorized', error: 'Unauthorized' };
}

export async function initDevicePairing({ env, body = {}, actor, nowMs = Date.now() } = {}) {
  const wsId = sanitizeWorkspaceId(body.workspace_id ?? body.workspaceId ?? actor?.workspaceId ?? 'default', null);
  if (!wsId) return { ok: false, status: 400, code: 'invalid_workspace_id', error: 'Invalid workspace_id' };
  if (actor?.source === 'device' && actor.workspaceId !== wsId) {
    return { ok: false, status: 403, code: 'workspace_forbidden', error: 'Cannot pair devices into another workspace' };
  }

  const role = normalizeRole(body.role, 'member');
  if (!role) {
    return { ok: false, status: 400, code: 'invalid_role', error: 'role must be owner|admin|member|viewer|agent_restricted' };
  }
  if (actor && !roleAtLeast(actor.role, role)) {
    return { ok: false, status: 403, code: 'role_escalation_denied', error: `Cannot issue role "${role}" above caller role "${actor.role}"` };
  }

  const allowedGroups = normalizeAllowedGroups(body.allowed_groups ?? body.allowedGroups ?? null);
  const rpmRaw = Number(body.rpm_limit ?? body.rpmLimit ?? 60);
  const rpmLimit = Number.isFinite(rpmRaw) ? Math.max(0, Math.min(10_000, Math.floor(rpmRaw))) : 60;
  const ttlRaw = Number(body.ttl_ms ?? body.ttlMs ?? DEFAULT_PAIRING_TTL_MS);
  const ttlMs = Number.isFinite(ttlRaw) ? Math.max(30_000, Math.min(MAX_PAIRING_TTL_MS, Math.floor(ttlRaw))) : DEFAULT_PAIRING_TTL_MS;

  const challengeId = `pair_${randomHexDevice(12)}`;
  const code = randomHexDevice(12);
  const codeHash = await sha256HexDevice(code);
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ttlMs).toISOString();

  const record = {
    id: challengeId,
    workspaceId: wsId,
    codeHash,
    role,
    allowedGroupsJson: allowedGroups ? JSON.stringify(allowedGroups) : null,
    rpmLimit,
    createdByUserId: actor?.userId || 'owner',
    claimedByDeviceId: null,
    expiresAt,
    claimedAt: null,
    createdAt
  };

  if (hasD1(env)) {
    const saved = await createPairingChallenge(env, record);
    if (!saved.ok) return saved;
  } else {
    await savePairingFallback(env, record, ttlMs);
  }

  return {
    ok: true,
    status: 201,
    challenge: {
      challenge_id: challengeId,
      code,
      workspace_id: wsId,
      role,
      allowed_groups: allowedGroups,
      rpm_limit: rpmLimit,
      expires_at: expiresAt,
      created_at: createdAt,
      qr_payload: {
        v: 1,
        challenge_id: challengeId,
        code,
        workspace_id: wsId,
        expires_at: expiresAt
      }
    }
  };
}

export async function claimDevicePairing({ env, body = {}, nowMs = Date.now() } = {}) {
  const challengeId = String(body.challenge_id ?? body.challengeId ?? '').trim();
  const code = String(body.code ?? '').trim();
  const label = String(body.label ?? '').trim().slice(0, 120);
  const platform = String(body.platform ?? 'android_play').trim().toLowerCase();
  const pubkey = String(body.pubkey_ed25519 ?? body.pubkeyEd25519 ?? '').trim();
  const signature = body.signature ? String(body.signature).trim() : null;

  if (!challengeId || !code || !label || !pubkey) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_claim',
      error: 'challenge_id, code, label, and pubkey_ed25519 are required'
    };
  }
  if (!DEVICE_PLATFORMS_SET.has(platform)) {
    return { ok: false, status: 400, code: 'invalid_platform', error: `Unsupported platform: ${platform}` };
  }
  const pubkeyInfo = parseEd25519KeyBytes(pubkey);
  if (!pubkeyInfo) {
    return { ok: false, status: 400, code: 'invalid_pubkey', error: 'pubkey_ed25519 must be a valid 32-byte raw or 44-byte SPKI Ed25519 key (base64 or hex)' };
  }

  return withPairingLock(challengeId, async () => {
    const nowIso = new Date(nowMs).toISOString();
    const codeHash = await sha256HexDevice(code);
    const sigCheck = await verifyEd25519SignatureIfProvided({
      pubkeyInfo,
      message: `${challengeId}:${code}:${pubkey}`,
      signature
    });
    if (!sigCheck.ok) {
      return { ok: false, status: 401, code: sigCheck.code, error: sigCheck.message };
    }

    const deviceId = `dev_${randomHexDevice(12)}`;
    let challenge = null;

    if (hasD1(env)) {
      const claimed = await claimPairingChallenge(env, {
        id: challengeId,
        codeHash,
        deviceId,
        nowIso
      });
      if (!claimed.ok) return claimed;
      challenge = claimed.challenge;
    } else {
      const existing = await loadPairingFallback(env, challengeId);
      if (!existing) {
        return { ok: false, status: 404, code: 'challenge_not_found', error: 'Pairing challenge not found' };
      }
      if (existing.claimedAt) {
        return { ok: false, status: 409, code: 'challenge_already_claimed', error: 'Pairing challenge already claimed' };
      }
      if (existing.expiresAt && existing.expiresAt <= nowIso) {
        return { ok: false, status: 410, code: 'challenge_expired', error: 'Pairing challenge expired' };
      }
      if (!constantTimeEqual(existing.codeHash, codeHash)) {
        return { ok: false, status: 401, code: 'invalid_pairing_code', error: 'Invalid pairing code' };
      }
      challenge = { ...existing, claimedAt: nowIso, claimedByDeviceId: deviceId };
      memPairingChallenges.set(challengeId, challenge);
      if (env?.GATEWAY_KV?.put) {
        await env.GATEWAY_KV.put(kvPairingKey(challengeId), JSON.stringify(challenge), { expirationTtl: 60 });
      }
    }

    const userId = String(body.user_id ?? body.userId ?? challenge.createdByUserId ?? deviceId).slice(0, 120);
    const deviceRecord = {
      id: deviceId,
      workspaceId: challenge.workspaceId,
      userId,
      label,
      platform,
      pubkeyEd25519: pubkey,
      role: challenge.role || 'member',
      revoked: false,
      lastSeenAt: nowIso,
      createdAt: nowIso
    };

    if (hasD1(env)) {
      const created = await createDevice(env, deviceRecord);
      if (!created.ok) return created;
    } else {
      await saveDeviceFallback(env, deviceRecord);
    }

    const rawToken = `${DEVICE_TOKEN_PREFIX}${randomHexDevice(24)}`;
    const tokenHash = await sha256HexDevice(rawToken);
    const tokenId = `dtk_${randomHexDevice(10)}`;
    const allowedGroups = normalizeAllowedGroups(challenge.allowedGroupsJson);
    const tokenRecord = {
      tokenHash,
      id: tokenId,
      deviceId,
      workspaceId: challenge.workspaceId,
      role: challenge.role || 'member',
      allowedGroupsJson: allowedGroups ? JSON.stringify(allowedGroups) : null,
      rpmLimit: Number(challenge.rpmLimit ?? 60),
      revoked: false,
      createdAt: nowIso,
      revokedAt: null
    };

    if (hasD1(env)) {
      const savedTok = await createDeviceToken(env, tokenRecord);
      if (!savedTok.ok) return savedTok;
    } else {
      await saveTokenFallback(env, tokenRecord);
    }

    return {
      ok: true,
      status: 201,
      device: {
        id: deviceRecord.id,
        workspace_id: deviceRecord.workspaceId,
        user_id: deviceRecord.userId,
        label: deviceRecord.label,
        platform: deviceRecord.platform,
        role: deviceRecord.role,
        revoked: false,
        signature_verified: Boolean(sigCheck.verified),
        created_at: deviceRecord.createdAt
      },
      token: rawToken,
      token_id: tokenId,
      token_type: 'bearer',
      workspace_id: deviceRecord.workspaceId,
      role: deviceRecord.role,
      allowed_groups: allowedGroups,
      rpm_limit: tokenRecord.rpmLimit
    };
  });
}

export async function listDevicesForWorkspace({ env, workspaceId, includeRevoked = false, limit = 100 } = {}) {
  const wsId = sanitizeWorkspaceId(workspaceId || 'default', 'default');
  if (hasD1(env)) {
    return listWorkspaceDevices(env, wsId, { includeRevoked, limit });
  }
  return (await listDevicesFallback(env, wsId, includeRevoked)).slice(0, limit);
}

export async function revokeDeviceAndTokens({ env, workspaceId, deviceId, nowMs = Date.now() } = {}) {
  const wsId = sanitizeWorkspaceId(workspaceId || 'default', null);
  const id = String(deviceId || '').trim();
  if (!wsId || !id) {
    return { ok: false, status: 400, code: 'invalid_device', error: 'workspace_id and device_id are required' };
  }
  const nowIso = new Date(nowMs).toISOString();
  if (hasD1(env)) {
    const rev = await revokeDevice(env, wsId, id);
    if (!rev.ok) return rev;
    const tokensRevoked = await revokeDeviceTokens(env, wsId, id, nowIso);
    return { ok: true, revoked: true, tokens_revoked: tokensRevoked, device: rev.device };
  }
  const existing = await loadDeviceFallback(env, wsId, id);
  if (!existing) {
    return { ok: false, status: 404, code: 'device_not_found', error: 'Device not found in workspace' };
  }
  const updated = { ...existing, revoked: true };
  await saveDeviceFallback(env, updated);
  const tokensRevoked = await revokeTokensFallback(env, wsId, id, nowIso);
  return { ok: true, revoked: true, tokens_revoked: tokensRevoked, device: updated };
}
