/**
 * Proactive Quota Manager & Quota Saver - PHASE 1 UPGRADE
 * - Tracks daily per-key requests/tokens & Workers AI Neurons in isolate memory + KV
 * - Parses upstream x-ratelimit-* headers to rest keys BEFORE hitting 429
 * - Compacts stale middle tool outputs in long coding sessions to cut token burn
 * - Clamps oversized max_tokens on lightweight turns to preserve TPM headroom
 * - PHASE 1: Per-key RPM limits + Predictive quota exhaustion
 */

let quotaConfig = {
  enabled: true,
  compactHistory: true,
  compactTriggerTokens: 28000,
  clampMaxTokens: true,
  workersAiSoftCapNeurons: 8500,
  // PHASE 1: Per-key RPM limits (requests per minute per key slot)
  // Format: { provider: { slotIndex: rpmLimit } }
  keyRpmLimits: {},
  // PHASE 1: Predictive exhaustion settings
  predictExhaustionEnabled: true,
  predictionWindowMinutes: 60, // look ahead N minutes
  exhaustionConfidenceThreshold: 0.6, // min confidence to flag
  // Quota-exhaustion cooldown: park a provider+model as soon as a daily/weekly/
  // monthly bucket reports empty, and keep it parked until the bucket refills.
  // Parked models are hidden from /v1/models and deprioritised by the router.
  quotaCooldownEnabled: true,
  quotaVisibilityEnabled: true,
  quotaRefreshIntervalMs: 60_000,
  quotaFetchTimeoutMs: 5_000,
  quotaCooldownMaxHours: 48 // safety cap so a bad classification cannot hide a model for weeks
};

// ── Quota exhaustion cooldown (hide / cool down spent models) ────────────────
// Keyed by "provider::model". Entries expire lazily on read and are mirrored to
// KV so a fresh isolate inherits the parking decisions of the previous one.
const quotaCooldowns = new Map();
// Per-(provider, model, slotIndex) exhaustion map so a model-specific daily limit
// on key #0 neither rests key #0 across unrelated models nor parks the model globally
// while key #1 still has quota.
const modelSlotCooldowns = new Map();
const CANARY_BACKOFF_MS = [15 * 60_000, 30 * 60_000, 60 * 60_000, 180 * 60_000];
const ACCOUNT_EXHAUSTION_RE = /monthly|per\s+month|billing|insufficient\s+balance|out\s+of\s+(?:credit|credits|funds)|no\s+(?:more\s+)?credits?|payment\s+required|free\s*model\s*(?:limit|quota)|account\s*(?:quota|limit|balance)|organization\s*(?:quota|limit)|spend\s+limit|plan\s+limit|monthly_limit|api\s*key\s*(?:quota|limit|expired|revoked|exhausted)/i;
const QUOTA_CD_KV_KEY = 'quotacd:v1';
const QUOTA_CD_MAX_ENTRIES = 400;
const QUOTA_CD_MIN_MS = 60_000;           // never park for under a minute
const QUOTA_CD_DEFAULT_MS = 15 * 60_000;  // no reset info available -> 15 minutes
// A rate-limit window at or below this is a per-minute burst, not a spent
// bucket: the existing per-key 429 cooldown already handles those.
const QUOTA_CD_BUCKET_MS = 10 * 60_000;
// Hard ceiling even when the provider advertised its own reset time, so a
// hostile/buggy header can never keep a model hidden for months.
const QUOTA_CD_HARD_CAP_MS = 31 * 86_400_000;

let quotaState = {
  day: new Date().toISOString().slice(0, 10),
  workersAiNeuronsToday: 0,
  savedTokensEst: 0,
  compactedRequests: 0,
  providers: {}, // "provider#slot" -> { reqToday, tokensToday, reqMin, minWindowStart, remainingReq, remainingTok, restUntil }
  // PHASE 1: Hourly usage buckets for prediction
  hourlyUsage: {}, // "provider#slot#hour" -> count
  // PHASE 1: Last known key health scores
  keyHealthScores: {}, // "provider#slot" -> { score, lastUpdated }
  // PHASE 2: Usage analytics tracking
  analytics: {
    // "provider" -> { hourly: { hour: { reqs, tokens, errors, latencySum } }, daily: { date: { reqs, tokens, errors } } }
    providers: {},
    // Global error tracking: "provider#slot" -> { errors: [], lastError, errorRate }
    errorTracking: {},
    // Latency samples: "provider" -> [latencyMs, ...]
    latencySamples: {},
    // Alert history: [{ ts, type, provider, slot, message }]
    alerts: []
  },
  // PHASE 3: Quota budget management
  budgets: {
    // "provider" -> { daily: { limit, used, resetAt }, weekly: { limit, used, resetAt }, monthly: { limit, used, resetAt } }
    providers: {},
    // Global budget settings
    globalDailyLimit: 0, // 0 = unlimited
    globalDailyUsed: 0,
    globalDailyResetAt: 0,
    // Budget alert thresholds
    alertThresholds: [0.5, 0.8, 0.95],
    // Auto-downgrade settings
    autoDowngrade: true,
    downgradeThreshold: 0.9 // downgrade models when budget > 90% used
  }
};

let quotaLoadedAt = 0;
let lastQuotaFlushAt = 0;
let lastQuotaWriteHash = '';
let activeQuotaCtx = null;

export function setQuotaWaitUntilCtx(ctx) {
  activeQuotaCtx = ctx && typeof ctx.waitUntil === 'function' ? ctx : null;
}

// PHASE 9: Cloudflare KV free tier = 100k reads / 1k writes per DAY. Track every
// operation, coalesce redundant writes, and hard-cap writes so the account never
// gets throttled or billed overage.
const KV_LIMITS = { reads: 100000, writes: 1000 };
const KV_WRITE_CAP = 600;            // safety margin below the 1,000/day limit
const KV_FLUSH_MS = 120_000;         // was 25s → 120s (5x fewer writes)
const KV_HYDRATE_MS = 300_000;       // was 60s → 300s (5x fewer reads)
let kvOps = {
  day: new Date().toISOString().slice(0, 10),
  reads: 0,
  writes: 0,
  skippedWrites: 0,
  blockedWrites: 0,
  lastWriteAt: 0
};

function kvResetIfNewDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (kvOps.day !== today) {
    kvOps = { day: today, reads: 0, writes: 0, skippedWrites: 0, blockedWrites: 0, lastWriteAt: 0 };
  }
}

export function noteKvRead(n = 1) {
  kvResetIfNewDay();
  kvOps.reads += n;
}

// Returns true when the write is allowed by the daily cap. Does not perform it.
export function kvWriteAllowed() {
  kvResetIfNewDay();
  return kvOps.writes < KV_WRITE_CAP;
}

// PHASE 9: Coalesced KV write — skips when nothing changed or when the daily cap
// is reached. Returns whether the write actually happened.
export function kvWriteMaybe(env, key, value) {
  if (!env?.GATEWAY_KV) return false;
  kvResetIfNewDay();
  if (kvOps.writes >= KV_WRITE_CAP) {
    kvOps.blockedWrites += 1;
    return false;
  }
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  const hash = `${key}:${serialized.length}:${simpleHash(serialized)}`;
  if (hash === lastQuotaWriteHash && Date.now() - kvOps.lastWriteAt < KV_FLUSH_MS) {
    kvOps.skippedWrites += 1;
    return false;
  }
  lastQuotaWriteHash = hash;
  kvOps.writes += 1;
  kvOps.lastWriteAt = Date.now();
  const p = env.GATEWAY_KV.put(key, serialized).catch(() => {});
  if (activeQuotaCtx?.waitUntil) {
    try { activeQuotaCtx.waitUntil(p); } catch {}
  }
  return true;
}

function simpleHash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) { h = ((h << 5) - h) + str.charCodeAt(i); h |= 0; }
  return h;
}

export function getKvUsage() {
  kvResetIfNewDay();
  return {
    day: kvOps.day,
    limits: KV_LIMITS,
    writeCap: KV_WRITE_CAP,
    used: {
      reads: kvOps.reads,
      writes: kvOps.writes,
      percentOfFreeWriteLimit: Number(((kvOps.writes / KV_LIMITS.writes) * 100).toFixed(1))
    },
    saved: {
      skippedDuplicateWrites: kvOps.skippedWrites,
      blockedByCap: kvOps.blockedWrites
    },
    note: 'Per-isolate counters: a Cloudflare Worker may run several isolates, so totals under-report real usage. The 600/day write cap is the real guard.'
  };
}

function ensureCurrentDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (quotaState.day !== today) {
    quotaState = {
      day: today,
      workersAiNeuronsToday: 0,
      savedTokensEst: 0,
      compactedRequests: 0,
      providers: {},
      hourlyUsage: {},
      keyHealthScores: {},
      analytics: {
        providers: {},
        errorTracking: {},
        latencySamples: {},
        alerts: quotaState.analytics?.alerts || []
      },
      budgets: {
        providers: quotaState.budgets?.providers || {},
        globalDailyLimit: quotaState.budgets?.globalDailyLimit || 0,
        globalDailyUsed: 0,
        globalDailyResetAt: new Date(new Date().setHours(24, 0, 0, 0)).getTime(),
        alertThresholds: quotaState.budgets?.alertThresholds || [0.5, 0.8, 0.95],
        autoDowngrade: quotaState.budgets?.autoDowngrade !== false,
        downgradeThreshold: quotaState.budgets?.downgradeThreshold || 0.9
      }
    };
  }
}

export async function hydrateQuotaFromKV(env, { force = false } = {}) {
  ensureCurrentDay();
  if (!env?.GATEWAY_KV) return;
  if (!force && Date.now() - quotaLoadedAt < KV_HYDRATE_MS) return;
  try {
    noteKvRead(2);
    const [cfg, st, cds] = await Promise.all([
      env.GATEWAY_KV.get('quota_cfg:v1', 'json'),
      env.GATEWAY_KV.get('quota:v1', 'json'),
      env.GATEWAY_KV.get(QUOTA_CD_KV_KEY, 'json')
    ]);
    if (cfg && typeof cfg === 'object') quotaConfig = { ...quotaConfig, ...cfg };
    if (st && st.day === quotaState.day && typeof st.providers === 'object') {
      // PHASE 4: Deep merge analytics and budgets from KV
      const mergedAnalytics = st.analytics && typeof st.analytics === 'object'
        ? {
            providers: { ...(quotaState.analytics?.providers || {}), ...(st.analytics.providers || {}) },
            errorTracking: { ...(quotaState.analytics?.errorTracking || {}), ...(st.analytics.errorTracking || {}) },
            latencySamples: { ...(quotaState.analytics?.latencySamples || {}), ...(st.analytics.latencySamples || {}) },
            alerts: [...(st.analytics.alerts || []), ...(quotaState.analytics?.alerts || [])].slice(0, 50)
          }
        : quotaState.analytics;

      const mergedBudgets = st.budgets && typeof st.budgets === 'object'
        ? {
            providers: { ...(quotaState.budgets?.providers || {}), ...(st.budgets.providers || {}) },
            globalDailyLimit: st.budgets.globalDailyLimit || quotaState.budgets?.globalDailyLimit || 0,
            globalDailyUsed: Math.max(quotaState.budgets?.globalDailyUsed || 0, st.budgets.globalDailyUsed || 0),
            globalDailyResetAt: st.budgets.globalDailyResetAt || quotaState.budgets?.globalDailyResetAt || 0,
            alertThresholds: st.budgets.alertThresholds || quotaState.budgets?.alertThresholds || [0.5, 0.8, 0.95],
            autoDowngrade: st.budgets.autoDowngrade !== undefined ? st.budgets.autoDowngrade : (quotaState.budgets?.autoDowngrade !== false),
            downgradeThreshold: st.budgets.downgradeThreshold || quotaState.budgets?.downgradeThreshold || 0.9
          }
        : quotaState.budgets;

      quotaState = {
        ...quotaState,
        ...st,
        workersAiNeuronsToday: Math.max(quotaState.workersAiNeuronsToday, st.workersAiNeuronsToday || 0),
        savedTokensEst: Math.max(quotaState.savedTokensEst, st.savedTokensEst || 0),
        compactedRequests: Math.max(quotaState.compactedRequests, st.compactedRequests || 0),
        analytics: mergedAnalytics || quotaState.analytics,
        budgets: mergedBudgets || quotaState.budgets
      };
    }
    if (cds && typeof cds === 'object') {
      const now = Date.now();
      if (force) {
        quotaCooldowns.clear();
      }
      for (const [k, v] of Object.entries(cds)) {
        if (v && typeof v === 'object' && Number(v.until) > now) {
          const cur = quotaCooldowns.get(k);
          if (!cur || Number(v.until) > Number(cur.until)) {
            quotaCooldowns.set(k, v);
          }
        }
      }
    }
    quotaLoadedAt = Date.now();
  } catch {}
}

// Merge incoming per-key RPM limits into the existing map, one provider at a time.
function mergeKeyRpmLimits(existing, incoming) {
  if (!incoming) return existing;
  const merged = { ...(existing || {}) };
  for (const [prov, slots] of Object.entries(incoming)) {
    if (slots === null) { delete merged[prov]; continue; }
    merged[prov] = { ...(merged[prov] || {}), ...slots };
  }
  return merged;
}

