/**
 * Credential-group and per-key health state machine.
 * States: active -> cooldown (429/network) -> active, or exhausted (401/402/403).
 */

const MINUTE_MS = 60_000;

export function maskSecret(secret) {
  const s = String(secret || '');
  if (!s) return '';
  return s.length <= 4 ? '…' : `…${s.slice(-4)}`;
}

function ensureKeyRuntime(state, keyId, now) {
  if (!state.runtime.keys[keyId]) {
    state.runtime.keys[keyId] = {
      state: 'active',
      cooldownUntil: null,
      reason: null,
      errors: 0,
      usage: {
        rpmWindowStart: now,
        rpm: 0,
        tpmWindowStart: now,
        tpm: 0,
        requests: 0,
        tokens: 0,
        lastError: null
      }
    };
  }
  const rt = state.runtime.keys[keyId];
  if (rt.state === 'cooldown' && rt.cooldownUntil && rt.cooldownUntil <= now) {
    rt.state = 'active';
    rt.cooldownUntil = null;
    rt.reason = null;
  }
  return rt;
}

function ensureGroupRuntime(state, groupId, now) {
  if (!state.runtime.groups[groupId]) {
    state.runtime.groups[groupId] = {
      used: 0,
      rpmWindowStart: now,
      rpm: 0,
      tpmWindowStart: now,
      tpm: 0,
      resetAt: null,
      lastError: null
    };
  }
  const rt = state.runtime.groups[groupId];
  if (rt.resetAt && rt.resetAt <= now) {
    rt.used = 0;
    rt.resetAt = null;
  }
  return rt;
}

export function resetWindowCounters(usage, now) {
  if (!usage) return;
  if (!usage.rpmWindowStart || now - usage.rpmWindowStart >= MINUTE_MS) {
    usage.rpmWindowStart = now;
    usage.rpm = 0;
  }
  if (!usage.tpmWindowStart || now - usage.tpmWindowStart >= MINUTE_MS) {
    usage.tpmWindowStart = now;
    usage.tpm = 0;
  }
}

export function getGroupRuntime(store, group, now = Date.now()) {
  return ensureGroupRuntime(store.state, group.id, now);
}

export function getKeyRuntime(store, key, now = Date.now()) {
  return ensureKeyRuntime(store.state, key.id, now);
}

export function parseRetryAfter(headers, now = Date.now()) {
  const value = headers?.get?.('retry-after') || headers?.get?.('x-ratelimit-reset-requests') || '';
  if (!value) return 60_000;
  const trimmed = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    // Retry-After is seconds; rate-limit reset headers sometimes use "1m30s" strings
    return num > 0 && num < 1e6 ? Math.max(1000, num * 1000) : 60_000;
  }
  const ms = /^(\d+)m(\d+)s$/.exec(trimmed);
  if (ms) return (Number(ms[1]) * 60 + Number(ms[2])) * 1000;
  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) return Math.max(1000, date - now);
  return 60_000;
}

export function markKeyCooldown(store, key, ms = 60_000, reason = 'rate_limit', now = Date.now()) {
  const rt = ensureKeyRuntime(store.state, key.id, now);
  rt.state = 'cooldown';
  rt.cooldownUntil = now + Math.max(1000, ms);
  rt.reason = reason;
  rt.errors += 1;
  rt.usage.lastError = reason;
  return rt;
}

export function markKeyExhausted(store, key, reason = 'auth_or_payment', now = Date.now()) {
  const rt = ensureKeyRuntime(store.state, key.id, now);
  rt.state = 'exhausted';
  rt.cooldownUntil = null;
  rt.reason = reason;
  rt.errors += 1;
  rt.usage.lastError = reason;
  return rt;
}

export function recordKeySuccess(store, key, { headers = null, promptTokens = 0, completionTokens = 0, now = Date.now() } = {}) {
  const rt = ensureKeyRuntime(store.state, key.id, now);
  resetWindowCounters(rt.usage, now);
  rt.state = 'active';
  rt.cooldownUntil = null;
  rt.reason = null;
  rt.usage.rpm += 1;
  rt.usage.tpm += Math.max(0, Number(promptTokens) + Number(completionTokens));
  rt.usage.requests += 1;
  rt.usage.tokens += Math.max(0, Number(promptTokens) + Number(completionTokens));
  const remainingReq = headers?.get?.('x-ratelimit-remaining-requests');
  const remainingTok = headers?.get?.('x-ratelimit-remaining-tokens');
  if (remainingReq !== null && remainingReq !== undefined && remainingReq !== '') {
    rt.usage.remainingRequests = Number(remainingReq);
  }
  if (remainingTok !== null && remainingTok !== undefined && remainingTok !== '') {
    rt.usage.remainingTokens = Number(remainingTok);
  }
  return rt;
}