export async function saveQuotaConfig(env, next) {
  quotaConfig = {
    enabled: next?.enabled !== undefined ? Boolean(next.enabled) : quotaConfig.enabled,
    compactHistory: next?.compactHistory !== undefined ? Boolean(next.compactHistory) : quotaConfig.compactHistory,
    compactTriggerTokens: Number(next?.compactTriggerTokens) > 4000 ? Number(next.compactTriggerTokens) : quotaConfig.compactTriggerTokens,
    clampMaxTokens: next?.clampMaxTokens !== undefined ? Boolean(next.clampMaxTokens) : quotaConfig.clampMaxTokens,
    workersAiSoftCapNeurons: Number(next?.workersAiSoftCapNeurons) > 500 ? Number(next.workersAiSoftCapNeurons) : quotaConfig.workersAiSoftCapNeurons,
    // PHASE 1 — merge per-provider RPM limits instead of replacing the whole object,
    // so updating one provider never wipes another provider's limits.
    keyRpmLimits: mergeKeyRpmLimits(quotaConfig.keyRpmLimits, next?.keyRpmLimits),
    predictExhaustionEnabled: next?.predictExhaustionEnabled !== undefined ? Boolean(next.predictExhaustionEnabled) : quotaConfig.predictExhaustionEnabled,
    predictionWindowMinutes: Number(next?.predictionWindowMinutes) > 0 ? Number(next.predictionWindowMinutes) : quotaConfig.predictionWindowMinutes,
    exhaustionConfidenceThreshold: Number(next?.exhaustionConfidenceThreshold) > 0 ? Number(next.exhaustionConfidenceThreshold) : quotaConfig.exhaustionConfidenceThreshold,
    quotaCooldownEnabled: next?.quotaCooldownEnabled !== undefined ? Boolean(next.quotaCooldownEnabled) : quotaConfig.quotaCooldownEnabled,
    quotaVisibilityEnabled: next?.quotaVisibilityEnabled !== undefined ? Boolean(next.quotaVisibilityEnabled) : quotaConfig.quotaVisibilityEnabled,
    quotaRefreshIntervalMs: Number(next?.quotaRefreshIntervalMs) >= 10_000 ? Number(next.quotaRefreshIntervalMs) : quotaConfig.quotaRefreshIntervalMs,
    quotaFetchTimeoutMs: Number(next?.quotaFetchTimeoutMs) > 0 ? Math.min(Number(next.quotaFetchTimeoutMs), 30_000) : quotaConfig.quotaFetchTimeoutMs,
    quotaCooldownMaxHours: Number(next?.quotaCooldownMaxHours) > 0 ? Number(next.quotaCooldownMaxHours) : quotaConfig.quotaCooldownMaxHours
  };
  // PHASE 3: Budget settings
  if (next?.budgets) {
    if (next.budgets.globalDailyLimit !== undefined) {
      quotaState.budgets.globalDailyLimit = Math.max(0, Number(next.budgets.globalDailyLimit) || 0);
    }
    if (next.budgets.autoDowngrade !== undefined) {
      quotaState.budgets.autoDowngrade = Boolean(next.budgets.autoDowngrade);
    }
    if (next.budgets.downgradeThreshold !== undefined) {
      quotaState.budgets.downgradeThreshold = Number(next.budgets.downgradeThreshold) || 0.9;
    }
    if (next.budgets.alertThresholds) {
      quotaState.budgets.alertThresholds = next.budgets.alertThresholds;
    }
  }
  if (next?.providerBudgets) {
    for (const [prov, b] of Object.entries(next.providerBudgets)) {
      setProviderBudget(prov, b);
    }
  }
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('quota_cfg:v1', JSON.stringify(quotaConfig));
    quotaLoadedAt = Date.now();
  }
  return quotaConfig;
}

function getSlotRecord(provider, slotIndex) {
  ensureCurrentDay();
  const k = `${provider}#${slotIndex}`;
  if (!quotaState.providers[k]) {
    quotaState.providers[k] = {
      reqToday: 0,
      tokensToday: 0,
      reqMin: 0,
      minWindowStart: Date.now(),
      remainingReq: null,
      remainingTok: null,
      restUntil: 0
    };
  }
  const rec = quotaState.providers[k];
  if (Date.now() - rec.minWindowStart > 60_000) {
    rec.minWindowStart = Date.now();
    rec.reqMin = 0;
  }
  return rec;
}

export function isSlotResting(provider, slotIndex, { ignoreRest = false } = {}) {
  const rec = getSlotRecord(provider, slotIndex);
  if (!ignoreRest) {
    if (rec.restUntil && Date.now() < rec.restUntil) return true;
    if (rec.restUntil && Date.now() >= rec.restUntil) rec.restUntil = 0;
  }

  // PHASE 1: Per-key RPM limit check
  const rpmLimit = quotaConfig.keyRpmLimits?.[provider]?.[slotIndex];
  if (rpmLimit && rec.reqMin >= rpmLimit) return true;

  // Soft per-minute cap on single key to avoid bursting into 429
  if (provider === 'groq' && rec.reqMin >= 25) return true;
  if (provider === 'mistral' && rec.reqMin >= 15) return true;
  if (provider === 'gemini' && rec.reqMin >= 12) return true;
  return false;
}

export function getSlotReqToday(provider, slotIndex) {
  return getSlotRecord(provider, slotIndex).reqToday;
}

// PHASE 1: Get RPM limit for a key slot
export function getKeyRpmLimit(provider, slotIndex) {
  return quotaConfig.keyRpmLimits?.[provider]?.[slotIndex] ?? null;
}

// PHASE 1: Set RPM limit for a key slot
export async function setKeyRpmLimit(env, provider, slotIndex, rpmLimit) {
  if (!quotaConfig.keyRpmLimits) quotaConfig.keyRpmLimits = {};
  if (!quotaConfig.keyRpmLimits[provider]) quotaConfig.keyRpmLimits[provider] = {};
  quotaConfig.keyRpmLimits[provider][slotIndex] = rpmLimit;

  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('quota_cfg:v1', JSON.stringify(quotaConfig));
    quotaLoadedAt = Date.now();
  }
  return quotaConfig.keyRpmLimits[provider][slotIndex];
}

// PHASE 1: Record hourly usage bucket for prediction
function recordHourlyUsage(provider, slotIndex) {
  if (!quotaConfig.predictExhaustionEnabled) return;
  const hour = Math.floor(Date.now() / 3600_000);
  const k = `${provider}#${slotIndex}#${hour}`;
  if (!quotaState.hourlyUsage[k]) quotaState.hourlyUsage[k] = 0;
  quotaState.hourlyUsage[k] += 1;

  // Clean up old hourly buckets (keep last 48 hours)
  const cutoffHour = hour - 48;
  for (const key of Object.keys(quotaState.hourlyUsage)) {
    const parts = key.split('#');
    const h = Number(parts[parts.length - 1]);
    if (h < cutoffHour) delete quotaState.hourlyUsage[key];
  }
}

// PHASE 1: Predict key exhaustion based on recent hourly usage
export function predictKeyExhaustion(provider, slotIndex) {
  if (!quotaConfig.predictExhaustionEnabled) return null;

  const hour = Math.floor(Date.now() / 3600_000);
  const windowMinutes = quotaConfig.predictionWindowMinutes;
  const currentTime = Date.now();

  // Collect recent usage across last few hours
  let totalUsage = 0;
  let hoursWithData = 0;
  for (let h = hour - 3; h <= hour; h++) {
    const k = `${provider}#${slotIndex}#${h}`;
    if (quotaState.hourlyUsage[k]) {
      totalUsage += quotaState.hourlyUsage[k];
      hoursWithData += 1;
    }
  }

  if (hoursWithData === 0) return null;

  // Calculate average requests per minute from recent hours
  const totalMinutes = hoursWithData * 60;
  const avgRpm = totalUsage / totalMinutes;

  if (avgRpm <= 0) return null;

  // Check if RPM limit exists
  const rpmLimit = quotaConfig.keyRpmLimits?.[provider]?.[slotIndex];
  if (!rpmLimit) {
    // No RPM limit set - predict based on daily patterns instead
    return {
      provider,
      slotIndex,
      avgRpm: Number(avgRpm.toFixed(2)),
      predictedExhaustionMinutes: null,
      remainingMinutes: null,
      confidence: 0.3,
      message: 'No RPM limit set - using historical average only'
    };
  }

  // Current minute usage
  const rec = getSlotRecord(provider, slotIndex);
  const usedThisMinute = rec.reqMin;
  const remainingThisMinute = Math.max(0, rpmLimit - usedThisMinute);

  // Time until RPM window resets (up to 60 seconds)
  const secondsUntilReset = Math.max(0, 60_000 - (currentTime - rec.minWindowStart));
  const minutesUntilReset = secondsUntilReset / 60_000;

  // Predict exhaustion: at current rate, when will we hit the limit?
  // If we've used X requests this minute and rate is avgRpm/min:
  const minutesToLimit = (rpmLimit - usedThisMinute) / avgRpm;

  // Confidence based on data availability
  const confidence = Math.min(0.95, 0.3 + (hoursWithData * 0.2));

  return {
    provider,
    slotIndex,
    rpmLimit,
    usedThisMinute,
    remainingThisMinute,
    avgRpm: Number(avgRpm.toFixed(2)),
    minutesUntilReset: Number(minutesUntilReset.toFixed(2)),
    predictedExhaustionMinutes: Number(Math.max(0, minutesToLimit).toFixed(2)),
    confidence: Number(confidence.toFixed(2)),
    willExhaustWithinWindow: minutesToLimit <= windowMinutes && confidence >= quotaConfig.exhaustionConfidenceThreshold
  };
}

// PHASE 1: Get all keys predicted to exhaust soon
export function getPredictedExhaustions(provider = null) {
  if (!quotaConfig.predictExhaustionEnabled) return [];

  const results = [];
  const now = Date.now();
  const hour = Math.floor(now / 3600_000);

  // Check all slot keys that have usage data
  for (const key of Object.keys(quotaState.providers)) {
    const parts = key.split('#');
    const prov = parts[0];
    const slot = Number(parts[1]);

    if (provider && prov !== provider) continue;

    // Also check hourly usage keys for keys that might not have provider records yet
    const pred = predictKeyExhaustion(prov, slot);
    if (pred && pred.willExhaustWithinWindow) {
      results.push(pred);
    }
  }

  // Sort by predicted exhaustion time (soonest first)
  results.sort((a, b) => (a.predictedExhaustionMinutes || 999) - (b.predictedExhaustionMinutes || 999));
  return results;
}

// PHASE 2: Record analytics for a request
export function recordAnalytics(provider, slotIndex, { ok, latencyMs = 0, tokens = 0, error = null }) {
  ensureCurrentDay();
  if (!quotaState.analytics) {
    quotaState.analytics = { providers: {}, errorTracking: {}, latencySamples: {}, alerts: [] };
  }
  const hour = Math.floor(Date.now() / 3600_000);
  const date = new Date().toISOString().slice(0, 10);
  const slotKey = `${provider}#${slotIndex}`;

  // Initialize provider analytics
  if (!quotaState.analytics.providers[provider]) {
    quotaState.analytics.providers[provider] = { hourly: {}, daily: {} };
  }
  const pa = quotaState.analytics.providers[provider];

  // Hourly tracking
  if (!pa.hourly[hour]) {
    pa.hourly[hour] = { reqs: 0, tokens: 0, errors: 0, latencySum: 0 };
  }
  pa.hourly[hour].reqs += 1;
  pa.hourly[hour].tokens += tokens;
  if (!ok) pa.hourly[hour].errors += 1;
  pa.hourly[hour].latencySum += latencyMs;

  // Daily tracking
  if (!pa.daily[date]) {
    pa.daily[date] = { reqs: 0, tokens: 0, errors: 0 };
  }
  pa.daily[date].reqs += 1;
  pa.daily[date].tokens += tokens;
  if (!ok) pa.daily[date].errors += 1;

  // Error tracking per slot
  if (!quotaState.analytics.errorTracking[slotKey]) {
    quotaState.analytics.errorTracking[slotKey] = { errors: [], lastError: null, errorRate: 0, totalReqs: 0 };
  }
  const et = quotaState.analytics.errorTracking[slotKey];
  et.totalReqs += 1;
  if (!ok) {
    et.errors.push({ ts: Date.now(), error: String(error || '').slice(0, 100) });
    et.lastError = String(error || '').slice(0, 100);
    // Keep last 20 errors
    if (et.errors.length > 20) et.errors = et.errors.slice(-20);
  }
  et.errorRate = et.totalReqs > 0 ? et.errors.length / et.totalReqs : 0;

  // Latency samples per provider
  if (!quotaState.analytics.latencySamples[provider]) {
    quotaState.analytics.latencySamples[provider] = [];
  }
  if (latencyMs > 0) {
    const samples = quotaState.analytics.latencySamples[provider];
    samples.push(latencyMs);
    // Keep last 100 samples
    if (samples.length > 100) samples.shift();
  }

  // Clean up old hourly data (keep last 48 hours)
  const cutoffHour = hour - 48;
  for (const h of Object.keys(pa.hourly)) {
    if (Number(h) < cutoffHour) delete pa.hourly[h];
  }

  // Clean up old daily data (keep last 30 days)
  const cutoffDate = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  for (const d of Object.keys(pa.daily)) {
    if (d < cutoffDate) delete pa.daily[d];
  }
}

// PHASE 2: Get usage analytics summary
export function getUsageAnalytics(provider = null) {
  ensureCurrentDay();
  if (!quotaState.analytics) {
    quotaState.analytics = { providers: {}, errorTracking: {}, latencySamples: {}, alerts: [] };
  }
  const now = Date.now();
  const hour = Math.floor(now / 3600_000);
  const date = new Date().toISOString().slice(0, 10);
  const last24h = hour - 24;

  const result = {
    timestamp: new Date().toISOString(),
    providers: {}
  };

  const providers = provider ? [provider] : Object.keys(quotaState.analytics.providers);

  for (const prov of providers) {
    const pa = quotaState.analytics.providers[prov];
    if (!pa) continue;

    // Last 24h hourly data
    const hourlyData = [];
    for (let h = last24h; h <= hour; h++) {
      const hd = pa.hourly[h];
      hourlyData.push({
        hour: h,
        hourLabel: new Date(h * 3600_000).toISOString().slice(11, 16),
        reqs: hd?.reqs || 0,
        tokens: hd?.tokens || 0,
        errors: hd?.errors || 0,
        avgLatency: hd && hd.reqs > 0 ? Math.round(hd.latencySum / hd.reqs) : 0
      });
    }

    // Today's totals
    const todayData = pa.daily[date] || { reqs: 0, tokens: 0, errors: 0 };

    // Latency percentiles
    const samples = (quotaState.analytics.latencySamples[prov] || []).sort((a, b) => a - b);
    const p50 = samples.length ? samples[Math.floor(samples.length * 0.5)] : 0;
    const p95 = samples.length ? samples[Math.floor(samples.length * 0.95)] : 0;
    const p99 = samples.length ? samples[Math.floor(samples.length * 0.99)] : 0;
    const avgLatency = samples.length ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length) : 0;

    // Error rate across all slots for this provider
    let totalErrors = 0;
    let totalReqs = 0;
    const slotErrors = {};
    for (const [slotKey, et] of Object.entries(quotaState.analytics.errorTracking)) {
      if (slotKey.startsWith(prov + '#')) {
        totalErrors += et.errors.length;
        totalReqs += et.totalReqs;
        slotErrors[slotKey] = {
          errorRate: Number((et.errorRate * 100).toFixed(1)),
          lastError: et.lastError,
          recentErrors: et.errors.slice(-5)
        };
      }
    }

    result.providers[prov] = {
      hourly24h: hourlyData,
      today: {
        reqs: todayData.reqs,
        tokens: todayData.tokens,
        errors: todayData.errors,
        errorRate: todayData.reqs > 0 ? Number(((todayData.errors / todayData.reqs) * 100).toFixed(1)) : 0
      },
      latency: {
        samples: samples.length,
        avg: avgLatency,
        p50,
        p95,
        p99
      },
      slots: slotErrors,
      totalErrors,
      totalReqs,
      overallErrorRate: totalReqs > 0 ? Number(((totalErrors / totalReqs) * 100).toFixed(1)) : 0
    };
  }

  return result;
}

// PHASE 4: Get 30-day analytics history summary
export function getAnalyticsHistory(days = 30) {
  ensureCurrentDay();
  if (!quotaState.analytics) {
    quotaState.analytics = { providers: {}, errorTracking: {}, latencySamples: {}, alerts: [] };
  }
  const result = { days: [], providers: {} };
  const now = Date.now();
  const cutoffDate = new Date(now - days * 86400_000).toISOString().slice(0, 10);

  // Collect all dates
  const allDates = new Set();
  for (const pa of Object.values(quotaState.analytics.providers)) {
    for (const d of Object.keys(pa.daily || {})) {
      if (d >= cutoffDate) allDates.add(d);
    }
  }

  const sortedDates = [...allDates].sort();

  for (const prov of Object.keys(quotaState.analytics.providers)) {
    const pa = quotaState.analytics.providers[prov];
    const dailyData = [];
    let totalReqs = 0, totalTokens = 0, totalErrors = 0;

    for (const d of sortedDates) {
      const dd = pa.daily?.[d] || { reqs: 0, tokens: 0, errors: 0 };
      dailyData.push({ date: d, reqs: dd.reqs, tokens: dd.tokens, errors: dd.errors });
      totalReqs += dd.reqs;
      totalTokens += dd.tokens;
      totalErrors += dd.errors;
    }

    result.providers[prov] = {
      daily: dailyData,
      totals: { reqs: totalReqs, tokens: totalTokens, errors: totalErrors },
      errorRate: totalReqs > 0 ? Number(((totalErrors / totalReqs) * 100).toFixed(1)) : 0
    };
  }

  result.dates = sortedDates;
  return result;
}

// PHASE 2: Get provider health report
export function getProviderHealthReport() {
  ensureCurrentDay();
  if (!quotaState.analytics) {
    quotaState.analytics = { providers: {}, errorTracking: {}, latencySamples: {}, alerts: [] };
  }
  const analytics = getUsageAnalytics();
  const predictions = getPredictedExhaustions();
  const quotaSnap = getQuotaSnapshot();

  const providers = {};
  for (const [prov, data] of Object.entries(analytics.providers)) {
    const quotaProv = quotaSnap.byProvider?.[prov];
    providers[prov] = {
      status: data.overallErrorRate > 20 ? 'degraded' : (data.today.reqs > 0 ? 'active' : 'idle'),
      todayReqs: data.today.reqs,
      todayErrors: data.today.errors,
      errorRate: data.overallErrorRate,
      avgLatency: data.latency.avg,
      p95Latency: data.latency.p95,
      activeKeys: quotaProv?.availableKeys || 0,
      totalKeys: quotaProv?.totalKeys || 0,
      restingSlots: quotaProv?.restingSlots || 0,
      predictions: predictions.filter(p => p.provider === prov)
    };
  }

  return {
    timestamp: new Date().toISOString(),
    providers,
    totalPredictions: predictions.length,
    criticalPredictions: predictions.filter(p => p.willExhaustWithinWindow).length
  };
}

// PHASE 2: Check exhaustion alerts and return alerts to send
export function checkExhaustionAlerts() {
  if (!quotaState.analytics) {
    quotaState.analytics = { providers: {}, errorTracking: {}, latencySamples: {}, alerts: [] };
  }
  if (!quotaConfig.predictExhaustionEnabled) return [];

  const predictions = getPredictedExhaustions();
  const alerts = [];

  for (const pred of predictions) {
    if (pred.willExhaustWithinWindow) {
      alerts.push({
        type: 'quota_exhaustion',
        provider: pred.provider,
        slotIndex: pred.slotIndex,
        severity: pred.predictedExhaustionMinutes <= 5 ? 'critical' : 'warning',
        message: `Key ${pred.provider}#${pred.slotIndex} predicted to exhaust in ${pred.predictedExhaustionMinutes} min (avg ${pred.avgRpm} RPM, limit ${pred.rpmLimit})`,
        prediction: pred
      });
    }
  }

  // Check provider health degradation
  const health = getProviderHealthReport();
  for (const [prov, data] of Object.entries(health.providers)) {
    if (data.status === 'degraded' && data.todayReqs > 10) {
      alerts.push({
        type: 'provider_degradation',
        provider: prov,
        severity: 'warning',
        message: `Provider ${prov} degraded: ${data.errorRate}% error rate (${data.todayErrors}/${data.todayReqs} requests failed)`,
        health: data
      });
    }
  }

  // Store alerts in history
  for (const alert of alerts) {
    quotaState.analytics.alerts.unshift({
      ts: new Date().toISOString(),
      ...alert
    });
  }
  // Keep last 50 alerts
  if (quotaState.analytics.alerts.length > 50) {
    quotaState.analytics.alerts = quotaState.analytics.alerts.slice(0, 50);
  }

  return alerts;
}

// PHASE 2: Get alert history
export function getAlertHistory(limit = 20) {
  return (quotaState.analytics.alerts || []).slice(0, limit);
}

// PHASE 3: Set budget for a provider
export function setProviderBudget(provider, { daily = 0, weekly = 0, monthly = 0 } = {}) {
  if (!quotaState.budgets.providers[provider]) {
    quotaState.budgets.providers[provider] = {
      daily: { limit: 0, used: 0, resetAt: 0 },
      weekly: { limit: 0, used: 0, resetAt: 0 },
      monthly: { limit: 0, used: 0, resetAt: 0 }
    };
  }
  const b = quotaState.budgets.providers[provider];
  if (daily > 0) b.daily.limit = daily;
  if (weekly > 0) b.weekly.limit = weekly;
  if (monthly > 0) b.monthly.limit = monthly;

  // Set reset times
  const now = Date.now();
  if (!b.daily.resetAt || b.daily.resetAt < now) {
    b.daily.resetAt = new Date(new Date().setHours(24, 0, 0, 0)).getTime();
    b.daily.used = 0;
  }
  if (!b.weekly.resetAt || b.weekly.resetAt < now) {
    const d = new Date();
    d.setDate(d.getDate() + (7 - d.getDay()));
    d.setHours(0, 0, 0, 0);
    b.weekly.resetAt = d.getTime();
    b.weekly.used = 0;
  }
  if (!b.monthly.resetAt || b.monthly.resetAt < now) {
    const d = new Date();
    d.setMonth(d.getMonth() + 1, 1);
    d.setHours(0, 0, 0, 0);
    b.monthly.resetAt = d.getTime();
    b.monthly.used = 0;
  }

  return b;
}

// PHASE 3: Record budget usage
export function recordBudgetUsage(provider, tokens = 1) {
  const now = Date.now();
  const b = quotaState.budgets.providers[provider];
  if (!b) return { allowed: true };

  // Reset if needed
  if (b.daily.resetAt && now >= b.daily.resetAt) {
    b.daily.used = 0;
    b.daily.resetAt = new Date(new Date().setHours(24, 0, 0, 0)).getTime();
  }
  if (b.weekly.resetAt && now >= b.weekly.resetAt) {
    b.weekly.used = 0;
    const d = new Date();
    d.setDate(d.getDate() + (7 - d.getDay()));
    d.setHours(0, 0, 0, 0);
    b.weekly.resetAt = d.getTime();
  }
  if (b.monthly.resetAt && now >= b.monthly.resetAt) {
    b.monthly.used = 0;
    const d = new Date();
    d.setMonth(d.getMonth() + 1, 1);
    d.setHours(0, 0, 0, 0);
    b.monthly.resetAt = d.getTime();
  }

  // Check budgets
  let allowed = true;
  let reason = '';
  if (b.daily.limit > 0 && b.daily.used + tokens > b.daily.limit) {
    allowed = false;
    reason = 'daily_budget_exceeded';
  }
  if (b.weekly.limit > 0 && b.weekly.used + tokens > b.weekly.limit) {
    allowed = false;
    reason = 'weekly_budget_exceeded';
  }
  if (b.monthly.limit > 0 && b.monthly.used + tokens > b.monthly.limit) {
    allowed = false;
    reason = 'monthly_budget_exceeded';
  }

  if (allowed) {
    b.daily.used += tokens;
    b.weekly.used += tokens;
    b.monthly.used += tokens;
  }

  // Global budget check
  if (quotaState.budgets.globalDailyLimit > 0) {
    if (quotaState.budgets.globalDailyResetAt && now >= quotaState.budgets.globalDailyResetAt) {
      quotaState.budgets.globalDailyUsed = 0;
      quotaState.budgets.globalDailyResetAt = new Date(new Date().setHours(24, 0, 0, 0)).getTime();
    }
    if (quotaState.budgets.globalDailyUsed + tokens > quotaState.budgets.globalDailyLimit) {
      allowed = false;
      reason = 'global_daily_budget_exceeded';
    } else if (allowed) {
      quotaState.budgets.globalDailyUsed += tokens;
    }
  }

  return { allowed, reason, budget: b };
}

// PHASE 3: Get budget status
export function getBudgetStatus(provider = null) {
  if (!quotaState.budgets) {
    quotaState.budgets = { providers: {}, globalDailyLimit: 0, globalDailyUsed: 0, globalDailyResetAt: 0, alertThresholds: [0.5, 0.8, 0.95], autoDowngrade: true, downgradeThreshold: 0.9 };
  }
  const now = Date.now();
  const result = { global: {}, providers: {} };

  // Global budget
  result.global = {
    dailyLimit: quotaState.budgets.globalDailyLimit,
    dailyUsed: quotaState.budgets.globalDailyUsed,
    dailyRemaining: Math.max(0, quotaState.budgets.globalDailyLimit - quotaState.budgets.globalDailyUsed),
    dailyPercent: quotaState.budgets.globalDailyLimit > 0
      ? Number(((quotaState.budgets.globalDailyUsed / quotaState.budgets.globalDailyLimit) * 100).toFixed(1))
      : 0,
    resetAt: quotaState.budgets.globalDailyResetAt
  };

  const providers = provider ? [provider] : Object.keys(quotaState.budgets.providers);
  for (const prov of providers) {
    const b = quotaState.budgets.providers[prov];
    if (!b) continue;
    result.providers[prov] = {
      daily: {
        limit: b.daily.limit,
        used: b.daily.used,
        remaining: Math.max(0, b.daily.limit - b.daily.used),
        percent: b.daily.limit > 0 ? Number(((b.daily.used / b.daily.limit) * 100).toFixed(1)) : 0,
        resetAt: b.daily.resetAt
      },
      weekly: {
        limit: b.weekly.limit,
        used: b.weekly.used,
        remaining: Math.max(0, b.weekly.limit - b.weekly.used),
        percent: b.weekly.limit > 0 ? Number(((b.weekly.used / b.weekly.limit) * 100).toFixed(1)) : 0,
        resetAt: b.weekly.resetAt
      },
      monthly: {
        limit: b.monthly.limit,
        used: b.monthly.used,
        remaining: Math.max(0, b.monthly.limit - b.monthly.used),
        percent: b.monthly.limit > 0 ? Number(((b.monthly.used / b.monthly.limit) * 100).toFixed(1)) : 0,
        resetAt: b.monthly.resetAt
      }
    };
  }

  return result;
}

// PHASE 3: Check if budget allows request (for auto-downgrade)
export function shouldDowngradeModel(provider) {
  if (!quotaState.budgets.autoDowngrade) return false;
  const b = quotaState.budgets.providers[provider];
  if (!b || b.daily.limit === 0) return false;
  const percent = b.daily.limit > 0 ? b.daily.used / b.daily.limit : 0;
  return percent >= quotaState.budgets.downgradeThreshold;
}

// PHASE 3: Set global daily budget
export function setGlobalDailyBudget(limit) {
  quotaState.budgets.globalDailyLimit = Math.max(0, Number(limit) || 0);
  if (quotaState.budgets.globalDailyLimit > 0 && !quotaState.budgets.globalDailyResetAt) {
    quotaState.budgets.globalDailyResetAt = new Date(new Date().setHours(24, 0, 0, 0)).getTime();
  }
  return quotaState.budgets.globalDailyLimit;
}

// PHASE 3: Get budget alerts
export function getBudgetAlerts() {
  if (!quotaState.budgets) {
    quotaState.budgets = { providers: {}, globalDailyLimit: 0, globalDailyUsed: 0, globalDailyResetAt: 0, alertThresholds: [0.5, 0.8, 0.95], autoDowngrade: true, downgradeThreshold: 0.9 };
  }
  const alerts = [];
  const status = getBudgetStatus();

  // Global budget alerts
  if (status.global.dailyLimit > 0) {
    for (const threshold of quotaState.budgets.alertThresholds) {
      if (status.global.dailyPercent / 100 >= threshold) {
        alerts.push({
          type: 'budget_alert',
          scope: 'global',
          severity: threshold >= 0.95 ? 'critical' : (threshold >= 0.8 ? 'warning' : 'info'),
          message: `Global daily budget at ${status.global.dailyPercent}% (${status.global.dailyUsed}/${status.global.dailyLimit})`,
          threshold
        });
        break; // Only highest threshold
      }
    }
  }

  // Per-provider budget alerts
  for (const [prov, data] of Object.entries(status.providers)) {
    if (data.daily.limit > 0) {
      for (const threshold of quotaState.budgets.alertThresholds) {
        if (data.daily.percent / 100 >= threshold) {
          alerts.push({
            type: 'budget_alert',
            scope: prov,
            severity: threshold >= 0.95 ? 'critical' : (threshold >= 0.8 ? 'warning' : 'info'),
            message: `Provider ${prov} daily budget at ${data.daily.percent}% (${data.daily.used}/${data.daily.limit})`,
            threshold
          });
          break;
        }
      }
    }
  }

  return alerts;
}