export function recordGroupUsage(store, group, { headers = null, tokens = 0, now = Date.now() } = {}) {
  const rt = ensureGroupRuntime(store.state, group.id, now);
  resetWindowCounters(rt, now);
  rt.used += 1;
  rt.rpm += 1;
  rt.tpm += Math.max(0, Number(tokens) || 0);
  if (group.quotaLimit && rt.used >= group.quotaLimit && !rt.resetAt) {
    rt.lastError = 'quota_exhausted';
  }
  const retryAfter = headers?.get?.('retry-after');
  if (retryAfter) rt.resetAt = now + parseRetryAfter(headers, now);
  return rt;
}

export function groupQuotaRemaining(group, store, now = Date.now()) {
  const rt = ensureGroupRuntime(store.state, group.id, now);
  if (!group.quotaLimit || group.quotaLimit <= 0) return Infinity;
  return Math.max(0, group.quotaLimit - rt.used);
}

export function groupAllowsTier(group, tier) {
  return group.allowedTiers === 'both' || group.allowedTiers === tier;
}

export function availableKeys(group, store, now = Date.now(), excludeIds = null) {
  if (group.keyless) {
    return [{ id: `${group.id}#keyless`, index: 0, secret: null, keyless: true }];
  }
  return group.keys.filter(key => {
    if (excludeIds?.has(key.id)) return false;
    const rt = ensureKeyRuntime(store.state, key.id, now);
    return rt.state === 'active';
  });
}

export function isGroupUsable(group, tier, store, now = Date.now()) {
  if (!groupAllowsTier(group, tier)) return false;
  if (groupQuotaRemaining(group, store, now) <= 0) return false;
  return availableKeys(group, store, now).length > 0;
}

export function selectKey(group, store, now = Date.now(), excludeIds = null) {
  const candidates = availableKeys(group, store, now, excludeIds);
  if (!candidates.length) return null;
  const scored = candidates.map((key, order) => {
    const rt = ensureKeyRuntime(store.state, key.id, now);
    resetWindowCounters(rt.usage, now);
    const rpmUtil = group.rpmLimit ? rt.usage.rpm / group.rpmLimit : rt.usage.rpm;
    const tpmUtil = group.tpmLimit ? rt.usage.tpm / group.tpmLimit : rt.usage.tpm;
    return { key, order, score: rpmUtil + tpmUtil, errors: rt.errors };
  });
  scored.sort((a, b) => a.score - b.score || a.errors - b.errors || a.order - b.order);
  return scored[0].key;
}

export function resetRuntimeState(state, filter = {}) {
  const { provider, group, keyId } = filter;
  let changed = 0;
  for (const key of Object.keys(state.runtime.keys)) {
    if (keyId && key !== keyId) continue;
    if (provider && !key.startsWith(`${provider}/`) && !key.includes(`:${provider}:`)) {
      // Key IDs are env-name based; filter through group runtime below by caller when needed.
    }
    delete state.runtime.keys[key];
    changed++;
  }
  for (const gid of Object.keys(state.runtime.groups)) {
    const [pid, gname] = gid.split('/');
    if (provider && pid !== provider) continue;
    if (group && gname !== group) continue;
    delete state.runtime.groups[gid];
    changed++;
  }
  return changed;
}

export function keySummary(state, key, now = Date.now()) {
  const rt = ensureKeyRuntime(state, key.id, now);
  resetWindowCounters(rt.usage, now);
  return {
    id: key.id,
    index: key.index,
    masked: maskSecret(key.secret),
    type: key.type || 'api_key',
    state: rt.state,
    cooldownUntil: rt.cooldownUntil,
    reason: rt.reason,
    errors: rt.errors,
    usage: {
      rpm: rt.usage.rpm,
      tpm: rt.usage.tpm,
      requests: rt.usage.requests,
      tokens: rt.usage.tokens,
      lastError: rt.usage.lastError,
      remainingRequests: rt.usage.remainingRequests ?? null,
      remainingTokens: rt.usage.remainingTokens ?? null
    }
  };
}