export function isWorkersAISoftCapped() {
  ensureCurrentDay();
  return quotaConfig.enabled && quotaState.workersAiNeuronsToday >= quotaConfig.workersAiSoftCapNeurons;
}

export function markWorkersAIExhausted() {
  ensureCurrentDay();
  quotaState.workersAiNeuronsToday = Math.max(
    quotaState.workersAiNeuronsToday,
    quotaConfig.workersAiSoftCapNeurons || 8500
  );
}

// ── Quota exhaustion cooldown / model hiding ────────────────────────────────
// Bucket boundaries we can fall back to when a provider advertises no reset
// time. All UTC, matching how free tiers usually meter.
function nextUtcMidnight(now = Date.now()) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

function nextUtcWeekStart(now = Date.now()) {
  const d = new Date(now);
  const delta = ((8 - d.getUTCDay()) % 7) || 7; // next Monday 00:00 UTC
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + delta);
}

function nextUtcMonthStart(now = Date.now()) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

function quotaMaxEstimateMs() {
  return Math.max(1, Number(quotaConfig.quotaCooldownMaxHours) || 48) * 3_600_000;
}

// Reads a provider reset hint: epoch seconds/millis, an ISO timestamp, or a
// delta such as "45", "30s", "4500ms", "2h". Returns epoch ms or null.
function parseResetAt(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const now = Date.now();
  const horizon = now + 400 * 86_400_000;
  if (/^\d{9,13}$/.test(raw)) {
    const n = Number(raw);
    const ms = raw.length <= 10 ? n * 1000 : n;
    return ms >= now - 86_400_000 && ms <= horizon ? ms : null;
  }
  const iso = Date.parse(raw);
  if (Number.isFinite(iso) && iso >= now - 86_400_000 && iso <= horizon) return iso;
  const m = raw.match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i);
  if (m) {
    const unit = (m[2] || 's').toLowerCase();
    const mult = unit === 'ms' ? 1 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : unit === 'd' ? 86_400_000 : 1000;
    const delta = Number(m[1]) * mult;
    if (delta > 0 && delta <= 400 * 86_400_000) return now + delta;
  }
  return null;
}

// Ordered most-specific first: a message that names a month wins over the
// generic "days" it may also mention.
const QUOTA_SCOPE_PATTERNS = [
  ['monthly', /monthly|per\s+month|\bmonth\b|billing|insufficient\s+balance|out\s+of\s+(?:credit|credits|funds)|no\s+(?:more\s+)?credits?|payment\s+required/i],
  ['weekly', /weekly|per\s+week|\bweeks?\b/i],
  ['daily', /daily|per\s+day|\bdays?\b|free\s+(?:tier|plan|allocation)|24[\s-]?hours?|quota|resource[_ ]exhausted|exceeded your current|usage limit/i]
];

// Decides whether a failed response means "this bucket is spent until it
// refills" (park the model) or a plain per-minute burst (leave it alone — the
// existing per-key 429 cooldown already covers those).
// Also classifies `granularity`: 'account' (credits/billing/monthly key-wide) vs
// 'model' (model-specific daily/quota bucket so other models keep using the key).
// Returns { scope, quotaKey, resetAt, reason, granularity } or null.
export function classifyQuotaExhaustion({ status, headers, error, retryAfterSec } = {}) {
  const code = Number(status);
  if (code !== 429 && code !== 403 && code !== 402) return null;
  const hdr = typeof headers?.get === 'function' ? headers : null;
  const text = String(error || '');
  const now = Date.now();

  // 1. Longest reset window the response advertises.
  let resetAt = null;
  for (const k of ['x-ratelimit-reset', 'x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens', 'x-quota-reset', 'retry-after', 'x-reset-after']) {
    const parsed = parseResetAt(hdr?.get?.(k));
    if (parsed && (!resetAt || parsed > resetAt)) resetAt = parsed;
  }
  if (Number(retryAfterSec) > 0) {
    const ra = now + Number(retryAfterSec) * 1000;
    if (!resetAt || ra > resetAt) resetAt = ra;
  }
  const waitMs = resetAt === null ? null : resetAt - now;

  // 2. Wording that names a quota bucket rather than a burst window.
  const saysBucket = QUOTA_SCOPE_PATTERNS.some(([, re]) => re.test(text));

  // 3. Evidence gate.
  if (waitMs === null && !saysBucket && code !== 402) return null; // no signal at all
  if (waitMs !== null && waitMs < QUOTA_CD_MIN_MS) return null;    // sub-minute = burst
  if (waitMs !== null && waitMs <= QUOTA_CD_BUCKET_MS && !saysBucket && code !== 402) return null;

  // 4. Scope, granularity, then a reset estimate when the provider gave us none.
  let scope = null;
  for (const [s, re] of QUOTA_SCOPE_PATTERNS) {
    if (re.test(text)) { scope = s; break; }
  }
  if (!scope) scope = code === 402 ? 'monthly' : 'daily';
  const granularity = (code === 402 || scope === 'monthly' || ACCOUNT_EXHAUSTION_RE.test(text))
    ? 'account'
    : 'model';
  if (resetAt === null) {
    resetAt = scope === 'monthly' ? nextUtcMonthStart(now)
      : scope === 'weekly' ? nextUtcWeekStart(now)
      : nextUtcMidnight(now);
  }

  // Trust an explicit provider window up to the hard cap; cap our own guesses
  // much tighter so a guess can never hide a model for weeks.
  const capMs = waitMs !== null ? QUOTA_CD_HARD_CAP_MS : quotaMaxEstimateMs();
  const until = Math.min(Math.max(resetAt, now + QUOTA_CD_MIN_MS), now + capMs);
  const quotaKey = hdr?.get?.('x-ratelimit-limit') || hdr?.get?.('x-quota-limit') || null;
  const reason = waitMs !== null
    ? `${code} ${scope}_quota_exhausted (resets in ${Math.max(1, Math.round(waitMs / 60000))}m)`
    : `${code} ${scope}_quota_exhausted`;
  return { scope, quotaKey, resetAt: until, reason, granularity };
}

function getNextCanaryProbeAt(entry) {
  if (!entry) return 0;
  const base = Number(entry.firstAt || entry.at || Date.now());
  if (!entry.lastProbedAt) {
    const initialAt = base + CANARY_BACKOFF_MS[0];
    const nearExpiry = Number(entry.until || 0) - CANARY_BACKOFF_MS[0];
    return nearExpiry > 0 ? Math.min(initialAt, nearExpiry) : initialAt;
  }
  const idx = Math.min(Math.max(0, (Number(entry.probeCount) || 1) - 1), CANARY_BACKOFF_MS.length - 1);
  return Number(entry.lastProbedAt) + CANARY_BACKOFF_MS[idx];
}

export function isCooldownDueForCanaryProbe(entry, now = Date.now()) {
  if (!entry) return false;
  const remainingMs = Number(entry.until || 0) - now;
  const lastProbedAt = Number(entry.lastProbedAt || 0);
  // Close to natural expiry: probe at most once every 5m so it can recover cleanly.
  if (remainingMs <= 15 * 60_000) {
    return !lastProbedAt || (now - lastProbedAt) >= 5 * 60_000;
  }
  return now >= getNextCanaryProbeAt(entry);
}

export function restModelSlotUntil(provider, model, slotIndex, until, { scope = 'daily', reason = '' } = {}) {
  const p = String(provider || '').trim();
  const m = String(model || '').trim();
  if (!p || !m || slotIndex === null || slotIndex === undefined) return 0;
  const now = Date.now();
  const target = Math.min(Math.max(Number(until) || (now + QUOTA_CD_DEFAULT_MS), now + QUOTA_CD_MIN_MS), now + QUOTA_CD_HARD_CAP_MS);
  const k = `${p}::${m}#${slotIndex}`;
  const prev = modelSlotCooldowns.get(k);
  const nextUntil = prev && prev.until > target ? prev.until : target;
  modelSlotCooldowns.set(k, { until: nextUntil, scope, reason: String(reason || '').slice(0, 120), at: now });
  if (modelSlotCooldowns.size > QUOTA_CD_MAX_ENTRIES * 2) {
    for (const [ek, ev] of modelSlotCooldowns) {
      if (!ev || ev.until <= now) modelSlotCooldowns.delete(ek);
    }
  }
  return nextUntil;
}

export function isModelSlotExhausted(provider, model, slotIndex) {
  if (!provider || !model || slotIndex === null || slotIndex === undefined) return false;
  const k = `${provider}::${model}#${slotIndex}`;
  const e = modelSlotCooldowns.get(k);
  if (!e) return false;
  if (Date.now() >= e.until) {
    modelSlotCooldowns.delete(k);
    return false;
  }
  return true;
}

export function clearModelSlotRest(provider, model, slotIndex = null) {
  const p = String(provider || '').trim();
  const m = String(model || '').trim();
  if (!p || !m) return 0;
  if (slotIndex !== null && slotIndex !== undefined) {
    return modelSlotCooldowns.delete(`${p}::${m}#${slotIndex}`) ? 1 : 0;
  }
  const prefix = `${p}::${m}#`;
  let cleared = 0;
  for (const k of [...modelSlotCooldowns.keys()]) {
    if (k.startsWith(prefix)) {
      modelSlotCooldowns.delete(k);
      cleared += 1;
    }
  }
  return cleared;
}

function trimQuotaCooldowns() {
  const now = Date.now();
  for (const [k, v] of quotaCooldowns) {
    if (!v || Number(v.until) <= now) quotaCooldowns.delete(k);
  }
  if (quotaCooldowns.size > QUOTA_CD_MAX_ENTRIES) {
    const oldest = [...quotaCooldowns.entries()].sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
    for (const [k] of oldest.slice(0, quotaCooldowns.size - QUOTA_CD_MAX_ENTRIES)) quotaCooldowns.delete(k);
  }
}

function persistQuotaCooldowns(env) {
  if (!env?.GATEWAY_KV) return;
  try {
    trimQuotaCooldowns();
    const obj = {};
    for (const [k, v] of quotaCooldowns) obj[k] = v;
    kvWriteMaybe(env, QUOTA_CD_KV_KEY, JSON.stringify(obj));
  } catch {}
}

// Park provider+model until `until` (epoch ms). Called when a response proves
// the bucket is empty; cleared automatically at `until` or on the next success.
export function recordQuotaExhaustion(env, { provider, model, scope = 'daily', quotaKey = null, resetAt, reason = '', status = 429, maxParkMs = null, granularity = null } = {}) {
  const p = String(provider || '').trim();
  const m = String(model || '').trim();
  if (!p || !m || quotaConfig.quotaCooldownEnabled === false) return null;
  const now = Date.now();
  const requested = Number(resetAt) || now + QUOTA_CD_DEFAULT_MS;
  const capMs = Number(maxParkMs) > 0 ? Math.min(Number(maxParkMs), QUOTA_CD_HARD_CAP_MS) : QUOTA_CD_HARD_CAP_MS;
  const until = Math.min(Math.max(requested, now + QUOTA_CD_MIN_MS), now + capMs);
  const k = `${p}::${m}`;
  const prev = quotaCooldowns.get(k);
  const live = prev && Number(prev.until) > now ? prev : null;
  const resolvedGranularity = (granularity === 'account' || Number(status) === 402 || scope === 'monthly')
    ? 'account'
    : (granularity || live?.granularity || 'model');
  const entry = {
    until,
    scope: String(scope || 'daily'),
    granularity: resolvedGranularity,
    quotaKey: quotaKey ? String(quotaKey).slice(0, 64) : null,
    reason: String(reason || '').slice(0, 160),
    status: Number(status) || 429,
    hits: (live && live.hits ? live.hits : 0) + 1,
    firstAt: (live && live.firstAt) || now,
    at: now,
    lastProbedAt: live?.lastProbedAt || 0,
    probeCount: live?.probeCount || 0,
    lastProbeStatus: live?.lastProbeStatus ?? null
  };
  quotaCooldowns.set(k, entry);
  trimQuotaCooldowns();
  noteQuotaTransition(p, m, 'EXHAUSTED', entry.reason || 'quota_exhausted', entry.until);
  // Only spend a KV write when the parking decision is new or got longer.
  if (!live || entry.until > Number(live.until)) persistQuotaCooldowns(env);
  return entry;
}

export async function recordQuotaProbeOutcome(env, provider, model, { ok = false, status = 0, error = '', headers = null } = {}) {
  const p = String(provider || '').trim();
  const m = String(model || '').trim();
  if (!p || !m) return null;
  if (ok) {
    await clearQuotaCooldown(env, p, m, { soft: true });
    return { healed: true, probeCount: 0, nextProbeAt: null };
  }
  const k = `${p}::${m}`;
  const entry = quotaCooldowns.get(k);
  if (!entry) return null;
  const now = Date.now();
  entry.lastProbedAt = now;
  entry.probeCount = (Number(entry.probeCount) || 0) + 1;
  entry.lastProbeStatus = Number(status) || 0;
  const q = classifyQuotaExhaustion({ status, headers, error });
  if (q && Number(q.resetAt) > Number(entry.until || 0)) {
    entry.until = q.resetAt;
    entry.reason = q.reason;
    entry.scope = q.scope;
    entry.granularity = q.granularity || entry.granularity;
  } else if (Number(status) === 402 || entry.status === 402) {
    entry.until = Math.max(Number(entry.until || 0), now + CANARY_BACKOFF_MS[CANARY_BACKOFF_MS.length - 1]);
  }
  persistQuotaCooldowns(env);
  return {
    healed: false,
    probeCount: entry.probeCount,
    nextProbeAt: getNextCanaryProbeAt(entry)
  };
}

// Live entry for a parked model, or null. Expired entries are dropped here.
export function getQuotaCooldown(provider, model) {
  if (quotaConfig.quotaCooldownEnabled === false) return null;
  const e = quotaCooldowns.get(`${provider}::${model}`);
  if (!e) return null;
  if (Number(e.until) <= Date.now()) {
    quotaCooldowns.delete(`${provider}::${model}`);
    return null;
  }
  return e;
}

export function isQuotaCooling(provider, model) {
  return Boolean(getQuotaCooldown(provider, model));
}

export function getQuotaCooldowns() {
  trimQuotaCooldowns();
  const now = Date.now();
  return [...quotaCooldowns.entries()].map(([key, e]) => {
    const idx = key.indexOf('::');
    return {
      provider: idx > 0 ? key.slice(0, idx) : key,
      model: idx > 0 ? key.slice(idx + 2) : '',
      scope: e.scope,
      granularity: e.granularity || (e.status === 402 || e.scope === 'monthly' ? 'account' : 'model'),
      reason: e.reason,
      status: e.status,
      hits: e.hits,
      until: e.until,
      remainingMs: Math.max(0, Number(e.until) - now),
      remainingMin: Math.max(0, Math.ceil((Number(e.until) - now) / 60000)),
      at: e.at,
      firstAt: e.firstAt || e.at,
      lastProbedAt: e.lastProbedAt || 0,
      probeCount: e.probeCount || 0,
      lastProbeStatus: e.lastProbeStatus ?? null,
      nextProbeAt: getNextCanaryProbeAt(e)
    };
  }).sort((a, b) => b.until - a.until);
}

export async function persistQuotaCooldownsForce(env) {
  if (!env?.GATEWAY_KV) return;
  try {
    trimQuotaCooldowns();
    const obj = {};
    for (const [k, v] of quotaCooldowns) obj[k] = v;
    await env.GATEWAY_KV.put(QUOTA_CD_KV_KEY, JSON.stringify(obj));
  } catch {}
}

export async function clearQuotaCooldown(env, provider, model, { soft = false } = {}) {
  const p = String(provider || '').trim();
  const m = String(model || '').trim();
  const had = quotaCooldowns.delete(`${p}::${m}`);
  clearModelSlotRest(p, m);
  if (had) {
    noteQuotaTransition(p, m, 'UNKNOWN', 'quota_cooldown_cleared', null);
    if (soft) persistQuotaCooldowns(env);
    else await persistQuotaCooldownsForce(env);
  }
  return had;
}

export async function clearAllQuotaCooldowns(env) {
  const n = quotaCooldowns.size;
  const clearedKeys = [...quotaCooldowns.keys()];
  quotaCooldowns.clear();
  modelSlotCooldowns.clear();
  for (const k of clearedKeys) {
    const idx = k.indexOf('::');
    if (idx > 0) noteQuotaTransition(k.slice(0, idx), k.slice(idx + 2), 'UNKNOWN', 'quota_cooldown_cleared', null);
  }
  if (n && env?.GATEWAY_KV) {
    try { await env.GATEWAY_KV.put(QUOTA_CD_KV_KEY, '{}'); } catch {}
  }
  return n;
}

// ── Normalized quota visibility ─────────────────────────────────────────────
const quotaSignals = new Map();
const quotaAccountSignals = new Map();
const quotaLastKnownStatus = new Map();
const quotaReportedStatus = new Map();
const quotaVisibilityEvents = [];
const QUOTA_VISIBILITY_EVENT_CAP = 200;
let lastOfficialQuotaRefreshAt = 0;
let officialQuotaRefreshInFlight = null;

function quotaPct(remaining, limit) {
  if (!Number.isFinite(Number(remaining)) || !Number.isFinite(Number(limit)) || Number(limit) <= 0) return null;
  return Math.round((Number(remaining) / Number(limit)) * 1000) / 10;
}

function isoOrNull(ms) {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : null;
}

function noteQuotaTransition(provider, model, newStatus, reason, resetAt) {
  const k = `${provider}::${model}`;
  const oldStatus = quotaReportedStatus.get(k) || null;
  quotaReportedStatus.set(k, newStatus);
  if (newStatus !== 'ERROR') quotaLastKnownStatus.set(k, newStatus);
  if (!oldStatus || oldStatus === newStatus) return null;
  const ev = {
    at: new Date().toISOString(),
    provider,
    model_id: model,
    old_status: oldStatus,
    new_status: newStatus,
    reason: String(reason || '').slice(0, 160),
    reset_at: isoOrNull(resetAt)
  };
  quotaVisibilityEvents.push(ev);
  if (quotaVisibilityEvents.length > QUOTA_VISIBILITY_EVENT_CAP) {
    quotaVisibilityEvents.splice(0, quotaVisibilityEvents.length - QUOTA_VISIBILITY_EVENT_CAP);
  }
  return ev;
}

export function getQuotaVisibilityEvents(limit = 50) {
  const n = Math.max(1, Math.min(Number(limit) || 50, QUOTA_VISIBILITY_EVENT_CAP));
  return quotaVisibilityEvents.slice(-n);
}

function upsertQuotaSignal(store, key, partial) {
  const now = Date.now();
  const prev = store.get(key) || {};
  const next = {
    ...prev,
    ...partial,
    last_checked: now
  };
  if (next.remaining === undefined) next.remaining = prev.remaining ?? null;
  if (next.limit === undefined) next.limit = prev.limit ?? null;
  if (next.used === undefined) next.used = prev.used ?? null;
  if (next.reset_at === undefined) next.reset_at = prev.reset_at ?? null;
  if (next.source === undefined) next.source = prev.source ?? null;
  if (partial.error === undefined) next.error = prev.error ?? null;
  next.percent_remaining = quotaPct(next.remaining, next.limit);
  store.set(key, next);
  return next;
}

function normalizeQuotaHeaders(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const num = (...names) => {
    for (const n of names) {
      const v = headers.get(n);
      if (v !== null && v !== undefined && v !== '') {
        const x = Number(v);
        if (Number.isFinite(x)) return x;
      }
    }
    return null;
  };
  const remReq = num('x-ratelimit-remaining-requests', 'x-ratelimit-remaining', 'x-quota-remaining-requests');
  const remTok = num('x-ratelimit-remaining-tokens', 'x-quota-remaining-tokens');
  const limReq = num('x-ratelimit-limit-requests', 'x-ratelimit-limit', 'x-quota-limit-requests', 'x-quota-limit');
  const limTok = num('x-ratelimit-limit-tokens', 'x-quota-limit-tokens');
  let resetAt = null;
  for (const k of ['x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens', 'x-ratelimit-reset', 'x-quota-reset', 'retry-after', 'x-reset-after']) {
    const parsed = parseResetAt(headers.get(k));
    if (parsed && (!resetAt || parsed > resetAt)) resetAt = parsed;
  }
  if (remReq === null && remTok === null && limReq === null && limTok === null && resetAt === null) return null;
  const useTok = remTok !== null && limTok !== null;
  return {
    remaining: useTok ? remTok : remReq,
    limit: useTok ? limTok : limReq,
    remainingRequests: remReq,
    remainingTokens: remTok,
    limitRequests: limReq,
    limitTokens: limTok,
    reset_at: resetAt
  };
}

export function recordQuotaHeaders({ provider, model = '', headers } = {}) {
  const p = String(provider || '').trim();
  if (!p) return null;
  const norm = normalizeQuotaHeaders(headers);
  if (!norm) return null;
  const m = String(model || '').trim();
  return upsertQuotaSignal(quotaSignals, `${p}::${m}`, {
    provider: p,
    model_id: m,
    remaining: norm.remaining,
    limit: norm.limit,
    reset_at: norm.reset_at,
    source: 'headers',
    error: null
  });
}

export function recordOfficialQuota(provider, model, data = {}, source = 'official') {
  const p = String(provider || '').trim();
  if (!p) return null;
  const m = String(model || '').trim();
  const partial = {
    provider: p,
    model_id: m,
    remaining: data.remaining !== undefined ? data.remaining : undefined,
    limit: data.limit !== undefined ? data.limit : undefined,
    used: data.used !== undefined ? data.used : undefined,
    reset_at: data.reset_at !== undefined ? data.reset_at : undefined,
    source,
    error: data.error ? String(data.error).slice(0, 160) : null
  };
  if (m) return upsertQuotaSignal(quotaSignals, `${p}::${m}`, partial);
  return upsertQuotaSignal(quotaAccountSignals, p, partial);
}

export async function fetchOfficialProviderQuota(provider, key, { fetchImpl = null, timeoutMs = null } = {}) {
  const p = String(provider || '').trim().toLowerCase();
  const timeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : (Number(quotaConfig.quotaFetchTimeoutMs) || 5000);
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (p !== 'openrouter') return { provider: p, supported: false, ok: false };
  if (!key || !doFetch) {
    recordOfficialQuota(p, '', { error: 'no_key_or_fetch' });
    return { provider: p, supported: true, ok: false, error: 'no_key_or_fetch' };
  }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch {} }, timeout) : null;
  try {
    const res = await doFetch('https://openrouter.ai/api/v1/auth/key', {
      headers: { Authorization: `Bearer ${key}` },
      signal: ctrl ? ctrl.signal : undefined
    });
    if (timer) clearTimeout(timer);
    if (!res.ok) {
      recordOfficialQuota(p, '', { error: `HTTP ${res.status}` });
      return { provider: p, supported: true, ok: false, error: `HTTP ${res.status}` };
    }
    const json = await res.json().catch(() => null);
    const d = json?.data || {};
    const usage = Number.isFinite(Number(d.usage)) ? Number(d.usage) : null;
    const limit = Number.isFinite(Number(d.limit)) && Number(d.limit) > 0 ? Number(d.limit) : null;
    const resetSignal = d.rate_limit?.reset;
    recordOfficialQuota(p, '', {
      remaining: limit !== null && usage !== null ? Math.max(0, limit - usage) : null,
      limit,
      used: usage,
      reset_at: parseResetAt(resetSignal) || (limit !== null && usage !== null && usage >= limit ? nextUtcMidnight() : null)
    });
    return { provider: p, supported: true, ok: true, usage, limit };
  } catch (e) {
    if (timer) clearTimeout(timer);
    const msg = e?.name === 'AbortError' ? 'timeout' : String(e?.message || e).slice(0, 120);
    recordOfficialQuota(p, '', { error: msg });
    return { provider: p, supported: true, ok: false, error: msg };
  }
}

export async function refreshProviderQuotas(entries = [], opts = {}) {
  const byProvider = new Map();
  for (const e of entries || []) {
    const p = String(e?.provider || '').trim().toLowerCase();
    if (p && !byProvider.has(p)) byProvider.set(p, e.key || null);
  }
  const results = await Promise.allSettled(
    [...byProvider.entries()].map(([p, key]) => fetchOfficialProviderQuota(p, key, opts))
  );
  lastOfficialQuotaRefreshAt = Date.now();
  return results.map((r, i) => {
    const provider = [...byProvider.keys()][i];
    return r.status === 'fulfilled'
      ? r.value
      : { provider, supported: false, ok: false, error: String(r.reason?.message || r.reason || 'fetch_failed') };
  });
}

export function maybeRefreshProviderQuotas(entries = [], opts = {}) {
  if (officialQuotaRefreshInFlight) return null;
  const interval = Number(quotaConfig.quotaRefreshIntervalMs) || 60_000;
  if (Date.now() - lastOfficialQuotaRefreshAt < interval) return null;
  const p = refreshProviderQuotas(entries, opts)
    .catch(() => [])
    .finally(() => { if (officialQuotaRefreshInFlight === p) officialQuotaRefreshInFlight = null; });
  officialQuotaRefreshInFlight = p;
  return p;
}

export function getQuotaSignalSnapshot() {
  return {
    last_official_refresh_at: isoOrNull(lastOfficialQuotaRefreshAt),
    signals: [...quotaSignals.values()].map(s => ({
      provider: s.provider,
      model_id: s.model_id,
      remaining: s.remaining ?? null,
      limit: s.limit ?? null,
      used: s.used ?? null,
      percent_remaining: s.percent_remaining ?? null,
      reset_at: isoOrNull(s.reset_at),
      last_checked: isoOrNull(s.last_checked),
      source: s.source || null,
      error: s.error || null
    })),
    account_signals: [...quotaAccountSignals.values()].map(s => ({
      provider: s.provider,
      remaining: s.remaining ?? null,
      limit: s.limit ?? null,
      used: s.used ?? null,
      percent_remaining: s.percent_remaining ?? null,
      reset_at: isoOrNull(s.reset_at),
      last_checked: isoOrNull(s.last_checked),
      source: s.source || null,
      error: s.error || null
    }))
  };
}

function localUsageQuota(provider) {
  const now = Date.now();
  let percentRemaining = null;
  let exhausted = null;
  const b = quotaState.budgets?.providers?.[provider];
  if (b) {
    for (const w of ['daily', 'weekly', 'monthly']) {
      const win = b[w];
      if (!win || !(Number(win.limit) > 0)) continue;
      const remaining = Math.max(0, Number(win.limit) - Number(win.used || 0));
      const pct = quotaPct(remaining, win.limit);
      if (pct !== null) percentRemaining = percentRemaining === null ? pct : Math.min(percentRemaining, pct);
      if (remaining <= 0 && Number(win.resetAt) > now) {
        if (!exhausted || Number(win.resetAt) < exhausted.resetAt) {
          exhausted = { resetAt: Number(win.resetAt), reason: `local_${w}_budget_exhausted` };
        }
      }
    }
  }
  if (!exhausted && String(provider).startsWith('workers_ai') && isWorkersAISoftCapped() && quotaConfig.enabled) {
    exhausted = { resetAt: nextUtcMidnight(now), reason: 'workers_ai_neuron_soft_cap' };
    percentRemaining = 0;
  }
  return { exhausted, percentRemaining };
}

export function getModelQuotaView(provider, model) {
  const p = String(provider || '').trim();
  const m = String(model || '').trim();
  const now = Date.now();
  const view = {
    provider: p,
    model_id: m,
    status: 'UNKNOWN',
    remaining: null,
    limit: null,
    used: null,
    percent_remaining: null,
    reset_at: null,
    last_checked: null,
    source: null,
    error: null,
    visible: true,
    reason_hidden: null
  };
  if (!p || !m || quotaConfig.quotaVisibilityEnabled === false) return view;

  const signal = quotaSignals.get(`${p}::${m}`) || quotaSignals.get(`${p}::`) || quotaAccountSignals.get(p) || null;
  if (signal) {
    view.remaining = signal.remaining ?? null;
    view.limit = signal.limit ?? null;
    view.used = signal.used ?? null;
    view.percent_remaining = signal.percent_remaining ?? quotaPct(signal.remaining, signal.limit);
    view.source = signal.source || null;
    view.error = signal.error || null;
    view.last_checked = isoOrNull(signal.last_checked);
    if (view.error) view.status = 'ERROR';
  }

  const local = localUsageQuota(p);
  const cd = getQuotaCooldown(p, m);
  const resetPassed = signal && Number(signal.reset_at) > 0 && Number(signal.reset_at) <= now
    && view.percent_remaining !== null && view.percent_remaining <= 0;

  if (cd) {
    view.status = 'EXHAUSTED';
    view.remaining = 0;
    view.percent_remaining = 0;
    view.reset_at = isoOrNull(cd.until);
    view.source = 'error_signal';
    view.reason_hidden = 'quota_exhausted';
    view.last_checked = isoOrNull(cd.at) || view.last_checked;
  } else if (local.exhausted && quotaConfig.enabled) {
    view.status = 'EXHAUSTED';
    view.remaining = 0;
    view.percent_remaining = 0;
    view.reset_at = isoOrNull(local.exhausted.resetAt);
    view.source = 'local_usage';
    view.reason_hidden = local.exhausted.reason;
  } else if (view.status !== 'ERROR') {
    if (resetPassed) {
      view.status = 'UNKNOWN';
      view.percent_remaining = null;
      view.reset_at = null;
    } else if (view.percent_remaining !== null) {
      view.status = view.percent_remaining <= 0 ? 'EXHAUSTED' : view.percent_remaining < 10 ? 'LOW' : 'AVAILABLE';
      if (view.status === 'EXHAUSTED') view.reason_hidden = 'quota_exhausted';
      view.reset_at = isoOrNull(signal?.reset_at);
    } else if (local.percentRemaining !== null) {
      view.percent_remaining = local.percentRemaining;
      view.source = view.source || 'local_usage';
      view.status = local.percentRemaining <= 0 ? 'EXHAUSTED' : local.percentRemaining < 10 ? 'LOW' : 'AVAILABLE';
      if (view.status === 'EXHAUSTED') view.reason_hidden = 'local_usage_limit_reached';
    }
  }

  const effective = view.status === 'ERROR'
    ? (quotaLastKnownStatus.get(`${p}::${m}`) || 'UNKNOWN')
    : view.status;
  view.effective_status = effective;
  view.visible = effective !== 'EXHAUSTED';
  if (view.visible) view.reason_hidden = null;
  noteQuotaTransition(p, m, view.status, view.reason_hidden || (view.status === 'ERROR' ? `fetch_error:${view.error || ''}` : view.status), view.reset_at ? Date.parse(view.reset_at) : null);
  return view;
}

export function isModelQuotaVisible(provider, model) {
  return getModelQuotaView(provider, model).visible;
}

const QUOTA_STATUS_RANK = { AVAILABLE: 0, LOW: 1, UNKNOWN: 2, ERROR: 2, EXHAUSTED: 3 };

export function applyQuotaVisibility(entries = [], { includeHidden = false } = {}) {
  const rank = (e) => QUOTA_STATUS_RANK[e.view?.status] ?? 2;
  const sorted = entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (rank(a.e) - rank(b.e)) || (a.i - b.i))
    .map(x => x.e);
  const hidden = sorted.filter(e => e.view && e.view.visible === false);
  if (includeHidden) return { shown: sorted, hidden, fallbackUsed: false };
  const shown = sorted.filter(e => !e.view || e.view.visible !== false);
  if (shown.length === 0 && hidden.length > 0) {
    const byReset = [...hidden].sort((a, b) => {
      const ta = a.view?.reset_at ? Date.parse(a.view.reset_at) : Infinity;
      const tb = b.view?.reset_at ? Date.parse(b.view.reset_at) : Infinity;
      return ta - tb;
    });
    const fallback = byReset[0];
    if (fallback.item) {
      fallback.item.fallback_only = true;
      fallback.item.reason_hidden = 'quota_exhausted_fallback_only_visible_model';
    }
    return { shown: [fallback], hidden: hidden.filter(e => e !== fallback), fallbackUsed: true };
  }
  return { shown, hidden, fallbackUsed: false };
}

// Park one key slot until `until` so pickAvailableKeys() stops offering an
// account whose own bucket is spent. Wiped naturally when the day rolls over.
export function restKeyUntil(env, provider, slotIndex, until, reason = '') {
  if (!provider || slotIndex === null || slotIndex === undefined) return 0;
  const rec = getSlotRecord(provider, slotIndex);
  const target = Math.min(Number(until) || 0, Date.now() + quotaMaxEstimateMs());
  if (!target || target <= (rec.restUntil || 0)) return rec.restUntil || 0;
  rec.restUntil = target;
  if (reason) rec.restReason = String(reason).slice(0, 120);
  if (env?.GATEWAY_KV) kvWriteMaybe(env, 'quota:v1', JSON.stringify(quotaState));
  return rec.restUntil;
}

export function getRestingProviderSlots() {
  ensureCurrentDay();
  const now = Date.now();
  const list = [];
  for (const [id, rec] of Object.entries(quotaState.providers || {})) {
    if (!rec || !rec.restUntil) continue;
    if (rec.restUntil <= now) {
      rec.restUntil = 0;
      rec.restProbedAt = 0;
      rec.restProbeCount = 0;
      continue;
    }
    const hashIdx = id.lastIndexOf('#');
    const provider = hashIdx > 0 ? id.slice(0, hashIdx) : id;
    const slotIndex = hashIdx > 0 ? Number(id.slice(hashIdx + 1)) : 0;
    list.push({
      id,
      provider,
      slotIndex,
      restUntil: rec.restUntil,
      remainingMs: Math.max(0, rec.restUntil - now),
      remainingMin: Math.max(0, Math.ceil((rec.restUntil - now) / 60000)),
      reqToday: rec.reqToday || 0,
      restReason: rec.restReason || null,
      lastProbedAt: rec.restProbedAt || 0,
      probeCount: rec.restProbeCount || 0
    });
  }
  return list.sort((a, b) => a.restUntil - b.restUntil);
}

export function noteRestSlotProbed(env, provider, slotIndex, { status = 0 } = {}) {
  const rec = getSlotRecord(provider, slotIndex);
  rec.restProbedAt = Date.now();
  rec.restProbeCount = (Number(rec.restProbeCount) || 0) + 1;
  rec.lastRestProbeStatus = Number(status) || 0;
  if (env?.GATEWAY_KV) kvWriteMaybe(env, 'quota:v1', JSON.stringify(quotaState));
}

export async function clearKeySlotRest(env, provider, slotIndex, { soft = false } = {}) {
  if (!provider || slotIndex === null || slotIndex === undefined) return false;
  const id = `${provider}#${slotIndex}`;
  const rec = quotaState.providers?.[id];
  if (!rec || !rec.restUntil) return false;
  rec.restUntil = 0;
  rec.restReason = null;
  rec.restProbedAt = 0;
  rec.restProbeCount = 0;
  if (env?.GATEWAY_KV) {
    if (soft) kvWriteMaybe(env, 'quota:v1', JSON.stringify(quotaState));
    else { try { await env.GATEWAY_KV.put('quota:v1', JSON.stringify(quotaState)); } catch {} }
  }
  return true;
}

export async function clearProviderKeyRests(env, provider, { soft = false } = {}) {
  const prefix = provider ? `${provider}#` : '';
  let cleared = 0;
  for (const [id, rec] of Object.entries(quotaState.providers || {})) {
    if (id.startsWith(prefix) && rec && rec.restUntil) {
      rec.restUntil = 0;
      rec.restReason = null;
      rec.restProbedAt = 0;
      rec.restProbeCount = 0;
      cleared += 1;
    }
  }
  if (cleared && env?.GATEWAY_KV) {
    if (soft) kvWriteMaybe(env, 'quota:v1', JSON.stringify(quotaState));
    else { try { await env.GATEWAY_KV.put('quota:v1', JSON.stringify(quotaState)); } catch {} }
  }
  return cleared;
}

export function getParkingDiagnostics() {
  const cooldowns = getQuotaCooldowns();
  const restingSlots = getRestingProviderSlots();
  const now = Date.now();
  const modelSlots = [];
  for (const [k, v] of modelSlotCooldowns) {
    if (!v || v.until <= now) {
      modelSlotCooldowns.delete(k);
      continue;
    }
    modelSlots.push({ key: k, ...v, remainingMin: Math.max(0, Math.ceil((v.until - now) / 60000)) });
  }
  return {
    parkedModels: cooldowns.length,
    accountParked: cooldowns.filter(c => c.granularity === 'account').length,
    modelParked: cooldowns.filter(c => c.granularity !== 'account').length,
    restingSlotsCount: restingSlots.length,
    restingSlots,
    modelSlotExhaustionsCount: modelSlots.length,
    modelSlotExhaustions: modelSlots.slice(0, 50)
  };
}

export function recordQuotaUsage(env, ctx, { provider, slotIndex, headers, usage, model }) {
  ensureCurrentDay();

  // PHASE 1: Record hourly usage for prediction
  recordHourlyUsage(provider, slotIndex);

  // PHASE 2: Record analytics (will be updated with ok/latency by caller via recordAnalytics)
  // Note: recordAnalytics is called separately by router with full context

  const rec = getSlotRecord(provider, slotIndex);
  rec.reqToday += 1;
  rec.reqMin += 1;
  const tok = (usage?.total_tokens) || ((usage?.prompt_tokens || 0) + (usage?.completion_tokens || 0)) || 0;
  rec.tokensToday += tok;

  if (provider === 'workers_ai' || provider === 'workers_ai_image' || provider === 'workers_ai_embed' || provider === 'workers_ai_tts' || provider === 'workers_ai_audio') {
    const estNeurons = provider === 'workers_ai_image' ? 25 : (provider === 'workers_ai_embed' ? 2 : Math.max(5, Math.ceil((tok || 300) / 80)));
    quotaState.workersAiNeuronsToday += estNeurons;
  }

  if (headers && typeof headers.get === 'function') {
    try { recordQuotaHeaders({ provider, model: model || '', headers }); } catch {}
    const limReqH = headers.get('x-ratelimit-limit-requests') || headers.get('x-ratelimit-limit');
    const limTokH = headers.get('x-ratelimit-limit-tokens');
    if (limReqH !== null && Number.isFinite(Number(limReqH))) rec.limitReq = Number(limReqH);
    if (limTokH !== null && Number.isFinite(Number(limTokH))) rec.limitTok = Number(limTokH);
    const remReq = headers.get('x-ratelimit-remaining-requests');
    const remTok = headers.get('x-ratelimit-remaining-tokens');
    const resetReq = headers.get('x-ratelimit-reset-requests');
    if (remReq !== null && Number.isFinite(Number(remReq))) {
      rec.remainingReq = Number(remReq);
      if (rec.remainingReq <= 2) {
        const waitMs = resetReq && /(\d+)/.test(resetReq) ? Math.min(Number(resetReq.match(/(\d+)/)[1]) * 1000, 90_000) : 30_000;
        rec.restUntil = Date.now() + waitMs;
      }
    }
    if (remTok !== null && Number.isFinite(Number(remTok))) {
      rec.remainingTok = Number(remTok);
      if (rec.remainingTok <= 1500) {
        rec.restUntil = Math.max(rec.restUntil, Date.now() + 30_000);
      }
    }
  }

  if (env?.GATEWAY_KV && Date.now() - lastQuotaFlushAt > KV_FLUSH_MS) {
    lastQuotaFlushAt = Date.now();
    // PHASE 9: coalesced write — duplicate state no longer costs a KV write.
    kvWriteMaybe(env, 'quota:v1', quotaState);
    if (ctx?.waitUntil) ctx.waitUntil(Promise.resolve());
  }
}

// ── Query-aware extractive compaction ───────────────────────────────────────
// Based on CPC (arXiv:2409.01227) and EffComp (arXiv:2611.02766): score each
// line of an oversized turn by its overlap with the current request, keep the
// head and tail verbatim, and fill the middle budget with the highest-scoring
// lines in original order. Extractive (never rewrites text), so unlike
// generative compressors (SCOPE, arXiv:2508.15813) it cannot hallucinate
// content into the prompt. Falls back to plain head+tail when there is no
// usable query or the text is one giant line.
const COMPACT_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
  'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'were',
  'what', 'when', 'where', 'which', 'who', 'will', 'with', 'you', 'your',
  'please', 'thanks', 'thank', 'just', 'like', 'make', 'need', 'want'
]);

const BARE_CONTINUATION_RE = /^(?:continue|go\s+ahead|proceed|keep\s+going|do\s+it|next|ok|okay|yes|yep|sure|retry|try\s+again|pls\s+continue)[.!?\s]*$/i;

function readQuotaMsgText(m) {
  if (!m) return '';
  if (typeof m.content === 'string') return m.content;
  if (Array.isArray(m.content)) {
    return m.content.map(p => (typeof p === 'string' ? p : p?.text || '')).join(' ');
  }
  return '';
}

function findLatestSubstantiveUserIndex(messages, maxIndex = null) {
  if (!Array.isArray(messages) || !messages.length) return -1;
  const end = maxIndex === null ? messages.length - 1 : Math.min(messages.length - 1, maxIndex);
  for (let i = end; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== 'user') continue;
    const text = readQuotaMsgText(m).trim();
    if (text.length >= 12 && !BARE_CONTINUATION_RE.test(text)) {
      return i;
    }
  }
  return -1;
}

export function queryTermsFromMessages(messages) {
  if (!Array.isArray(messages)) return [];
  const userTexts = [];
  for (let i = messages.length - 1; i >= 0 && userTexts.length < 3; i--) {
    const m = messages[i];
    if (m?.role !== 'user') continue;
    const text = readQuotaMsgText(m).trim();
    if (!text) continue;
    if (BARE_CONTINUATION_RE.test(text) && i > 0) continue;
    userTexts.push(text);
  }
  const terms = new Set();
  for (const text of userTexts) {
    for (const tok of text.toLowerCase().match(/[a-z0-9][a-z0-9_.\-]{1,}/g) || []) {
      if (tok.length > 2 && !COMPACT_STOP_WORDS.has(tok)) terms.add(tok);
      if (terms.size >= 48) break;
    }
    if (terms.size >= 48) break;
  }
  return [...terms];
}

export function relevantExcerpt(text, queryTerms, { budgetChars = 900 } = {}) {
  const str = String(text || '');
  const budget = Math.max(200, Math.floor(Number(budgetChars) || 900));
  if (str.length <= budget) return str;
  const markerFor = (dropped) => `\n...[gateway compacted ${dropped} chars; kept lines most relevant to the current request]...\n`;
  const headTail = () => {
    const head = Math.ceil(budget * 0.65);
    const tail = budget - head;
    return `${str.slice(0, head)}${markerFor(str.length - budget)}${tail > 0 ? str.slice(-tail) : ''}`;
  };
  const terms = Array.isArray(queryTerms) ? queryTerms : [];
  if (!terms.length || str.length > 24000) return headTail();
  const lines = str.split('\n');
  if (lines.length < 4 || lines.length > 4000) return headTail();

  const topTerms = terms.slice(0, 16);
  const kept = new Array(lines.length).fill(false);
  let used = 0;
  const headBudget = Math.floor(budget * 0.3);
  for (let i = 0; i < lines.length; i++) {
    const len = lines[i].length + 1;
    if (i > 0 && used + len > headBudget) break;
    kept[i] = lines[i].length > 0;
    used += len;
    if (used >= headBudget) break;
  }
  const tailBudget = Math.floor(budget * 0.2);
  let tailUsed = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const len = lines[i].length + 1;
    if (tailUsed > 0 && tailUsed + len > tailBudget) break;
    kept[i] = lines[i].length > 0;
    tailUsed += len;
    if (tailUsed >= tailBudget) break;
  }

  const middle = [];
  for (let i = 0; i < lines.length; i++) {
    if (kept[i] || !lines[i]) continue;
    const ll = lines[i].toLowerCase();
    let s = 0;
    for (let t = 0; t < topTerms.length; t++) {
      if (ll.includes(topTerms[t])) s += 1;
    }
    if (s > 0) middle.push({ i, s, len: lines[i].length + 1 });
  }
  if (middle.length > 1) middle.sort((a, b) => b.s - a.s || a.i - b.i);
  let remaining = budget - used - tailUsed;
  for (const cand of middle) {
    if (remaining <= 0) break;
    if (cand.len <= remaining) {
      kept[cand.i] = true;
      remaining -= cand.len;
    }
  }

  const out = [];
  let gapChars = 0;
  const flushGap = () => {
    if (gapChars > 0) { out.push(markerFor(gapChars).trim()); gapChars = 0; }
  };
  for (let i = 0; i < lines.length; i++) {
    if (kept[i]) {
      flushGap();
      out.push(lines[i]);
    } else {
      gapChars += lines[i].length + 1;
    }
  }
  flushGap();
  return out.join('\n');
}

// ── Track 2 & Track 5: Warm-Baton Headroom Scoring & Adaptive Runway ───────
const recentDispatchTimestamps = new Map(); // provider -> [ts, ...]
const DISPATCH_WINDOW_MS = 60_000;

export function noteProviderDispatched(provider) {
  const p = String(provider || '').trim();
  if (!p) return;
  const now = Date.now();
  const list = (recentDispatchTimestamps.get(p) || []).filter(ts => now - ts < DISPATCH_WINDOW_MS);
  list.push(now);
  recentDispatchTimestamps.set(p, list.slice(-40));
}

export function getProviderRecentDispatchCount(provider) {
  const p = String(provider || '').trim();
  if (!p) return 0;
  const now = Date.now();
  const list = (recentDispatchTimestamps.get(p) || []).filter(ts => now - ts < DISPATCH_WINDOW_MS);
  if (list.length) recentDispatchTimestamps.set(p, list);
  else recentDispatchTimestamps.delete(p);
  return list.length;
}

export function getProviderHeadroomScore(provider) {
  const p = String(provider || '').trim();
  if (!p) return 0.5;
  ensureCurrentDay();
  const now = Date.now();

  if (p.startsWith('workers_ai') && isWorkersAISoftCapped()) return 0.08;
  if (shouldDowngradeModel(p)) return 0.16;

  let score = 1.0;
  const prefix = `${p}#`;
  let slotCount = 0;
  let restingSlots = 0;
  let minSlotRatio = 1.0;

  for (const [k, rec] of Object.entries(quotaState.providers)) {
    if (!k.startsWith(prefix)) continue;
    slotCount += 1;
    if (rec.restUntil && now < rec.restUntil) {
      restingSlots += 1;
      continue;
    }
    const slotIdx = Number(k.slice(prefix.length));
    const rpmLimit = quotaConfig.keyRpmLimits?.[p]?.[slotIdx];
    if (rpmLimit > 0) {
      const usedMin = (now - (rec.minWindowStart || 0)) < 60_000 ? (rec.reqMin || 0) : 0;
      const ratio = Math.max(0, (rpmLimit - usedMin) / rpmLimit);
      if (ratio < minSlotRatio) minSlotRatio = ratio;
    }
    if (rec.remainingReq !== null && rec.remainingReq !== undefined) {
      if (rec.remainingReq <= 1) minSlotRatio = Math.min(minSlotRatio, 0.12);
      else if (rec.remainingReq <= 5) minSlotRatio = Math.min(minSlotRatio, 0.3);
    }
    if (rec.remainingTok !== null && rec.remainingTok !== undefined) {
      if (rec.remainingTok < 1500) minSlotRatio = Math.min(minSlotRatio, 0.15);
      else if (rec.remainingTok < 6000) minSlotRatio = Math.min(minSlotRatio, 0.35);
    }
  }

  if (slotCount > 0) {
    if (restingSlots >= slotCount) return 0.05;
    const availFrac = (slotCount - restingSlots) / slotCount;
    score = Math.min(score, Math.max(0.1, availFrac * minSlotRatio));
  }

  const sig = quotaAccountSignals.get(p) || quotaSignals.get(`${p}::`) || null;
  if (sig && sig.percent_remaining !== null && sig.percent_remaining !== undefined) {
    const pctFrac = Math.max(0, Math.min(1, Number(sig.percent_remaining) / 100));
    score = Math.min(score, Math.max(0.08, pctFrac));
  }

  const b = quotaState.budgets?.providers?.[p];
  if (b?.daily?.limit > 0) {
    const budgetRem = Math.max(0, (b.daily.limit - b.daily.used) / b.daily.limit);
    score = Math.min(score, Math.max(0.05, budgetRem));
  }

  const preds = getPredictedExhaustions(p);
  if (preds.some(pr => pr.willExhaustWithinWindow)) {
    score = Math.min(score, 0.22);
  }

  return Number(Math.max(0.05, Math.min(1.0, score)).toFixed(3));
}

export function getGroupRunwayStatus(providersList = null) {
  ensureCurrentDay();
  trimQuotaCooldowns();
  const pool = Array.isArray(providersList) && providersList.length
    ? providersList
    : ['groq', 'cerebras', 'nvidia', 'gemini', 'openrouter', 'workers_ai', 'mistral', 'cohere', 'github'];

  let sum = 0;
  const healthyProviders = [];
  const lowProviders = [];
  for (const p of pool) {
    const hs = getProviderHeadroomScore(p);
    sum += hs;
    if (hs >= 0.45) healthyProviders.push(p);
    else lowProviders.push({ provider: p, headroom: hs });
  }
  const avgHeadroom = pool.length ? Number((sum / pool.length).toFixed(3)) : 1.0;
  const parkedModelsCount = quotaCooldowns.size;

  let mode = 'healthy';
  if (avgHeadroom < 0.35 || healthyProviders.length <= 2 || parkedModelsCount >= 8) {
    mode = 'critical';
  } else if (avgHeadroom < 0.62 || lowProviders.length >= 3 || parkedModelsCount >= 4 || isWorkersAISoftCapped()) {
    mode = 'conserving';
  }

  return {
    mode,
    avgHeadroom,
    parkedModelsCount,
    healthyProviders,
    lowProviders
  };
}

export function applyQuotaSaver(payload, group, intent, groupDefaultMax = 4096, opts = {}) {
  let working = payload;
  let savedTokens = 0;
  let clampedMaxTokens = false;
  let compacted = false;

  const runway = opts?.adaptiveRunway !== false ? getGroupRunwayStatus() : { mode: 'healthy' };
  const runwayMode = runway.mode;
  let adaptiveToolCap = null;
  if (opts?.adaptiveRunway !== false && runwayMode !== 'healthy' && Array.isArray(working?.tools) && working.tools.length > 24) {
    adaptiveToolCap = runwayMode === 'critical' ? 24 : 40;
    working = { ...working, _adaptiveToolCap: adaptiveToolCap };
  }

  // 0. Output budget floor + normalize max_completion_tokens / max_output_tokens into max_tokens
  const rawMax = working.max_tokens ?? working.max_completion_tokens ?? working.max_output_tokens;
  const reqMax = rawMax !== undefined ? Number(rawMax) : 0;
  const hasValidReqMax = Number.isFinite(reqMax) && reqMax > 0;
  const needsToolFloor = Boolean(intent?.hasTools) || ((group === 'agent' || group === 'coding') && (intent?.estimatedTokens || 0) > 1000);
  if (!hasValidReqMax) {
    const defaultMax = needsToolFloor ? Math.max(groupDefaultMax || 8192, 4096) : (groupDefaultMax || 4096);
    working = { ...working, max_tokens: defaultMax };
  } else if (needsToolFloor && reqMax < 4096) {
    working = { ...working, max_tokens: 4096 };
    if (working.max_completion_tokens !== undefined && Number(working.max_completion_tokens) < 4096) {
      delete working.max_completion_tokens;
    }
  } else if (working.max_tokens === undefined) {
    working = { ...working, max_tokens: Math.trunc(reqMax) };
  }

  if (!quotaConfig.enabled) {
    return { payload: working, savedTokens: 0, clampedMaxTokens: false, compacted: false, runwayMode, adaptiveToolCap };
  }

  // 1. Smart max_tokens clamp (tightens automatically when runway is conserving/critical)
  if (quotaConfig.clampMaxTokens && working.max_tokens) {
    const curMax = Number(working.max_tokens);
    let cap = curMax;
    if (group === 'text' && !intent?.hasTools && curMax > 2048) cap = 2048;
    else if (group === 'assistant' && !intent?.hasTools && curMax > 4096) cap = 4096;
    else if (group === 'coding' && intent?.isLightweight && !intent?.hasTools && curMax > 2048) cap = 2048;
    else if (curMax > 8192 && !intent?.hasTools) cap = 8192;

    if (runwayMode === 'critical' && !intent?.hasTools && cap > 3072) cap = 3072;
    else if (runwayMode === 'conserving' && !intent?.hasTools && cap > 4096) cap = 4096;

    if (cap < curMax) {
      working = { ...working, max_tokens: cap };
      if (working.max_completion_tokens !== undefined) {
        working.max_completion_tokens = cap;
      }
      clampedMaxTokens = true;
    }
  }

  // 2. Single-pass compaction of stale middle turns (merges normal + deep thresholds
  // so long sessions never run relevantExcerpt twice on the same message).
  // Subtract MCP tool schema tokens so large toolsets never force premature compaction
  // on normal 12k-25k chat histories, and never shred tool results in the active task.
  const toolsTokensEst = Array.isArray(working.tools) && working.tools.length
    ? Math.ceil(estimateToolsChars(working.tools, 128) / 3.8)
    : 0;
  const estTok = Math.max(0, (intent?.estimatedTokens || 0) - toolsTokensEst);
  const effectiveCompactTrigger = runwayMode === 'critical'
    ? Math.min(quotaConfig.compactTriggerTokens, 9000)
    : runwayMode === 'conserving'
      ? Math.min(quotaConfig.compactTriggerTokens, 14000)
      : quotaConfig.compactTriggerTokens;
  const DEEP_COMPACT_TOKENS = runwayMode === 'critical' ? 22000 : (runwayMode === 'conserving' ? 28000 : 34000);
  const isDeepCompact = estTok > DEEP_COMPACT_TOKENS;
  let cachedQueryTerms = null;
  const getQueryTerms = () => cachedQueryTerms || (cachedQueryTerms = queryTermsFromMessages(working.messages));

  if (quotaConfig.compactHistory && (estTok > effectiveCompactTrigger || isDeepCompact) && Array.isArray(working.messages)) {
    const msgs = working.messages;
    const keepTail = isDeepCompact ? 8 : 6;
    const cutoff = Math.max(1, msgs.length - keepTail);
    const goalIdx = findLatestSubstantiveUserIndex(msgs);
    const toolBudget = isDeepCompact
      ? (runwayMode === 'critical' ? 500 : 800)
      : (runwayMode === 'critical' ? 500 : (runwayMode === 'conserving' ? 700 : 900));
    const toolMinLen = isDeepCompact ? 1600 : 1800;
    const deepMsgBudget = runwayMode === 'critical' ? 1800 : 2400;
    let charsSaved = 0;
    const nextMsgs = msgs.map((m, idx) => {
      if (idx === 0 && m.role === 'system') return m;
      // Never compact recent tail OR anything inside the current active task (`idx >= goalIdx`),
      // so file reads / grep outputs fetched a few steps ago stay intact for edit() patches.
      if (idx >= cutoff || (goalIdx >= 0 && idx >= goalIdx)) return m;
      if (m.role === 'tool' && typeof m.content === 'string' && m.content.length > toolMinLen) {
        const compactedStr = relevantExcerpt(m.content, getQueryTerms(), { budgetChars: toolBudget });
        charsSaved += m.content.length - compactedStr.length;
        return { ...m, content: compactedStr };
      }
      if (isDeepCompact && m.role === 'assistant' && !Array.isArray(m.tool_calls)) {
        const text = readQuotaMsgText(m);
        if (text.length > 5000) {
          const c = relevantExcerpt(text, getQueryTerms(), { budgetChars: deepMsgBudget });
          charsSaved += text.length - c.length;
          return { ...m, content: c };
        }
      }
      return m;
    });
    if (charsSaved > 0) {
      compacted = true;
      const tokensSaved = Math.ceil(charsSaved / 3.8);
      savedTokens += tokensSaved;
      quotaState.savedTokensEst += tokensSaved;
      quotaState.compactedRequests += 1;
      working = { ...working, messages: nextMsgs };
    }
  }

  // 2c. Few-but-huge transcripts: a short message list where one or two turns
  // carry tens of thousands of tokens (pasted files, long tool dumps). The
  // tail-preserving pass above keeps every message verbatim in that shape, so
  // trim oversized non-system turns directly when the whole request is far
  // beyond any provider's sane TTFB budget.
  const HUGE_FEW_MSGS_TOKENS = 60000;
  if (
    quotaConfig.compactHistory
    && estTok > HUGE_FEW_MSGS_TOKENS
    && Array.isArray(working.messages)
    && working.messages.length <= 10
  ) {
    const hugeGoalIdx = findLatestSubstantiveUserIndex(working.messages);
    let hugeSaved = 0;
    const hugeNext = working.messages.map((m, idx) => {
      if (idx === 0 && m.role === 'system') return m;
      if (idx === hugeGoalIdx) return m;
      if (Array.isArray(m.tool_calls)) return m;
      const text = readQuotaMsgText(m);
      if (text.length > 6000) {
        const c = relevantExcerpt(text, getQueryTerms(), { budgetChars: 3600 });
        hugeSaved += text.length - c.length;
        return { ...m, content: c };
      }
      return m;
    });
    if (hugeSaved > 0) {
      compacted = true;
      const hugeTokens = Math.ceil(hugeSaved / 3.8);
      savedTokens += hugeTokens;
      quotaState.savedTokensEst += hugeTokens;
      quotaState.compactedRequests += 1;
      working = { ...working, messages: hugeNext };
    }
  }

  // 2d. Emergency sliding-window trim for 95k+ token message sessions so huge chats still fit free-tier windows
  const EMERGENCY_SLIDING_TOKENS = 95000;
  if (quotaConfig.compactHistory && estTok > EMERGENCY_SLIDING_TOKENS && Array.isArray(working.messages) && working.messages.length > 14) {
    const msgs = working.messages;
    const head = msgs.slice(0, 2);
    let tailStart = Math.max(2, msgs.length - 10);
    // Avoid slicing in the middle of an assistant tool_calls -> tool result sequence
    while (tailStart > 2 && msgs[tailStart]?.role === 'tool') tailStart--;
    const dropped = tailStart - 2;
    if (dropped > 0) {
      const emergGoalIdx = findLatestSubstantiveUserIndex(msgs);
      const pinnedGoal = (emergGoalIdx >= 2 && emergGoalIdx < tailStart)
        ? `\n[Active user request preserved verbatim: ${readQuotaMsgText(msgs[emergGoalIdx]).trim().slice(0, 2400)}]`
        : '';
      let droppedChars = 0;
      for (let i = 2; i < tailStart; i++) droppedChars += estimateMessageChars(msgs[i]);
      const marker = {
        role: 'system',
        content: `[Gateway emergency context trim: omitted ${dropped} stale middle turns (~${Math.ceil(droppedChars / 3.8)} tokens) to stay within model context limits.${pinnedGoal}]`
      };
      compacted = true;
      const winTokens = Math.ceil(droppedChars / 3.8);
      savedTokens += winTokens;
      quotaState.savedTokensEst += winTokens;
      quotaState.compactedRequests += 1;
      working = { ...working, messages: [...head, marker, ...msgs.slice(tailStart)] };
    }
  }

  return { payload: working, savedTokens, clampedMaxTokens, compacted, runwayMode, adaptiveToolCap };
}

function estimateMessageChars(m) {
  if (!m || typeof m !== 'object') return 0;
  let chars = 24;
  if (typeof m.content === 'string') {
    chars += m.content.length;
  } else if (Array.isArray(m.content)) {
    for (const p of m.content) {
      if (typeof p === 'string') chars += p.length;
      else if (typeof p?.text === 'string') chars += p.text.length + 24;
      else chars += 256;
    }
  }
  if (Array.isArray(m.tool_calls)) {
    for (const tc of m.tool_calls) {
      chars += (tc?.function?.name?.length || tc?.name?.length || 12)
        + (typeof tc?.function?.arguments === 'string' ? tc.function.arguments.length : 64)
        + 40;
    }
  }
  return chars;
}

export function estimateToolsChars(tools, maxToolsCap = 128) {
  if (!Array.isArray(tools) || !tools.length) return 0;
  const effectiveCount = maxToolsCap > 0 ? Math.min(tools.length, maxToolsCap) : tools.length;
  if (tools.length <= 64) {
    try {
      return JSON.stringify(tools).length;
    } catch {
      return tools.length * 240;
    }
  }
  // Sample up to 32 evenly-spaced tools so 3,000+ MCP schemas never trigger multi-MB stringify.
  const sampleTarget = Math.min(tools.length, 32);
  const step = tools.length / sampleTarget;
  let sampleChars = 0;
  for (let i = 0; i < sampleTarget; i++) {
    const t = tools[Math.min(tools.length - 1, Math.floor(i * step))];
    try {
      sampleChars += JSON.stringify(t).length;
    } catch {
      sampleChars += 240;
    }
  }
  return Math.ceil((sampleChars / sampleTarget) * effectiveCount);
}

// Rough token estimate for a whole chat payload. Deliberately cheap: the point
// is to catch "this will never fit" requests before they reach a provider, not
// to bill tokens accurately.
export function estimatePayloadTokens(payload, opts = {}) {
  if (!payload) return 0;
  let chars = 0;
  const msgs = Array.isArray(payload.messages) ? payload.messages : [];
  for (let i = 0; i < msgs.length; i++) chars += estimateMessageChars(msgs[i]);
  chars += estimateToolsChars(payload.tools, opts.maxTools ?? 128);
  if (payload.system) {
    chars += typeof payload.system === 'string' ? payload.system.length : JSON.stringify(payload.system).length;
  }
  return Math.ceil(chars / 3.8);
}

// Hard context fit. applyQuotaSaver() only compacts once a request crosses
// fixed thresholds, which assumes every provider has a large window. Pinned
// small-window models still reject those payloads, the router fails over, and
// the client sees either a wrong model or a dead socket. This trims the
// transcript until it actually fits the candidate's context window.
export function fitPayloadToContext(payload, maxContextTokens, opts = {}) {
  // Note: 1-2 message payloads must NOT early-return. pi-ai compaction sends
  // [system, one giant transcript user message]; skipping the fit there
  // shipped the raw transcript to every provider, all of which rejected it
  // on context length, so compaction could never succeed. The turn-dropping
  // loop below no-ops for tiny lists and the shrink pass trims the blob.
  if (!payload || !Array.isArray(payload.messages) || payload.messages.length === 0) return payload;
  const maxCtx = Number(maxContextTokens);
  if (!Number.isFinite(maxCtx) || maxCtx <= 0) return payload;

  const targetRatio = Number(opts.targetRatio) > 0 ? Number(opts.targetRatio) : 0.8;
  const budget = Math.max(1500, Math.floor(maxCtx * targetRatio));
  const fixedChars = estimateToolsChars(payload.tools, opts.maxTools ?? 128)
    + (payload.system ? (typeof payload.system === 'string' ? payload.system.length : JSON.stringify(payload.system).length) : 0);
  let msgChars = payload.messages.map(estimateMessageChars);
  let totalMsgChars = 0;
  for (let i = 0; i < msgChars.length; i++) totalMsgChars += msgChars[i];
  if (Math.ceil((fixedChars + totalMsgChars) / 3.8) <= budget) return payload;

  const keepTailStart = Number(opts.keepTail) > 0 ? Math.floor(Number(opts.keepTail)) : 8;
  const headLen = payload.messages[0]?.role === 'system' ? 1 : 0;
  // Capture the user's latest substantive goal BEFORE dropping middle turns so
  // multi-step tool sessions followed by "continue" never revert to an old checkpoint.
  const latestGoalIdx = findLatestSubstantiveUserIndex(payload.messages);
  const pinnedGoalText = latestGoalIdx >= headLen
    ? readQuotaMsgText(payload.messages[latestGoalIdx]).trim().slice(0, 2400)
    : '';
  let tailLen = Math.min(keepTailStart, Math.max(1, payload.messages.length - headLen - 1));
  let working = payload.messages.slice();
  let workingChars = msgChars.slice();
  let dropped = 0;
  let droppedChars = 0;

  for (let pass = 0; pass < 6; pass++) {
    let tailStart = Math.max(headLen, working.length - tailLen);
    // Never start the kept tail on a tool result: a tool message without its
    // parent assistant tool_calls is rejected by most providers.
    while (tailStart > headLen && working[tailStart]?.role === 'tool') tailStart--;
    const middleLen = tailStart - headLen;

    if (middleLen <= 0) {
      if (tailLen > 2) {
        tailLen--;
        continue;
      }
      break;
    }

    const cut = Math.max(1, Math.ceil(middleLen / 2));
    dropped += cut;
    for (let i = headLen; i < headLen + cut; i++) droppedChars += workingChars[i];

    const goalStillInTail = pinnedGoalText
      ? working.slice(tailStart).some(m => m?.role === 'user' && readQuotaMsgText(m).includes(pinnedGoalText.slice(0, 80)))
      : true;
    const goalNotice = (!goalStillInTail && pinnedGoalText)
      ? `\n[Active user request preserved verbatim: ${pinnedGoalText}]`
      : '';
    const marker = {
      role: 'system',
      content: `[Gateway context fit: omitted ${dropped} earlier turns (~${Math.ceil(droppedChars / 3.8)} tokens) so this request fits the model context window.${goalNotice}]`
    };
    const markerChars = estimateMessageChars(marker);
    working = [...working.slice(0, headLen), marker, ...working.slice(tailStart)];
    workingChars = [...workingChars.slice(0, headLen), markerChars, ...workingChars.slice(tailStart)];

    let sumChars = fixedChars;
    for (let i = 0; i < workingChars.length; i++) sumChars += workingChars[i];
    if (Math.ceil(sumChars / 3.8) <= budget) {
      return { ...payload, messages: working, _contextFitted: true, _contextDroppedTurns: dropped };
    }
  }

  // Still over budget (a few enormous turns): shrink the largest messages.
  let candidate = { ...payload, messages: working };
  let sumChars = fixedChars;
  for (let i = 0; i < workingChars.length; i++) sumChars += workingChars[i];
  let est = Math.ceil(sumChars / 3.8);
  if (est > budget) {
    const ratio = Math.max(0.05, budget / est);
    const qTerms = queryTermsFromMessages(payload.messages);
    const shrunk = working.map((m, idx) => {
      if (idx === 0 && m.role === 'system') return m;
      if (Array.isArray(m.tool_calls)) return m;
      const text = typeof m.content === 'string'
        ? m.content
        : (Array.isArray(m.content) ? m.content.map(p => (typeof p === 'string' ? p : p?.text || '')).join('') : '');
      if (text.length < 2000) return m;
      const keep = Math.max(1200, Math.floor(text.length * ratio));
      if (keep >= text.length) return m;
      // Keep head AND tail plus the lines most relevant to the latest turns:
      // for compaction transcripts the instruction and the most recent turns
      // live at the end of the blob, and the answer usually hides mid-blob.
      const c = relevantExcerpt(text, qTerms, { budgetChars: keep });
      return { ...m, content: c };
    });
    let shrunkChars = fixedChars;
    for (let i = 0; i < shrunk.length; i++) shrunkChars += estimateMessageChars(shrunk[i]);
    if (Math.ceil(shrunkChars / 3.8) < est) candidate = { ...candidate, messages: shrunk };
  }

  return { ...candidate, _contextFitted: dropped > 0, _contextDroppedTurns: dropped };
}

export function getQuotaSnapshot() {
  ensureCurrentDay();
  const byProvider = {};
  for (const [slotKey, rec] of Object.entries(quotaState.providers)) {
    const prov = slotKey.split('#')[0];
    if (!byProvider[prov]) {
      byProvider[prov] = { reqToday: 0, tokensToday: 0, restingSlots: 0, slots: {} };
    }
    byProvider[prov].reqToday += rec.reqToday;
    byProvider[prov].tokensToday += rec.tokensToday;
    if (rec.restUntil && Date.now() < rec.restUntil) byProvider[prov].restingSlots += 1;
    byProvider[prov].slots[slotKey] = {
      reqToday: rec.reqToday,
      tokensToday: rec.tokensToday,
      reqMin: rec.reqMin,
      remainingReq: rec.remainingReq,
      remainingTok: rec.remainingTok,
      restingSec: rec.restUntil > Date.now() ? Math.ceil((rec.restUntil - Date.now()) / 1000) : 0,
      // PHASE 1: RPM limit info
      rpmLimit: quotaConfig.keyRpmLimits?.[prov]?.[Number(slotKey.split('#')[1])] ?? null,
      rpmRemaining: quotaConfig.keyRpmLimits?.[prov]?.[Number(slotKey.split('#')[1])]
        ? Math.max(0, quotaConfig.keyRpmLimits[prov][Number(slotKey.split('#')[1])] - rec.reqMin)
        : null
    };
  }

  // PHASE 1: Add exhaustion predictions to snapshot
  const predictions = getPredictedExhaustions();

  return {
    day: quotaState.day,
    config: quotaConfig,
    workersAiNeuronsToday: quotaState.workersAiNeuronsToday,
    workersAiSoftCap: quotaConfig.workersAiSoftCapNeurons,
    workersAiReserveActive: isWorkersAISoftCapped(),
    savedTokensEst: quotaState.savedTokensEst,
    compactedRequests: quotaState.compactedRequests,
    byProvider,
    // Quota exhaustion cooldown: models parked until their bucket refills
    quotaCooldowns: getQuotaCooldowns(),
    parking: getParkingDiagnostics(),
    quotaVisibility: {
      signals: getQuotaSignalSnapshot(),
      events: getQuotaVisibilityEvents(20)
    },
    quotaCooldownCount: quotaCooldowns.size,
    // PHASE 1
    predictedExhaustions: predictions,
    predictExhaustionEnabled: quotaConfig.predictExhaustionEnabled
  };
}
