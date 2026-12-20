import {
  PROVIDER_META,
  FREE_ONLY_PRINCIPLE,
  registerCustomProviders,
  getProviderMeta,
  getAllProvidersMeta,
  WEAK_TOOL_MODELS,
  VERIFIED_TOOL_MODELS,
  GROUPS,
  VISION_CANDIDATES,
  EMBEDDING_CANDIDATES,
  AUDIO_CANDIDATES,
  TTS_CANDIDATES
} from './config.js';
import { isSlotResting, isModelSlotExhausted, getSlotReqToday, getQuotaSnapshot, getKeyRpmLimit, setKeyRpmLimit, predictKeyExhaustion, getPredictedExhaustions, getUsageAnalytics, getProviderHealthReport, checkExhaustionAlerts, getAlertHistory, recordAnalytics, getAnalyticsHistory, setProviderBudget, recordBudgetUsage, getBudgetStatus, shouldDowngradeModel, setGlobalDailyBudget, getBudgetAlerts , kvWriteMaybe, noteKvRead } from './quota.js';
import { hasD1, insertGatewayLog, checkD1RateLimit } from './store/d1.js';
import { constantTimeStrEq } from './core/auth.js';
export { constantTimeStrEq };

const cooldowns = new Map();
const rrCursor = new Map();
const stats = new Map();
const deadModels = new Map(); // "provider::model" -> { until, status, reason }
const providerKeyCount = new Map();
// Operator-curated candidates from config: dynamic-catalog pruning must
// never silently drop these (e.g. paid OpenRouter models are absent from
// the :free live list, which previously filtered Dolphin/Cydonia out of
// the uncensored group before any attempt was made).
const CURATED_MODEL_KEYS = (() => {
  const s = new Set();
  const add = (list) => { for (const c of list || []) if (c?.provider && c?.model) s.add(`${c.provider}::${c.model}`); };
  for (const g of Object.values(GROUPS || {})) add(g.candidates);
  add(VISION_CANDIDATES); add(EMBEDDING_CANDIDATES); add(AUDIO_CANDIDATES); add(TTS_CANDIDATES);
  return s;
})();
const sessionPins = new Map(); // sessionKey -> { provider, model, slotIndex, expiresAt }
const modelPerf = new Map(); // "provider::model" -> { samples, ewmaLatencyMs, ewmaSuccess, ewmaTokens, lastAt }
let perfTotalSamples = 0; // global sample count across all models — drives the UCB exploration bonus below

let telemetry = {
  totalRequests: 0,
  ok: 0,
  fail: 0,
  cacheHits: 0,
  promptTokens: 0,
  completionTokens: 0,
  byGroup: {}
};
let lastTelemetryFlushAt = 0;

let dynamicCatalog = {
  syncedAt: null,
  sources: [],
  liveProviderModels: {}, // provider -> string[]
  discoveredByGroup: {
    assistant: [],
    agent: [],
    coding: [],
    text: [],
    pics: []
  },
  discoveredFreeModels: {
    openrouter: [],
    xkiro: [],
    github: []
  },
  puterModels: [],
  changes: {
    added: [],
    pruned: []
  }
};

let customKeysCache = {}; // provider -> string[]
let customProvidersMap = {}; // providerId -> { id, label, protocol, baseUrl, defaultModel, supportsTools, freeTier, createdAt, updatedAt }
const providerSubscriptionStatus = {}; // provider -> { status: 'active'|'unsubscribed'|'no_keys'|'error', code, reason, updatedAt }
let freeScanReport = null;
let virtualTokens = {};   // tokenString -> { id, label, allowedGroups, rpmLimit, createdAt, revoked }
const tokenRateBuckets = new Map(); // tokenId -> { windowStart, count }
const recentLogs = []; // ring buffer (max 25 entries)
const debugLogsRing = []; // structured debug log buffer across edge/cron/telegram/render (max 80 entries)
const gatewayBootTs = Date.now();
let lastLogsFlushAt = 0;
// PHASE 6 (Option D): Security audit log
const securityAuditLog = []; // ring buffer (max 100 entries)
// PHASE 6 (Option D): Anomaly tracking
const anomalyState = {
  requestCounts: {}, // "minute" -> count
  errorCounts: {},   // "minute" -> count
  ipTracking: {},    // "ip" -> { requests: [], lastSeen }
  anomalies: []      // detected anomalies
};
// PHASE 6 (Option E): A/B test configuration
let abTestConfig = {
  enabled: false,
  tests: {} // "testId" -> { group, variants: [{ model, weight }], startedAt, metrics: {} }
};
let kvLoadedAt = 0;
const KV_REFRESH_MS = 300_000; // PHASE 9: was 60s — KV free tier is 100k reads/day

const DEFAULT_SERVER_MANAGER = {
  maintenanceMode: false,
  maintenanceMessage: 'Gateway is temporarily in maintenance mode.',
  enabledEndpoints: {
    chat: true,
    anthropic: true,
    responses: true,
    agent: true,
    pipelines: true,
    mcp: true,
    pics: true,
    videos: true,
    embeddings: true,
    audio: true,
    structured: true,
    vision: true
  },
  routingMode: 'adaptive',
  forceAutoMode: false,
  disabledProviders: [],
  providerPriority: [],
  maxCandidatesPerRequest: 12,
  defaultTimeoutMs: 60000,
  streamTtfbBaseMs: 30000,
  edgeCacheEnabled: true,
  semanticCacheEnabled: true,
  secretRedactionEnabled: true,
  loopGuardEnabled: true,
  verifiedToolsOnly: true,
  autoReasoningLow: true,
  autoSwapExhaustedPinned: true,
  tpmHeadroomSpreader: true,
  adaptiveRunwayMode: true,
  streamContinuationGuard: true,
  globalRpmLimit: 0,
  renderBridge: {
    enabled: true,
    url: '',
    keepWarm: true,
    offloadDeepPipelines: true,
    offloadDeepAgents: true,
    circuitTimeoutMs: 2500
  },
  updatedAt: null
};

let serverManagerConfig = {
  ...DEFAULT_SERVER_MANAGER,
  enabledEndpoints: { ...DEFAULT_SERVER_MANAGER.enabledEndpoints },
  renderBridge: { ...DEFAULT_SERVER_MANAGER.renderBridge }
};

let schedulesStore = {};     // id -> { id, name, taskType, targetId, input, intervalMinutes, dailyUtcHHMM, enabled, notifyTelegram, lastRunAt, nextRunAt, lastStatus, lastOutputPreview }
let publishPacksStore = [];  // ring buffer (max 15 multi-platform chapter release bundles)
const renderBridgeRuntime = {
  warm: false,
  lastPingAt: null,
  lastLatencyMs: null,
  lastError: null,
  circuitOpenUntil: 0,
  lastProbeAt: null
};
const ISOLATABLE_SUBSYSTEMS = ['chat_router', 'agent_tools', 'mcp_hub', 'telegram_bot', 'render_bridge', 'cron_scheduler'];
const subsystemHeartbeats = {};
for (const sub of ISOLATABLE_SUBSYSTEMS) {
  subsystemHeartbeats[sub] = {
    name: sub,
    status: 'healthy',
    lastBeatAt: null,
    consecutiveErrors: 0,
    totalErrors: 0,
    quarantinedUntil: 0,
    isolatedReason: null,
    lastLatencyMs: null
  };
}
let watchdogState = {
  autopilot: true,
  lastHealAt: null,
  lastDiagnosis: null,
  healHistory: [],
  preHealCheckpoint: null,
  autoRollbackCount: 0,
  latestResearch: null
};
let lastWatchdogFlushAt = 0;
let lastCodingTrafficAt = 0;
let cacheEpoch = 1;
const globalRpmBucket = { windowStart: 0, count: 0 };

let soulTablesReady = false;
let soulPolicies = {
  autoApproveLevel1: true,
  autoApproveLevel2: true,
  autoApproveLevel3: false,
  maxStepsPerPlan: 8,
  stepTimeoutMs: 12000,
  toolOverrides: {}, // toolName -> 1 | 2 | 3 | 'deny'
  skillCaps: {}      // skillId -> 1 | 2 | 3
};
let soulPlansMap = {}; // planId -> plan
let soulAuditRing = []; // ring max 80
let bridgeDevicesMap = {}; // deviceId -> device capability record
let bridgeCommandsMap = {}; // cmdId -> { id, bridgeId, deviceId, command, args, riskLevel, status, result, error, createdAt, updatedAt }

const DEFAULT_EVOLUTION_STATE = {
  epoch: 1,
  dynamicVerifiedTools: [],   // ["provider:model"] auto-promoted from verified tool calls
  quarantinedToolModels: [],  // ["provider:model"] auto-demoted after repeated hallucinations
  toolStats: {},              // "provider:model" -> { ok, hallucinated, updatedAt }
  staging: [],                // pending/approved/rejected synthesized proposals
  history: [],                // ring buffer of snapshots for rollback
  perfBaseline: {},           // persisted top EWMA perf baselines across edge isolates
  lastEvolvedAt: null,
  lastDigest: null
};

let evolutionState = {
  ...DEFAULT_EVOLUTION_STATE,
  dynamicVerifiedTools: [],
  quarantinedToolModels: [],
  toolStats: {},
  staging: [],
  history: [],
  perfBaseline: {}
};

export async function hydrateFromKV(env) {
  if (!env?.GATEWAY_KV) return;
  if (Date.now() - kvLoadedAt < KV_REFRESH_MS) return;
  try {
    noteKvRead(14);
    const [catRaw, keysRaw, deadRaw, telRaw, tokRaw, mgrRaw, evRaw, schedRaw, pubRaw, logsRaw, wdRaw, soulRaw, provRaw, scanRaw] = await Promise.all([
      env.GATEWAY_KV.get('catalog:v1', 'json'),
      env.GATEWAY_KV.get('keys:custom:v1', 'json'),
      env.GATEWAY_KV.get('deadmodels:v1', 'json'),
      env.GATEWAY_KV.get('telemetry:v1', 'json'),
      env.GATEWAY_KV.get('tokens:v1', 'json'),
      env.GATEWAY_KV.get('manager:v1', 'json'),
      env.GATEWAY_KV.get('evolution:v1', 'json'),
      env.GATEWAY_KV.get('schedules:v1', 'json'),
      env.GATEWAY_KV.get('publishprep:v1', 'json'),
      env.GATEWAY_KV.get('logs:v1', 'json'),
      env.GATEWAY_KV.get('watchdog:v1', 'json'),
      env.GATEWAY_KV.get('soul:v1', 'json'),
      env.GATEWAY_KV.get('providers:custom:v1', 'json'),
      env.GATEWAY_KV.get('freescan:v1', 'json')
    ]);
    if (provRaw && typeof provRaw === 'object') {
      customProvidersMap = provRaw;
      registerCustomProviders(customProvidersMap);
    }
    if (scanRaw && typeof scanRaw === 'object') {
      freeScanReport = scanRaw;
      for (const p of (scanRaw.hiddenProviders || [])) {
        if (p?.provider && p.reason === 'unsubscribed') {
          providerSubscriptionStatus[p.provider] = { status: 'unsubscribed', code: p.status || 402, reason: p.detail || 'No active subscription/free tier', updatedAt: scanRaw.scannedAt };
        }
      }
    }
    if (soulRaw && typeof soulRaw === 'object') {
      if (soulRaw.policies) soulPolicies = { ...soulPolicies, ...soulRaw.policies };
      if (soulRaw.plans && typeof soulRaw.plans === 'object') soulPlansMap = soulRaw.plans;
      if (Array.isArray(soulRaw.audit)) soulAuditRing = soulRaw.audit.slice(0, 80);
      if (soulRaw.devices && typeof soulRaw.devices === 'object') bridgeDevicesMap = soulRaw.devices;
      if (soulRaw.commands && typeof soulRaw.commands === 'object') bridgeCommandsMap = soulRaw.commands;
    }
    if (catRaw?.discoveredFreeModels) {
      dynamicCatalog = {
        ...dynamicCatalog,
        ...catRaw,
        liveProviderModels: catRaw.liveProviderModels || {},
        discoveredByGroup: catRaw.discoveredByGroup || dynamicCatalog.discoveredByGroup,
        puterModels: catRaw.puterModels || [],
        changes: catRaw.changes || { added: [], pruned: [] }
      };
    }
    if (keysRaw && typeof keysRaw === 'object') customKeysCache = keysRaw;
    if (deadRaw && typeof deadRaw === 'object') {
      const now = Date.now();
      for (const [k, v] of Object.entries(deadRaw)) {
        if (v && v.until > now) deadModels.set(k, v);
      }
    }
    if (telRaw && typeof telRaw === 'object' && telRaw.totalRequests >= telemetry.totalRequests) {
      telemetry = { ...telemetry, ...telRaw };
    }
    if (tokRaw && typeof tokRaw === 'object') {
      virtualTokens = tokRaw;
    }
    if (mgrRaw && typeof mgrRaw === 'object') {
      serverManagerConfig = {
        ...DEFAULT_SERVER_MANAGER,
        ...mgrRaw,
        enabledEndpoints: {
          ...DEFAULT_SERVER_MANAGER.enabledEndpoints,
          ...(mgrRaw.enabledEndpoints || {})
        },
        renderBridge: {
          ...DEFAULT_SERVER_MANAGER.renderBridge,
          ...(mgrRaw.renderBridge || {})
        }
      };
    }
    if (schedRaw && typeof schedRaw === 'object') schedulesStore = schedRaw;
    if (Array.isArray(pubRaw)) publishPacksStore = pubRaw.slice(0, 15);
    if (Array.isArray(logsRaw) && !debugLogsRing.length) {
      for (const item of logsRaw.slice(0, 80)) {
        if (item && typeof item === 'object') debugLogsRing.push(item);
      }
      if (!recentLogs.length) recentLogs.push(...debugLogsRing.slice(0, 25));
    }
    if (wdRaw && typeof wdRaw === 'object') {
      if (wdRaw.watchdog && typeof wdRaw.watchdog === 'object') {
        watchdogState = {
          ...watchdogState,
          ...wdRaw.watchdog,
          healHistory: Array.isArray(wdRaw.watchdog.healHistory) ? wdRaw.watchdog.healHistory.slice(0, 20) : []
        };
      }
      if (wdRaw.subsystems && typeof wdRaw.subsystems === 'object') {
        for (const sub of ISOLATABLE_SUBSYSTEMS) {
          if (wdRaw.subsystems[sub]) subsystemHeartbeats[sub] = { ...subsystemHeartbeats[sub], ...wdRaw.subsystems[sub] };
        }
      }
      const rbStatus = getRenderBridgeStatus(env);
      if (!rbStatus.configured || !rbStatus.enabled) {
        subsystemHeartbeats.render_bridge = {
          ...subsystemHeartbeats.render_bridge,
          status: 'healthy',
          consecutiveErrors: 0,
          quarantinedUntil: 0,
          isolatedReason: null
        };
      }
    }
    if (evRaw && typeof evRaw === 'object') {
      evolutionState = {
        ...DEFAULT_EVOLUTION_STATE,
        ...evRaw,
        dynamicVerifiedTools: Array.isArray(evRaw.dynamicVerifiedTools) ? evRaw.dynamicVerifiedTools : [],
        quarantinedToolModels: Array.isArray(evRaw.quarantinedToolModels) ? evRaw.quarantinedToolModels : [],
        toolStats: evRaw.toolStats && typeof evRaw.toolStats === 'object' ? evRaw.toolStats : {},
        staging: Array.isArray(evRaw.staging) ? evRaw.staging : [],
        history: Array.isArray(evRaw.history) ? evRaw.history : [],
        perfBaseline: evRaw.perfBaseline && typeof evRaw.perfBaseline === 'object' ? evRaw.perfBaseline : {}
      };
      // Warm-start EWMA scores on fresh isolates
      for (const [k, v] of Object.entries(evolutionState.perfBaseline)) {
        if (!modelPerf.has(k) && v && typeof v.ewmaLatencyMs === 'number') {
          modelPerf.set(k, { samples: Math.min(v.samples || 1, 5), ewmaLatencyMs: v.ewmaLatencyMs, ewmaSuccess: v.ewmaSuccess ?? 1, ewmaTokens: v.ewmaTokens || 0, lastAt: v.lastAt || 0 });
        }
      }
    }
    kvLoadedAt = Date.now();
  } catch {}
}

export function getConfigEpoch() {
  return evolutionState.epoch || 1;
}

export function bumpConfigEpoch() {
  evolutionState.epoch = (evolutionState.epoch || 1) + 1;
  return evolutionState.epoch;
}

export function recordToolOutcome(provider, model, { ok = false, hallucinated = false } = {}) {
  const key = `${provider}:${model}`;
  const rec = evolutionState.toolStats[key] || { ok: 0, hallucinated: 0, updatedAt: null };
  if (ok) rec.ok += 1;
  if (hallucinated) rec.hallucinated += 1;
  rec.updatedAt = new Date().toISOString();
  evolutionState.toolStats[key] = rec;

  // Immediate live safety demotion if a model hallucinates repeatedly inside the current isolate
  if (hallucinated && rec.hallucinated >= 2 && rec.hallucinated > rec.ok) {
    if (!evolutionState.quarantinedToolModels.includes(key)) {
      evolutionState.quarantinedToolModels.push(key);
    }
    evolutionState.dynamicVerifiedTools = evolutionState.dynamicVerifiedTools.filter(x => x !== key);
  } else if (ok && rec.ok >= 2 && rec.hallucinated === 0 && !WEAK_TOOL_MODELS.has(model) && !VERIFIED_TOOL_MODELS.has(key)) {
    if (!evolutionState.dynamicVerifiedTools.includes(key)) {
      evolutionState.dynamicVerifiedTools.push(key);
    }
    evolutionState.quarantinedToolModels = evolutionState.quarantinedToolModels.filter(x => x !== key);
  }
}

export function isDynamicallyVerifiedTool(provider, model) {
  return evolutionState.dynamicVerifiedTools.includes(`${provider}:${model}`);
}

export function isToolQuarantined(provider, model) {
  return evolutionState.quarantinedToolModels.includes(`${provider}:${model}`);
}

export function getEvolutionSnapshot() {
  return {
    epoch: evolutionState.epoch || 1,
    dynamicVerifiedTools: [...evolutionState.dynamicVerifiedTools],
    quarantinedToolModels: [...evolutionState.quarantinedToolModels],
    toolStats: { ...evolutionState.toolStats },
    staging: [...evolutionState.staging],
    history: [...evolutionState.history],
    lastEvolvedAt: evolutionState.lastEvolvedAt,
    lastDigest: evolutionState.lastDigest
  };
}

async function persistEvolutionKV(env) {
  if (!env?.GATEWAY_KV) return;
  try {
    await env.GATEWAY_KV.put('evolution:v1', JSON.stringify(evolutionState));
    kvLoadedAt = Date.now();
  } catch {}
}

export async function runServerEvolutionCycle(env, { autoPromote = true } = {}) {
  const prevSnapshot = {
    version: evolutionState.epoch || 1,
    at: new Date().toISOString(),
    dynamicVerifiedTools: [...evolutionState.dynamicVerifiedTools],
    quarantinedToolModels: [...evolutionState.quarantinedToolModels]
  };

  const promoted = [];
  const quarantined = [];

  if (autoPromote) {
    for (const [key, st] of Object.entries(evolutionState.toolStats || {})) {
      const [prov, ...rest] = key.split(':');
      const mod = rest.join(':');
      const total = (st.ok || 0) + (st.hallucinated || 0);
      if (total < 2) continue;
      const rate = (st.ok || 0) / total;
      if ((st.hallucinated || 0) >= 2 && rate < 0.5) {
        if (!evolutionState.quarantinedToolModels.includes(key)) {
          evolutionState.quarantinedToolModels.push(key);
          quarantined.push(key);
        }
        evolutionState.dynamicVerifiedTools = evolutionState.dynamicVerifiedTools.filter(x => x !== key);
      } else if ((st.ok || 0) >= 2 && rate >= 0.85 && !WEAK_TOOL_MODELS.has(mod) && !VERIFIED_TOOL_MODELS.has(key)) {
        if (!evolutionState.dynamicVerifiedTools.includes(key)) {
          evolutionState.dynamicVerifiedTools.push(key);
          promoted.push(key);
        }
        evolutionState.quarantinedToolModels = evolutionState.quarantinedToolModels.filter(x => x !== key);
      }
      // Clear quarantine if recent telemetry is recovered (>=5 ok vs <=1 hallucinated)
      if ((st.ok || 0) >= 5 && rate >= 0.85 && evolutionState.quarantinedToolModels.includes(key)) {
        evolutionState.quarantinedToolModels = evolutionState.quarantinedToolModels.filter(x => x !== key);
      }
    }
  }

  // Snapshot top 25 EWMA baselines so cold isolates inherit routing speeds
  const topPerf = [...modelPerf.entries()]
    .filter(([, v]) => v.samples > 0)
    .sort((a, b) => (b[1].ewmaSuccess * 1000 - b[1].ewmaLatencyMs / 20) - (a[1].ewmaSuccess * 1000 - a[1].ewmaLatencyMs / 20))
    .slice(0, 25);
  const nextBaseline = {};
  for (const [k, v] of topPerf) nextBaseline[k] = v;
  evolutionState.perfBaseline = nextBaseline;

  const summary = {
    at: new Date().toISOString(),
    promoted,
    quarantined,
    verifiedCount: VERIFIED_TOOL_MODELS.size + evolutionState.dynamicVerifiedTools.length,
    quarantinedCount: evolutionState.quarantinedToolModels.length,
    catalogModels: Object.values(dynamicCatalog.liveProviderModels || {}).reduce((acc, a) => acc + (a?.length || 0), 0),
    topFastModel: topPerf[0]?.[0] || null,
    pendingProposals: evolutionState.staging.filter(p => p.status === 'pending').length
  };

  const changed = promoted.length > 0 || quarantined.length > 0;
  if (changed || !evolutionState.history.length) {
    evolutionState.history.unshift({ ...prevSnapshot, summary });
    if (evolutionState.history.length > 15) evolutionState.history.length = 15;
    evolutionState.epoch = (evolutionState.epoch || 1) + 1;
  }
  // Cap staging proposals so stale items cannot accumulate forever in KV
  if (Array.isArray(evolutionState.staging) && evolutionState.staging.length > 10) {
    const pending = evolutionState.staging.filter(p => p.status === 'pending').slice(0, 10);
    const resolved = evolutionState.staging.filter(p => p.status !== 'pending').slice(0, Math.max(0, 10 - pending.length));
    evolutionState.staging = [...pending, ...resolved];
  }

  evolutionState.lastEvolvedAt = summary.at;
  evolutionState.lastDigest = summary;

  if (changed || !evolutionState.history.length || !prevSnapshot.at) {
    await persistEvolutionKV(env);
  }
  return { ok: true, epoch: evolutionState.epoch, changed, summary, snapshot: getEvolutionSnapshot() };
}

export async function stageEvolutionProposal(env, proposal) {
  const item = {
    id: `evo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    kind: proposal.kind || 'skill',
    title: String(proposal.title || proposal.payload?.name || proposal.payload?.id || 'Synthesized Feature').slice(0, 100),
    reason: String(proposal.reason || 'Synthesized from server goal/telemetry').slice(0, 300),
    confidence: Number(proposal.confidence || 0.85),
    payload: proposal.payload,
    status: proposal.status || 'pending',
    createdAt: new Date().toISOString()
  };
  evolutionState.staging.unshift(item);
  if (evolutionState.staging.length > 25) evolutionState.staging.length = 25;
  evolutionState.epoch = (evolutionState.epoch || 1) + 1;
  await persistEvolutionKV(env);
  return item;
}

export async function resolveEvolutionProposal(env, proposalId, decision) {
  const idx = evolutionState.staging.findIndex(p => p.id === proposalId);
  if (idx === -1) return null;
  const item = evolutionState.staging[idx];
  item.status = decision === 'approve' ? 'approved' : 'rejected';
  item.resolvedAt = new Date().toISOString();
  evolutionState.epoch = (evolutionState.epoch || 1) + 1;
  await persistEvolutionKV(env);
  return item;
}

export async function rollbackEvolution(env) {
  const snap = evolutionState.history.shift();
  if (!snap) return { ok: false, error: 'No evolution snapshot available to roll back' };
  evolutionState.dynamicVerifiedTools = [...(snap.dynamicVerifiedTools || [])];
  evolutionState.quarantinedToolModels = [...(snap.quarantinedToolModels || [])];
  evolutionState.epoch = (evolutionState.epoch || 1) + 1;
  evolutionState.lastEvolvedAt = new Date().toISOString();
  await persistEvolutionKV(env);
  return { ok: true, restoredFrom: snap.at, snapshot: getEvolutionSnapshot() };
}

export function getServerManagerConfig() {
  return {
    ...serverManagerConfig,
    enabledEndpoints: { ...serverManagerConfig.enabledEndpoints },
    renderBridge: { ...DEFAULT_SERVER_MANAGER.renderBridge, ...(serverManagerConfig.renderBridge || {}) },
    disabledProviders: [...(serverManagerConfig.disabledProviders || [])],
    providerPriority: [...(serverManagerConfig.providerPriority || [])],
    cacheEpoch
  };
}

export function resolveRenderEndpoint(env) {
  const rb = serverManagerConfig.renderBridge || DEFAULT_SERVER_MANAGER.renderBridge;
  if (rb.enabled === false) return null;
  const raw = String(rb.url || env?.RENDER_URL || '').trim().replace(/\/+$/, '');
  return raw ? raw : null;
}

export function getRenderBridgeStatus(env) {
  const url = resolveRenderEndpoint(env);
  return {
    configured: Boolean(url),
    url: url || null,
    enabled: serverManagerConfig.renderBridge?.enabled !== false,
    keepWarm: serverManagerConfig.renderBridge?.keepWarm !== false,
    offloadDeepPipelines: serverManagerConfig.renderBridge?.offloadDeepPipelines !== false,
    offloadDeepAgents: serverManagerConfig.renderBridge?.offloadDeepAgents !== false,
    warm: renderBridgeRuntime.warm,
    circuitOpen: Date.now() < (renderBridgeRuntime.circuitOpenUntil || 0),
    lastPingAt: renderBridgeRuntime.lastPingAt,
    lastLatencyMs: renderBridgeRuntime.lastLatencyMs,
    lastError: renderBridgeRuntime.lastError,
    lastProbeAt: renderBridgeRuntime.lastProbeAt
  };
}

export function noteRenderBridgePing({ ok, latencyMs = 0, error = null }) {
  renderBridgeRuntime.lastPingAt = new Date().toISOString();
  renderBridgeRuntime.lastLatencyMs = latencyMs;
  if (ok) {
    renderBridgeRuntime.warm = true;
    renderBridgeRuntime.lastError = null;
    renderBridgeRuntime.circuitOpenUntil = 0;
  } else {
    renderBridgeRuntime.warm = false;
    renderBridgeRuntime.lastError = error ? String(error).slice(0, 140) : 'unreachable';
    // Short 45s circuit breaker so sleeping Render boots asynchronously without stalling live requests
    renderBridgeRuntime.circuitOpenUntil = Date.now() + 45_000;
  }
}

export async function applyProbeReportToState(env, probeReport) {
  if (!probeReport || !Array.isArray(probeReport.results)) return { ok: false, error: 'Invalid probe report' };
  let updated = 0;
  let deadMarked = 0;
  for (const r of probeReport.results) {
    if (!r || r.skipped || !r.provider || !r.model) continue;
    recordModelPerf(r.provider, r.model, { ok: Boolean(r.ok), latencyMs: Number(r.latencyMs || 0) });
    updated++;
    if (!r.ok && (r.status === 404 || r.status === 410)) {
      await markModelDead(env, r.provider, r.model, r.status, r.error || 'render_probe_404');
      deadMarked++;
    }
  }
  renderBridgeRuntime.lastProbeAt = probeReport.probedAt || new Date().toISOString();
  evolutionState.epoch = (evolutionState.epoch || 1) + 1;
  await persistEvolutionKV(env);
  return { ok: true, updated, deadMarked, epoch: evolutionState.epoch };
}

function ensureDefaultSchedules() {
  const defs = [
    {
      id: 'memory-consolidate',
      name: 'Memory Consolidation',
      taskType: 'memory_consolidate',
      targetId: 'memory',
      input: '',
      params: { scope: 'tg:all' },
      intervalMinutes: 360,
      dailyUtcHHMM: null,
      enabled: true,
      notifyTelegram: false,
      system: true
    },
    {
      id: 'probe-all',
      name: 'Probe Models',
      taskType: 'probe_all',
      targetId: 'models',
      input: '',
      params: {},
      intervalMinutes: 60,
      dailyUtcHHMM: null,
      enabled: true,
      notifyTelegram: false,
      system: true
    },
    {
      id: 'webhook-guard',
      name: 'Telegram Webhook Guard',
      taskType: 'webhook_guard',
      targetId: 'telegram',
      input: '',
      params: {},
      intervalMinutes: 30,
      dailyUtcHHMM: null,
      enabled: true,
      notifyTelegram: false,
      system: true
    },
    {
      id: 'quota-housekeeping',
      name: 'Quota Housekeeping',
      taskType: 'quota_housekeeping',
      targetId: 'quota',
      input: '',
      params: {},
      intervalMinutes: 60,
      dailyUtcHHMM: null,
      enabled: true,
      notifyTelegram: false,
      system: true
    },
    {
      id: 'daily-health-report',
      name: 'Daily Health Report',
      taskType: 'agent',
      targetId: 'health',
      input: 'Summarize gateway health for the owner: provider health, quota cooldowns, recent errors, memory scopes, and top models. Keep it short and actionable.',
      params: {},
      intervalMinutes: 1440,
      dailyUtcHHMM: '03:00',
      enabled: true,
      notifyTelegram: true,
      system: true
    },
    {
      id: 'chat-initiator',
      name: 'Chat Initiator',
      taskType: 'chat_initiator',
      targetId: 'telegram',
      input: '',
      params: { minGapMinutes: 240, quietStartHour: 0, quietEndHour: 7, timezoneOffsetMinutes: 330 },
      intervalMinutes: 90,
      dailyUtcHHMM: null,
      enabled: true,
      notifyTelegram: false,
      system: true
    }
  ];
  for (const d of defs) {
    if (!schedulesStore[d.id]) {
      schedulesStore[d.id] = { ...d, lastRunAt: null, lastStatus: null, lastResult: null, updatedAt: new Date().toISOString() };
    }
  }
}

export function listSchedules() {
  ensureDefaultSchedules();
  return Object.values(schedulesStore);
}

export async function saveSchedule(env, input) {
  const id = String(input?.id || `sched_${Date.now().toString(36)}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  if (!id) throw new Error('Valid schedule id required');
  const intervalMinutes = Math.max(10, Number(input?.intervalMinutes || 60));
  const dailyUtcHHMM = input?.dailyUtcHHMM ? String(input.dailyUtcHHMM).trim() : null;
  const item = {
    id,
    name: String(input?.name || id).slice(0, 80),
    taskType: ['probe_all', 'pipeline', 'agent', 'evolve_cycle', 'novel_publish_prep', 'memory_consolidate', 'webhook_guard', 'quota_housekeeping', 'chat_initiator'].includes(input?.taskType) ? input.taskType : 'pipeline',
    targetId: String(input?.targetId || 'novel-publish-prep').slice(0, 80),
    input: String(input?.input || '').slice(0, 4000),
    params: (input?.params && typeof input.params === 'object') ? input.params : (schedulesStore[id]?.params || {}),
    intervalMinutes,
    dailyUtcHHMM,
    enabled: input?.enabled !== false,
    notifyTelegram: input?.notifyTelegram !== false,
    lastRunAt: schedulesStore[id]?.lastRunAt || null,
    lastStatus: schedulesStore[id]?.lastStatus || null,
    lastResult: schedulesStore[id]?.lastResult || null,
    updatedAt: new Date().toISOString()
  };
  schedulesStore[id] = item;
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('schedules:v1', JSON.stringify(schedulesStore));
    kvLoadedAt = Date.now();
  }
  return item;
}

export async function deleteSchedule(env, id) {
  if (!schedulesStore[id]) return false;
  delete schedulesStore[id];
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('schedules:v1', JSON.stringify(schedulesStore));
    kvLoadedAt = Date.now();
  }
  return true;
}

export function getDueSchedules(now = new Date()) {
  ensureDefaultSchedules();
  const due = [];
  const nowMs = now.getTime();
  const hhmm = now.toISOString().slice(11, 16);
  const today = now.toISOString().slice(0, 10);

  for (const s of Object.values(schedulesStore)) {
    if (!s.enabled) continue;
    const lastMs = s.lastRunAt ? Date.parse(s.lastRunAt) : 0;
    if (s.dailyUtcHHMM) {
      const lastDay = s.lastRunAt ? s.lastRunAt.slice(0, 10) : '';
      if (lastDay !== today && hhmm >= s.dailyUtcHHMM) due.push(s);
    } else {
      const waitMs = (Number(s.intervalMinutes || 60) * 60_000) - 30_000;
      if (!lastMs || (nowMs - lastMs >= waitMs)) due.push(s);
    }
  }
  return due;
}

export async function markScheduleRun(env, id, { ok, summary }) {
  if (!schedulesStore[id]) return null;
  schedulesStore[id].lastRunAt = new Date().toISOString();
  schedulesStore[id].lastStatus = ok ? 'ok' : 'failed';
  schedulesStore[id].lastResult = String(summary || '').slice(0, 300);
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('schedules:v1', JSON.stringify(schedulesStore)).catch(() => {});
  }
  return schedulesStore[id];
}

export function listPublishPacks(limit = 15) {
  return publishPacksStore.slice(0, limit);
}

export async function savePublishPack(env, pack) {
  const rec = {
    id: `pub_${Date.now().toString(36)}`,
    createdAt: new Date().toISOString(),
    ...pack
  };
  publishPacksStore.unshift(rec);
  if (publishPacksStore.length > 15) publishPacksStore.length = 15;
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('publishprep:v1', JSON.stringify(publishPacksStore)).catch(() => {});
  }
  return rec;
}

export function getCacheEpoch() {
  return cacheEpoch;
}

export function isEndpointEnabled(key) {
  return serverManagerConfig.enabledEndpoints?.[key] !== false;
}

export function checkGlobalRpmLimit() {
  const limit = Number(serverManagerConfig.globalRpmLimit || 0);
  if (!limit || limit <= 0) return { allowed: true };
  const now = Date.now();
  if (now - globalRpmBucket.windowStart > 60_000) {
    globalRpmBucket.windowStart = now;
    globalRpmBucket.count = 0;
  }
  globalRpmBucket.count += 1;
  if (globalRpmBucket.count > limit) {
    return { allowed: false, limit, current: globalRpmBucket.count };
  }
  return { allowed: true, limit, current: globalRpmBucket.count };
}

export async function updateServerManagerConfig(env, patch = {}) {
  const next = { ...serverManagerConfig };
  const boolKeys = [
    'maintenanceMode', 'forceAutoMode', 'edgeCacheEnabled', 'semanticCacheEnabled',
    'secretRedactionEnabled', 'loopGuardEnabled', 'verifiedToolsOnly', 'autoReasoningLow',
    'autoSwapExhaustedPinned', 'tpmHeadroomSpreader', 'adaptiveRunwayMode', 'streamContinuationGuard'
  ];
  for (const bk of boolKeys) {
    if (patch[bk] !== undefined) next[bk] = Boolean(patch[bk]);
  }
  if (patch.maintenanceMessage !== undefined) {
    next.maintenanceMessage = String(patch.maintenanceMessage || DEFAULT_SERVER_MANAGER.maintenanceMessage).slice(0, 300);
  }
  if (['adaptive', 'fastest', 'quality', 'resilient'].includes(patch.routingMode)) {
    next.routingMode = patch.routingMode;
  }
  if (Array.isArray(patch.disabledProviders)) {
    next.disabledProviders = [...new Set(patch.disabledProviders.map(s => String(s).trim()).filter(Boolean))];
  }
  if (Array.isArray(patch.providerPriority)) {
    next.providerPriority = [...new Set(patch.providerPriority.map(s => String(s).trim()).filter(Boolean))];
  }
  if (patch.maxCandidatesPerRequest !== undefined) {
    const n = Number(patch.maxCandidatesPerRequest);
    if (Number.isFinite(n)) next.maxCandidatesPerRequest = Math.min(24, Math.max(1, Math.trunc(n)));
  }
  if (patch.defaultTimeoutMs !== undefined) {
    const n = Number(patch.defaultTimeoutMs);
    if (Number.isFinite(n)) next.defaultTimeoutMs = Math.min(300000, Math.max(3000, Math.trunc(n)));
  }
  if (patch.streamTtfbBaseMs !== undefined) {
    const n = Number(patch.streamTtfbBaseMs);
    if (Number.isFinite(n)) next.streamTtfbBaseMs = Math.min(120000, Math.max(3000, Math.trunc(n)));
  }
  if (patch.globalRpmLimit !== undefined) {
    const n = Number(patch.globalRpmLimit);
    if (Number.isFinite(n)) next.globalRpmLimit = Math.max(0, Math.trunc(n));
  }
  if (patch.enabledEndpoints && typeof patch.enabledEndpoints === 'object') {
    const ep = { ...next.enabledEndpoints };
    for (const k of Object.keys(DEFAULT_SERVER_MANAGER.enabledEndpoints)) {
      if (patch.enabledEndpoints[k] !== undefined) ep[k] = Boolean(patch.enabledEndpoints[k]);
    }
    next.enabledEndpoints = ep;
  }
  if (patch.renderBridge && typeof patch.renderBridge === 'object') {
    const rb = { ...DEFAULT_SERVER_MANAGER.renderBridge, ...(next.renderBridge || {}) };
    if (patch.renderBridge.enabled !== undefined) rb.enabled = Boolean(patch.renderBridge.enabled);
    if (patch.renderBridge.url !== undefined) rb.url = String(patch.renderBridge.url || '').trim().replace(/\/+$/, '').slice(0, 300);
    if (patch.renderBridge.keepWarm !== undefined) rb.keepWarm = Boolean(patch.renderBridge.keepWarm);
    if (patch.renderBridge.offloadDeepPipelines !== undefined) rb.offloadDeepPipelines = Boolean(patch.renderBridge.offloadDeepPipelines);
    if (patch.renderBridge.offloadDeepAgents !== undefined) rb.offloadDeepAgents = Boolean(patch.renderBridge.offloadDeepAgents);
    if (patch.renderBridge.circuitTimeoutMs !== undefined) {
      const cMs = Number(patch.renderBridge.circuitTimeoutMs);
      if (Number.isFinite(cMs)) rb.circuitTimeoutMs = Math.min(10000, Math.max(800, Math.trunc(cMs)));
    }
    next.renderBridge = rb;
  }
  next.updatedAt = new Date().toISOString();
  serverManagerConfig = next;

  if (env?.GATEWAY_KV) {
    // KV free tier caps at 1k writes/day; once exhausted the put() rejects and an
    // unhandled rejection takes the whole isolate down (Cloudflare error 1101).
    // Config is already live in module memory, so a failed persist must not 500.
    await env.GATEWAY_KV.put('manager:v1', JSON.stringify(serverManagerConfig)).catch(() => {});
    kvLoadedAt = Date.now();
  }
  const rbStatusAfter = getRenderBridgeStatus(env);
  if (!rbStatusAfter.configured || !rbStatusAfter.enabled) {
    subsystemHeartbeats.render_bridge = {
      ...subsystemHeartbeats.render_bridge,
      status: 'healthy',
      consecutiveErrors: 0,
      quarantinedUntil: 0,
      isolatedReason: null
    };
  }
  return getServerManagerConfig();
}

export async function runServerManagerAction(env, action, params = {}) {
  const act = String(action || '').trim().toLowerCase();
  if (act === 'clear_cooldowns') {
    const prov = params?.provider ? String(params.provider).trim() : null;
    let cleared = 0;
    for (const k of [...cooldowns.keys()]) {
      if (!prov || k.startsWith(`${prov}#`)) {
        cooldowns.delete(k);
        cleared++;
      }
    }
    return { ok: true, action: act, cleared, provider: prov || 'all' };
  }
  if (act === 'clear_dead_models') {
    const count = deadModels.size;
    deadModels.clear();
    if (env?.GATEWAY_KV) {
      await env.GATEWAY_KV.put('deadmodels:v1', JSON.stringify({}));
    }
    return { ok: true, action: act, cleared: count };
  }
  if (act === 'clear_sticky_sessions') {
    const count = sessionPins.size;
    sessionPins.clear();
    return { ok: true, action: act, cleared: count };
  }
  if (act === 'flush_cache') {
    cacheEpoch += 1;
    return { ok: true, action: act, cacheEpoch };
  }
  if (act === 'reset_telemetry') {
    telemetry = { totalRequests: 0, ok: 0, fail: 0, cacheHits: 0, promptTokens: 0, completionTokens: 0, byGroup: {} };
    modelPerf.clear();
    stats.clear();
    if (env?.GATEWAY_KV) {
      await env.GATEWAY_KV.put('telemetry:v1', JSON.stringify(telemetry));
    }
    return { ok: true, action: act };
  }
  if (act === 'flush_logs') {
    recentLogs.length = 0;
    debugLogsRing.length = 0;
    securityAuditLog.length = 0;
    anomalyState.anomalies.length = 0;
    if (env?.GATEWAY_KV) {
      await env.GATEWAY_KV.put('logs:v1', JSON.stringify([]));
    }
    return { ok: true, action: act };
  }
  if (act === 'reset_defaults') {
    serverManagerConfig = {
      ...DEFAULT_SERVER_MANAGER,
      enabledEndpoints: { ...DEFAULT_SERVER_MANAGER.enabledEndpoints },
      updatedAt: new Date().toISOString()
    };
    if (env?.GATEWAY_KV) {
      await env.GATEWAY_KV.put('manager:v1', JSON.stringify(serverManagerConfig));
    }
    return { ok: true, action: act, config: getServerManagerConfig() };
  }
  throw new Error(`Unknown server manager action: ${action}`);
}

export function isModelDead(provider, model) {
  const k = `${provider}::${model}`;
  const entry = deadModels.get(k);
  if (entry) {
    if (Date.now() < entry.until) return true;
    deadModels.delete(k);
  }
  const liveList = dynamicCatalog.liveProviderModels?.[provider];
  if (Array.isArray(liveList) && liveList.length > 0) {
    if (CURATED_MODEL_KEYS.has(k)) return false; // curated config always wins over discovery pruning
    // Only prune if provider explicitly returned a model catalog and this model is absent
    return !liveList.includes(model);
  }
  return false;
}

export async function markModelDead(env, provider, model, status, reason) {
  const k = `${provider}::${model}`;
  const now = Date.now();
  const reasonStr = String(reason || '').slice(0, 120);
  const existing = deadModels.get(k);
  // No-op on a repeated identical mark for a model already known-dead: do NOT
  // re-write KV. This is the main guard against free-tier `429 code 10048`.
  if (existing && existing.until > now && existing.status === status && existing.reason === reasonStr) {
    return;
  }
  // Quantize `until` to the next whole minute so the serialized value is stable
  // for kvWriteMaybe change-detection (otherwise `until` drifts every call).
  const until = Math.ceil((now + 12 * 60 * 60 * 1000) / 60000) * 60000;
  deadModels.set(k, { until, status, reason: reasonStr });
  if (env?.GATEWAY_KV) {
    try {
      const obj = {};
      for (const [dk, dv] of deadModels.entries()) {
        if (dv.until > now) obj[dk] = dv;
      }
      // Shared KV write cap + change-detection coalescing; hot `deadModels`
      // is in-memory, KV is backup. `kvWriteMaybe` swallows KV 429 internally.
      kvWriteMaybe(env, 'deadmodels:v1', JSON.stringify(obj));
    } catch {}
  }
}

export function clearExpiredDeadModelsForProvider(provider, liveIds) {
  if (!Array.isArray(liveIds) || !liveIds.length) return;
  const liveSet = new Set(liveIds);
  for (const k of [...deadModels.keys()]) {
    if (k.startsWith(`${provider}::`)) {
      const model = k.slice(provider.length + 2);
      if (liveSet.has(model)) deadModels.delete(k);
    }
  }
}

export function getCustomProvidersSnapshot() {
  return { ...customProvidersMap };
}

export async function upsertCustomProvider(env, spec = {}) {
  const id = String(spec.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!id || id.length < 2 || id.length > 32) {
    throw new Error('Provider id must be 2–32 lowercase alphanumeric/hyphen/underscore chars');
  }
  if (FREE_ONLY_PRINCIPLE.blockedPaidProviders.includes(id)) {
    throw new Error(`Blocked by ${FREE_ONLY_PRINCIPLE.name}: paid providers are not allowed`);
  }
  const baseUrl = String(spec.baseUrl || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+/i.test(baseUrl)) {
    throw new Error('Provider baseUrl must start with https://');
  }
  const protocol = spec.protocol === 'gemini' ? 'gemini' : 'openai';
  const entry = {
    id,
    label: String(spec.label || id).trim().slice(0, 64),
    protocol,
    baseUrl,
    envKey: spec.envKey ? String(spec.envKey).trim() : `CUSTOM_${id.toUpperCase()}_KEYS`,
    defaultModel: String(spec.defaultModel || '').trim().slice(0, 120),
    supportsTools: spec.supportsTools !== false,
    supportsReasoningEffort: Boolean(spec.supportsReasoningEffort),
    timeoutMs: Math.min(60000, Math.max(3000, Number(spec.timeoutMs) || 20000)),
    // Free-only policy: freeTier is an explicit admin opt-in flag, never
    // auto-assigned — untrusted customs are blocked in isFreeOnlyBlockedCandidate.
    freeTier: spec.freeTier === true,
    custom: true,
    createdAt: customProvidersMap[id]?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  customProvidersMap[id] = entry;
  registerCustomProviders(customProvidersMap);
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('providers:custom:v1', JSON.stringify(customProvidersMap));
    kvLoadedAt = Date.now();
  }
  if (Array.isArray(spec.keys) && spec.keys.length) {
    await setCustomProviderKeys(env, id, spec.keys);
  } else if (typeof spec.apiKey === 'string' && spec.apiKey.trim()) {
    await setCustomProviderKeys(env, id, [spec.apiKey.trim()]);
  }
  delete providerSubscriptionStatus[id];
  return entry;
}

export async function deleteCustomProvider(env, id) {
  const cleanId = String(id || '').trim().toLowerCase();
  if (!customProvidersMap[cleanId]) return false;
  delete customProvidersMap[cleanId];
  registerCustomProviders(customProvidersMap);
  delete customKeysCache[cleanId];
  delete providerSubscriptionStatus[cleanId];
  if (env?.GATEWAY_KV) {
    await Promise.all([
      env.GATEWAY_KV.put('providers:custom:v1', JSON.stringify(customProvidersMap)),
      env.GATEWAY_KV.put('keys:custom:v1', JSON.stringify(customKeysCache))
    ]);
    kvLoadedAt = Date.now();
  }
  return true;
}

export function setProviderSubscriptionStatus(provider, info = {}) {
  if (!provider) return;
  providerSubscriptionStatus[provider] = {
    status: info.status || 'active',
    code: info.code ?? null,
    reason: info.reason ? String(info.reason).slice(0, 160) : null,
    updatedAt: new Date().toISOString()
  };
}

export function getProviderSubscriptionStatus(provider) {
  return providerSubscriptionStatus[provider] || null;
}

export async function setFreeScanReport(env, report) {
  freeScanReport = report;
  if (env?.GATEWAY_KV) {
    try {
      await env.GATEWAY_KV.put('freescan:v1', JSON.stringify(report));
    } catch {}
  }
}

export function getFreeScanReport() {
  return freeScanReport;
}

export function isProviderVisibleAsFree(env, provider) {
  const p = String(provider || '').trim().toLowerCase();
  const meta = getProviderMeta(p);
  if (!meta) return false;
  if (p === 'puter') return false;
  if ((serverManagerConfig.disabledProviders || []).includes(p)) return false;
  if (meta.bindingKey) return Boolean(env?.[meta.bindingKey]);
  if (meta.keyless) return true;
  const keys = parseKeysForProvider(env, p);
  if (!keys.length) return false;
  const sub = providerSubscriptionStatus[p];
  if (sub && sub.status === 'unsubscribed') return false;
  // If provider has no working keys left (all keys in 401/402/403 cooldown), hide its models
  const activeNonAuthCooldown = keys.some((_, idx) => {
    const c = cooldowns.get(keySlotId(p, idx));
    if (!c || Date.now() >= c.until) return true;
    return c.status !== 401 && c.status !== 402 && c.status !== 403;
  });
  return activeNonAuthCooldown;
}

export function getCustomKeysSnapshot() {
  const out = {};
  for (const [prov, arr] of Object.entries(customKeysCache)) {
    out[prov] = (arr || []).map(k => (k.length > 10 ? `${k.slice(0, 6)}...${k.slice(-4)}` : '***'));
  }
  return out;
}

export async function setCustomProviderKeys(env, provider, keysArray) {
  const meta = getProviderMeta(provider);
  if (!meta || (!meta.envKey && !meta.custom)) {
    throw new Error(`Provider ${provider} does not accept API keys`);
  }
  if (provider === 'puter') {
    throw new Error(`Blocked by ${FREE_ONLY_PRINCIPLE.name}: Puter keys are not accepted`);
  }
  const cleaned = (Array.isArray(keysArray) ? keysArray : [])
    .map(k => String(k).trim())
    .filter(Boolean);

  if (cleaned.length) customKeysCache[provider] = cleaned;
  else delete customKeysCache[provider];

  // Clear auth/subscription cooldowns & unsubscribed flag when keys are updated
  for (const k of [...cooldowns.keys()]) {
    if (k.startsWith(`${provider}#`)) cooldowns.delete(k);
  }
  delete providerSubscriptionStatus[provider];

  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('keys:custom:v1', JSON.stringify(customKeysCache));
    kvLoadedAt = Date.now();
  }
  return getCustomKeysSnapshot();
}

export function parseKeysForProvider(env, provider) {
  const meta = getProviderMeta(provider);
  if (!meta) return [];
  if (provider === 'puter') return [];
  if (meta.bindingKey) return env?.[meta.bindingKey] ? ['binding'] : [];

  const envKeys = (() => {
    const raw = meta.envKey ? env?.[meta.envKey] : null;
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter(Boolean);
    const trimmed = String(raw).trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const arr = JSON.parse(trimmed);
        return Array.isArray(arr) ? arr.filter(Boolean) : [];
      } catch {
        return [];
      }
    }
    return trimmed.split(',').map(s => s.trim()).filter(Boolean);
  })();

  const kvKeys = Array.isArray(customKeysCache[provider]) ? customKeysCache[provider] : [];
  const merged = [...new Set([...kvKeys, ...envKeys])];
  // Hybrid keyless: prefer real keys when configured (per-key rate limits,
  // e.g. Kilo from shared egress IPs), otherwise fall back to keyless use.
  const out = meta.keyless ? (merged.length ? merged : ['keyless']) : merged;
  providerKeyCount.set(provider, out.length);
  return out;
}

export function keySlotId(provider, index) {
  return `${provider}#${index}`;
}

export function isKeyOnCooldown(provider, index) {
  const id = keySlotId(provider, index);
  const entry = cooldowns.get(id);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    cooldowns.delete(id);
    return false;
  }
  return true;
}

export function markKeyResult(provider, index, { ok, status, error, latencyMs, retryAfterSec, skipCooldown = false, totalKeys = null, env = null }) {
  const s = stats.get(provider) || { ok: 0, fail: 0, lastStatus: null, lastError: null, lastLatencyMs: null };
  if (ok) {
    s.ok += 1;
    s.lastStatus = status || 200;
    s.lastError = null;
    s.lastLatencyMs = latencyMs ?? s.lastLatencyMs;
    stats.set(provider, s);
    cooldowns.delete(keySlotId(provider, index));
    setProviderSubscriptionStatus(provider, { status: 'active', code: 200 });
    return;
  }

  s.fail += 1;
  s.lastStatus = status || 0;
  s.lastError = error ? String(error).slice(0, 200) : `HTTP ${status}`;
  s.lastLatencyMs = latencyMs ?? s.lastLatencyMs;
  stats.set(provider, s);

  if (skipCooldown) {
    return;
  }
  if (getProviderMeta(provider)?.bindingKey && status !== 429) {
    return;
  }
  // 400/413/404/410/422 are payload/model-level errors, not key-wide outages
  if (status === 400 || status === 413 || status === 404 || status === 410 || status === 422) {
    return;
  }

  const id = keySlotId(provider, index);
  let cooldownMs = 30_000;
  let reason = s.lastError;

  // A TTFB/timeout abort is usually caused by our own short budget on a large
  // payload, not a provider outage — rest the key briefly instead of 30 s so a
  // burst of big-agent requests cannot cool every fast provider out of rotation.
  const isTtfbTimeout = status === 0 && /timeout|abort/i.test(String(error || ''));

  if (status === 402) {
    cooldownMs = 24 * 60 * 60 * 1000;
    reason = '402 Payment/Credits required (demoted)';
  } else if (status === 401 || status === 403) {
    cooldownMs = 60 * 60 * 1000;
    reason = `${status} Unauthorized/Forbidden`;
  } else if (status === 429) {
    cooldownMs = retryAfterSec ? Math.min(retryAfterSec * 1000, 10 * 60 * 1000) : 90_000;
    reason = '429 Rate limited';
  } else if (isTtfbTimeout) {
    cooldownMs = 15_000;
    reason = 'TTFB timeout (short rest)';
  } else if (status >= 500 || status === 0) {
    cooldownMs = status === 503 ? 10_000 : 30_000;
  }

  cooldowns.set(id, { until: Date.now() + cooldownMs, reason, status });
  if (status === 402 || status === 401 || status === 403) {
    // Only mark the whole provider unsubscribed when ALL configured key slots
    // are blocked with 401/402/403 — a single spent key on a multi-key provider
    // must never lock out healthy sibling keys.
    const knownCount = Number(totalKeys)
      || (env ? parseKeysForProvider(env, provider).length : 0)
      || providerKeyCount.get(provider)
      || 1;
    let hasHealthySibling = false;
    const now = Date.now();
    for (let i = 0; i < knownCount; i++) {
      const c = cooldowns.get(keySlotId(provider, i));
      if (!c || now >= c.until || (c.status !== 401 && c.status !== 402 && c.status !== 403)) {
        hasHealthySibling = true;
        break;
      }
    }
    if (!hasHealthySibling) {
      setProviderSubscriptionStatus(provider, { status: 'unsubscribed', code: status, reason });
    }
  }
}

export function pickAvailableKeys(env, provider, { model = null } = {}) {
  const keys = parseKeysForProvider(env, provider);
  if (!keys.length) return [];

  const start = rrCursor.get(provider) || 0;
  rrCursor.set(provider, (start + 1) % keys.length);

  const ordered = [];
  for (let offset = 0; offset < keys.length; offset++) {
    const idx = (start + offset) % keys.length;
    if (!isKeyOnCooldown(provider, idx) && !isSlotResting(provider, idx) && (!model || !isModelSlotExhausted(provider, model, idx))) {
      ordered.push({ index: idx, key: keys[idx], reqToday: getSlotReqToday(provider, idx) });
    }
  }
  // Spread load evenly by preferring least-used keys today
  ordered.sort((a, b) => a.reqToday - b.reqToday);
  return ordered;
}

export function getDynamicCatalog() {
  return dynamicCatalog;
}

export function setDynamicCatalog(next) {
  dynamicCatalog = next;
}

export function getSessionPin(sessionKey) {
  if (!sessionKey) return null;
  const entry = sessionPins.get(sessionKey);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    sessionPins.delete(sessionKey);
    return null;
  }
  return entry;
}

export function setSessionPin(sessionKey, provider, model, slotIndex) {
  if (!sessionKey) return;
  if (sessionPins.size > 500) {
    const firstKey = sessionPins.keys().next().value;
    if (firstKey) sessionPins.delete(firstKey);
  }
  sessionPins.set(sessionKey, {
    provider,
    model,
    slotIndex,
    expiresAt: Date.now() + 20 * 60 * 1000
  });
}

export function clearSessionPin(sessionKey) {
  if (sessionKey) sessionPins.delete(sessionKey);
}

export function recordModelPerf(provider, model, { ok, latencyMs, completionTokens }) {
  const k = `${provider}::${model}`;
  const prev = modelPerf.get(k) || { samples: 0, ewmaLatencyMs: 600, ewmaSuccess: 1, ewmaTokens: 0 };
  const alpha = 0.35;
  const nextSamples = prev.samples + 1;
  perfTotalSamples += 1;
  const nextSuccess = (1 - alpha) * prev.ewmaSuccess + alpha * (ok ? 1 : 0);
  const nextLat = ok && latencyMs > 0
    ? (prev.samples === 0 ? latencyMs : (1 - alpha) * prev.ewmaLatencyMs + alpha * latencyMs)
    : prev.ewmaLatencyMs;
  // Expected output length per model (TokenSpend, arXiv:2612.09187): on a
  // free-tier gateway every completion token is quota burned, so the router
  // scores success probability against expected token spend, not just latency.
  const ct = Number(completionTokens) || 0;
  const nextTokens = ok && ct > 0
    ? (prev.samples === 0 || !prev.ewmaTokens ? ct : (1 - alpha) * (prev.ewmaTokens || 0) + alpha * ct)
    : (prev.ewmaTokens || 0);
  modelPerf.set(k, {
    samples: nextSamples,
    ewmaLatencyMs: Math.round(nextLat),
    ewmaSuccess: Number(nextSuccess.toFixed(3)),
    ewmaTokens: Math.round(nextTokens),
    lastAt: Date.now()
  });
}

export function getModelPerfScore(provider, model, routingMode = 'adaptive') {
  const p = modelPerf.get(`${provider}::${model}`);
  if (!p || p.samples === 0) return null;
  const lat = Math.min(p.ewmaLatencyMs, 15000);
  // UCB exploration bonus (bandit LLM routing — Ballad, arXiv:2611.17241;
  // RouteLLM, arXiv:2406.18665): under-sampled models get a decaying bonus so
  // the router keeps probing alternatives instead of locking onto whichever
  // model won early. The bonus shrinks as samples grow relative to total traffic.
  const total = Math.max(perfTotalSamples, p.samples);
  const ucb = Math.sqrt(Math.log(total + 2) / Math.max(1, p.samples));
  if (routingMode === 'fastest') {
    return p.ewmaSuccess * 400 - lat / 5 + ucb * 18;
  }
  if (routingMode === 'resilient') {
    return p.ewmaSuccess * 2000 - lat / 40 + ucb * 30;
  }
  // Higher is better: heavily rewards success rate, gently prefers faster
  // models, explores under-sampled ones, and prices in expected token burn
  // (max ~40 points at 8k output tokens — a tiebreaker, never a demotion of a
  // proven model).
  const tokenPenalty = Math.min(p.ewmaTokens || 0, 8000) / 200;
  return p.ewmaSuccess * 1000 - lat / 20 + ucb * 45 - tokenPenalty;
}

export function recordTelemetry(env, ctx, { group = 'unknown', ok, cacheHit = false, latencyMs = 0, usage = null }) {
  telemetry.totalRequests += 1;
  if (ok) telemetry.ok += 1;
  else telemetry.fail += 1;
  if (cacheHit) telemetry.cacheHits += 1;
  const pt = usage?.prompt_tokens || usage?.input_tokens || 0;
  const ct = usage?.completion_tokens || usage?.output_tokens || 0;
  telemetry.promptTokens += pt;
  telemetry.completionTokens += ct;

  const g = telemetry.byGroup[group] || { requests: 0, ok: 0, fail: 0, cacheHits: 0, avgLatencyMs: 0 };
  g.requests += 1;
  if (ok) g.ok += 1;
  else g.fail += 1;
  if (cacheHit) g.cacheHits += 1;
  if (latencyMs > 0) {
    g.avgLatencyMs = g.avgLatencyMs === 0 ? latencyMs : Math.round(g.avgLatencyMs * 0.7 + latencyMs * 0.3);
  }
  telemetry.byGroup[group] = g;

  // PHASE 9: coalesced write with a 2-minute interval and duplicate detection.
  if (env?.GATEWAY_KV && Date.now() - lastTelemetryFlushAt > 120_000) {
    lastTelemetryFlushAt = Date.now();
    kvWriteMaybe(env, 'telemetry:v1', telemetry);
  }
}

export function recordDebugLog(entry, env = null) {
  const level = entry?.level || (entry?.ok === false || (entry?.status && entry.status >= 400) ? 'error' : 'info');
  const item = {
    id: entry?.id || `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ts: entry?.ts || new Date().toISOString(),
    level: ['info', 'warn', 'error'].includes(level) ? level : 'info',
    source: String(entry?.source || 'edge').slice(0, 24),
    group: String(entry?.group || '-').slice(0, 32),
    provider: String(entry?.provider || '-').slice(0, 32),
    model: String(entry?.model || '-').slice(0, 80),
    status: entry?.status ?? null,
    latencyMs: entry?.latencyMs ?? null,
    requestId: entry?.requestId || null,
    message: String(entry?.message || (entry?.ok === false ? 'Request failed' : 'OK')).slice(0, 240),
    detail: entry?.detail ? String(entry.detail).slice(0, 400) : null
  };
  debugLogsRing.unshift(item);
  // Keep recent errors pinned so noisy info entries cannot evict real failures
  if (debugLogsRing.length > 80) {
    const errors = debugLogsRing.filter(x => x.level === 'error' || x.level === 'warn').slice(0, 40);
    const infos = debugLogsRing.filter(x => x.level !== 'error' && x.level !== 'warn').slice(0, 80 - errors.length);
    debugLogsRing.length = 0;
    debugLogsRing.push(...[...errors, ...infos].sort((a, b) => Date.parse(b.ts || 0) - Date.parse(a.ts || 0)));
  }

  if (item.level === 'error' || item.level === 'warn') {
    try { console.log(JSON.stringify({ event: 'gateway_log', ...item })); } catch {}
  }

  // Dual-write into D1 gw_logs when bound (persistent, queryable, no 50-slot cap)
  if (hasD1(env)) {
    insertGatewayLog(env, item).catch(() => {});
  }

  if (env?.GATEWAY_KV && (item.level === 'error' || Date.now() - lastLogsFlushAt > 120_000)) {
    if (Date.now() - lastLogsFlushAt > 60_000) {
      lastLogsFlushAt = Date.now();
      kvWriteMaybe(env, 'logs:v1', debugLogsRing.slice(0, 50));
    }
  }
  return item;
}

export async function persistTelemetryAndLogsNow(env) {
  if (!env?.GATEWAY_KV) return { ok: false, reason: 'no_kv' };
  lastTelemetryFlushAt = Date.now();
  lastLogsFlushAt = Date.now();
  await Promise.all([
    env.GATEWAY_KV.put('telemetry:v1', JSON.stringify(telemetry)),
    env.GATEWAY_KV.put('logs:v1', JSON.stringify(debugLogsRing.slice(0, 50)))
  ]);
  return { ok: true, logsCount: debugLogsRing.length };
}

export function getFilteredDebugLogs({ level = '', source = '', q = '', limit = 60, extraLogs = [] } = {}) {
  const merged = [...debugLogsRing, ...(Array.isArray(extraLogs) ? extraLogs : [])]
    .sort((a, b) => String(b?.ts || '').localeCompare(String(a?.ts || '')));
  const lvl = String(level || '').toLowerCase().trim();
  const src = String(source || '').toLowerCase().trim();
  const search = String(q || '').toLowerCase().trim();
  return merged
    .filter(item => {
      if (lvl && lvl !== 'all' && String(item.level || '').toLowerCase() !== lvl) return false;
      if (src && src !== 'all' && String(item.source || '').toLowerCase() !== src) return false;
      if (search) {
        const hay = `${item.source} ${item.group} ${item.provider} ${item.model} ${item.message} ${item.detail || ''} ${item.status || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    })
    .slice(0, Math.min(120, Math.max(1, Number(limit) || 60)));
}

export function getUnifiedTelemetryReport(env, opts = {}) {
  const snap = getStatusSnapshot(env);
  const total = Number(telemetry.totalRequests || 0);
  const successRate = total > 0 ? Number(((telemetry.ok / total) * 100).toFixed(1)) : 100;
  const cacheHitRate = total > 0 ? Number(((telemetry.cacheHits / total) * 100).toFixed(1)) : 0;

  const activeCooldowns = [];
  for (const [provId, prov] of Object.entries(snap.providers || {})) {
    for (const c of prov.cooldowns || []) {
      activeCooldowns.push({ provider: provId, ...c });
    }
  }

  return {
    ok: true,
    now: new Date().toISOString(),
    isolateUptimeSec: Math.round((Date.now() - gatewayBootTs) / 1000),
    telemetry: {
      ...telemetry,
      successRate,
      cacheHitRate
    },
    quota: snap.quota,
    renderBridge: snap.renderBridge,
    renderMetrics: opts.renderTelemetry || null,
    evolution: snap.evolution,
    activeStickySessions: snap.activeStickySessions,
    activeCooldowns,
    deadModelsCount: snap.autoUpdate?.deadModels?.length || 0,
    schedulesCount: Object.keys(schedulesStore).length,
    anomaliesCount: anomalyState.anomalies?.length || 0,
    anomalies: (anomalyState.anomalies || []).slice(-10),
    modelLeaderboard: snap.modelLeaderboard,
    recentLogs: snap.recentLogs,
    debugLogs: getFilteredDebugLogs({
      level: opts.level,
      source: opts.source,
      q: opts.q,
      limit: opts.limit || 60,
      extraLogs: opts.renderLogs || []
    })
  };
}

export function recordAuditLog(entry, env = null) {
  const row = { ts: new Date().toISOString(), ...entry };
  recentLogs.unshift(row);
  if (recentLogs.length > 25) recentLogs.length = 25;
  recordDebugLog({
    ...entry,
    ts: row.ts,
    source: entry?.source || 'edge',
    level: entry?.ok === false || (entry?.status && entry.status >= 400) ? 'error' : 'info',
    message: entry?.message || (entry?.ok === false
      ? `${entry?.group || 'chat'} failed (${entry?.status || 'err'})`
      : `${entry?.group || 'chat'} ${entry?.sticky ? '[sticky] ' : ''}-> ${entry?.provider || '-'}/${entry?.model || '-'}`)
  }, env);
}

// PHASE 6 (Option D): Security audit logging
export function recordSecurityAudit(entry) {
  securityAuditLog.unshift({
    ts: new Date().toISOString(),
    ip: entry.ip || 'unknown',
    action: entry.action || 'unknown',
    endpoint: entry.endpoint || '',
    token: entry.token ? entry.token.slice(0, 8) + '...' : 'none',
    details: entry.details || {},
    severity: entry.severity || 'info'
  });
  if (securityAuditLog.length > 100) securityAuditLog.length = 100;
}

export function getSecurityAuditLog(limit = 50) {
  return securityAuditLog.slice(0, limit);
}

// PHASE 6 (Option D): Anomaly detection
export function trackRequestForAnomaly(ip, endpoint, ok) {
  const minute = Math.floor(Date.now() / 60_000);
  const minuteKey = String(minute);

  // Track request counts per minute
  if (!anomalyState.requestCounts[minuteKey]) anomalyState.requestCounts[minuteKey] = 0;
  anomalyState.requestCounts[minuteKey]++;

  // Track error counts per minute
  if (!ok) {
    if (!anomalyState.errorCounts[minuteKey]) anomalyState.errorCounts[minuteKey] = 0;
    anomalyState.errorCounts[minuteKey]++;
  }

  // Track per-IP
  if (!anomalyState.ipTracking[ip]) {
    anomalyState.ipTracking[ip] = { requests: [], lastSeen: Date.now() };
  }
  const ipData = anomalyState.ipTracking[ip];
  ipData.requests.push(minute);
  ipData.lastSeen = Date.now();
  // Keep last 60 minutes of requests per IP
  ipData.requests = ipData.requests.filter(m => m > minute - 60);

  // Clean up old minute data (keep last 120 minutes)
  const cutoff = minute - 120;
  for (const key of Object.keys(anomalyState.requestCounts)) {
    if (Number(key) < cutoff) {
      delete anomalyState.requestCounts[key];
      delete anomalyState.errorCounts[key];
    }
  }

  // Clean up stale IP tracking (older than 1 hour)
  for (const [ipKey, data] of Object.entries(anomalyState.ipTracking)) {
    if (Date.now() - data.lastSeen > 3600_000) {
      delete anomalyState.ipTracking[ipKey];
    }
  }

  // Detect anomalies
  const anomalies = [];

  // 1. Request spike: > 100 requests in a minute
  if (anomalyState.requestCounts[minuteKey] > 100) {
    anomalies.push({
      type: 'request_spike',
      severity: 'warning',
      message: `Request spike detected: ${anomalyState.requestCounts[minuteKey]} requests in minute ${minuteKey}`,
      minute: minuteKey,
      count: anomalyState.requestCounts[minuteKey]
    });
  }

  // 2. Error rate spike: > 50% errors in a minute with > 10 requests
  const reqCount = anomalyState.requestCounts[minuteKey] || 0;
  const errCount = anomalyState.errorCounts[minuteKey] || 0;
  if (reqCount > 10 && errCount / reqCount > 0.5) {
    anomalies.push({
      type: 'error_rate_spike',
      severity: 'critical',
      message: `High error rate: ${errCount}/${reqCount} requests failed (${Math.round(errCount/reqCount*100)}%)`,
      minute: minuteKey,
      errorRate: Math.round(errCount / reqCount * 100)
    });
  }

  // 3. IP flood: > 60 requests from same IP in a minute
  if (ipData.requests.filter(m => m === minute).length > 60) {
    anomalies.push({
      type: 'ip_flood',
      severity: 'warning',
      message: `IP flood detected: ${ip} made ${ipData.requests.filter(m => m === minute).length} requests this minute`,
      ip,
      count: ipData.requests.filter(m => m === minute).length
    });
  }

  // Store anomalies
  for (const a of anomalies) {
    anomalyState.anomalies.unshift({ ts: new Date().toISOString(), ...a });
  }
  if (anomalyState.anomalies.length > 50) anomalyState.anomalies.length = 50;

  return anomalies;
}

export function getAnomalyReport() {
  const minute = Math.floor(Date.now() / 60_000);
  const minuteKey = String(minute);
  return {
    currentMinute: minuteKey,
    requestsThisMinute: anomalyState.requestCounts[minuteKey] || 0,
    errorsThisMinute: anomalyState.errorCounts[minuteKey] || 0,
    errorRate: (anomalyState.requestCounts[minuteKey] || 0) > 0
      ? Math.round(((anomalyState.errorCounts[minuteKey] || 0) / (anomalyState.requestCounts[minuteKey] || 1)) * 100)
      : 0,
    trackedIPs: Object.keys(anomalyState.ipTracking).length,
    recentAnomalies: anomalyState.anomalies.slice(0, 10)
  };
}

// PHASE 6 (Option E): A/B test management
export function createABTest(testId, config) {
  abTestConfig.tests[testId] = {
    id: testId,
    group: config.group || 'assistant',
    variants: config.variants || [],
    startedAt: new Date().toISOString(),
    active: true,
    metrics: {}
  };
  for (const v of abTestConfig.tests[testId].variants) {
    abTestConfig.tests[testId].metrics[v.id || v.model] = {
      requests: 0, successes: 0, failures: 0, totalLatency: 0, avgLatency: 0
    };
  }
  return abTestConfig.tests[testId];
}

export function getABTest(testId) {
  return abTestConfig.tests[testId] || null;
}

export function listABTests() {
  return Object.values(abTestConfig.tests);
}

export function selectABVariant(testId) {
  const test = abTestConfig.tests[testId];
  if (!test || !test.active || !test.variants.length) return null;
  // Weighted random selection
  const totalWeight = test.variants.reduce((sum, v) => sum + (v.weight || 1), 0);
  let random = Math.random() * totalWeight;
  for (const variant of test.variants) {
    random -= (variant.weight || 1);
    if (random <= 0) return variant;
  }
  return test.variants[test.variants.length - 1];
}

export function recordABResult(testId, variantId, { ok, latencyMs }) {
  const test = abTestConfig.tests[testId];
  if (!test) return;
  const metrics = test.metrics[variantId];
  if (!metrics) return;
  metrics.requests++;
  if (ok) metrics.successes++;
  else metrics.failures++;
  metrics.totalLatency += latencyMs || 0;
  metrics.avgLatency = metrics.requests > 0 ? Math.round(metrics.totalLatency / metrics.requests) : 0;
  metrics.successRate = metrics.requests > 0 ? Number((metrics.successes / metrics.requests * 100).toFixed(1)) : 0;
}

export function getABTestResults(testId) {
  const test = abTestConfig.tests[testId];
  if (!test) return null;
  const results = Object.entries(test.metrics).map(([variantId, m]) => ({
    variant: variantId,
    ...m,
    score: m.requests > 0 ? (m.successRate * 10 - Math.min(m.avgLatency, 10000) / 1000) : 0
  }));
  results.sort((a, b) => b.score - a.score);
  return { test, results, winner: results[0]?.variant || null };
}

export function stopABTest(testId) {
  const test = abTestConfig.tests[testId];
  if (test) test.active = false;
  return test;
}

export async function verifyClientToken(candidate, env) {
  const master = env?.GATEWAY_TOKEN;
  if (!master || !candidate) return { ok: false };
  if (constantTimeStrEq(candidate, master)) {
    return { ok: true, isAdmin: true, id: 'master', label: 'Master Token', allowedGroups: null, profileId: null };
  }

  const findMatch = () => {
    for (const [tokKey, meta] of Object.entries(virtualTokens)) {
      if (constantTimeStrEq(candidate, tokKey)) return meta;
    }
    return null;
  };

  let matched = findMatch();
  // Newly created virtual tokens in another CF isolate may not yet be in this isolate's 5-min cache
  if (!matched && candidate.startsWith('gw_v1_') && env?.GATEWAY_KV) {
    try {
      noteKvRead(1);
      const kvTok = await env.GATEWAY_KV.get('tokens:v1', 'json');
      if (kvTok && typeof kvTok === 'object') {
        virtualTokens = { ...virtualTokens, ...kvTok };
        matched = findMatch();
      }
    } catch {}
  }
  if (!matched || matched.revoked) return { ok: false };

  const rpm = Number(matched.rpmLimit || 60);
  if (rpm > 0) {
    // Prefer atomic cross-isolate D1 rate limiting when SOUL_DB is bound
    if (hasD1(env)) {
      const rl = await checkD1RateLimit(env, `tok:${matched.id}`, rpm);
      if (!rl.degraded) {
        if (!rl.ok) return { ok: false, rateLimited: true, rpm };
        return { ok: true, isAdmin: false, id: matched.id, label: matched.label, allowedGroups: matched.allowedGroups || null, profileId: matched.profileId || null };
      }
    }
    const now = Date.now();
    const b = tokenRateBuckets.get(matched.id) || { windowStart: now, count: 0 };
    if (now - b.windowStart > 60_000) {
      b.windowStart = now;
      b.count = 0;
    }
    b.count += 1;
    tokenRateBuckets.set(matched.id, b);
    if (b.count > rpm) {
      return { ok: false, rateLimited: true, rpm };
    }
  }

  return {
    ok: true,
    isAdmin: false,
    id: matched.id,
    label: matched.label,
    allowedGroups: Array.isArray(matched.allowedGroups) && matched.allowedGroups.length ? matched.allowedGroups : null,
    profileId: matched.profileId || null
  };
}


export function listVirtualTokens() {
  return Object.entries(virtualTokens).map(([tok, meta]) => ({
    id: meta.id,
    prefix: tok.slice(0, 12) + "...",
    label: meta.label,
    allowedGroups: meta.allowedGroups || ["all"],
    rpmLimit: meta.rpmLimit || 60,
    createdAt: meta.createdAt,
    rpmLimit: meta.rpmLimit || 60,
    createdAt: meta.createdAt,
    profileId: meta.profileId || null,
    revoked: Boolean(meta.revoked)
  }));
}

export async function createVirtualToken(env, { label = 'Client Key', allowedGroups = [], rpmLimit = 60, profileId = null }) {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  const token = 'gw_v1_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  const id = 'vt_' + token.slice(6, 14);
  virtualTokens[token] = {
    id,
    label: String(label || 'Client Key').slice(0, 50),
    allowedGroups: Array.isArray(allowedGroups) ? allowedGroups.filter(Boolean) : [],
    rpmLimit: Math.max(1, Number(rpmLimit) || 60),
    profileId: profileId ? String(profileId).trim().toLowerCase().slice(0, 64) : null,
    createdAt: new Date().toISOString(),
    revoked: false
  };
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('tokens:v1', JSON.stringify(virtualTokens));
    kvLoadedAt = Date.now();
  }
  return { id, token, ...virtualTokens[token] };
}

export async function revokeVirtualToken(env, id) {
  let found = false;
  for (const [tok, meta] of Object.entries(virtualTokens)) {
    if (meta.id === id) {
      delete virtualTokens[tok];
      found = true;
    }
  }
  if (found && env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('tokens:v1', JSON.stringify(virtualTokens));
    kvLoadedAt = Date.now();
  }
  return found;
}

export function shouldAutoSyncCatalog() {
  if (!dynamicCatalog.syncedAt) return true;
  const ageMs = Date.now() - Date.parse(dynamicCatalog.syncedAt);
  return !Number.isFinite(ageMs) || ageMs > 6 * 60 * 60 * 1000;
}

export function getStatusSnapshot(env) {
  const allMeta = getAllProvidersMeta();
  const providers = {};
  for (const [provider, meta] of Object.entries(allMeta)) {
    if (provider === 'puter') continue;
    const keys = parseKeysForProvider(env, provider);
    const activeSlots = keys.filter((_, i) => !isKeyOnCooldown(provider, i)).length;
    const activeCooldowns = [];
    keys.forEach((_, i) => {
      const c = cooldowns.get(keySlotId(provider, i));
      if (c && Date.now() < c.until) {
        activeCooldowns.push({
          slot: i,
          status: c.status,
          reason: c.reason,
          retryInSec: Math.ceil((c.until - Date.now()) / 1000)
        });
      }
    });
    const st = stats.get(provider) || { ok: 0, fail: 0, lastStatus: null, lastError: null, lastLatencyMs: null };
    const sub = getProviderSubscriptionStatus(provider);
    providers[provider] = {
      label: meta.label,
      protocol: meta.protocol,
      baseUrl: meta.baseUrl || null,
      custom: Boolean(meta.custom),
      keyless: Boolean(meta.keyless),
      binding: Boolean(meta.bindingKey),
      visibleAsFree: isProviderVisibleAsFree(env, provider),
      subscriptionStatus: sub?.status || (keys.length ? 'active' : 'no_keys'),
      subscriptionReason: sub?.reason || null,
      totalKeys: keys.length,
      availableKeys: activeSlots,
      kvKeysCount: (customKeysCache[provider] || []).length,
      liveCatalogModels: (dynamicCatalog.liveProviderModels?.[provider] || []).length,
      cooldowns: activeCooldowns,
      ...st
    };
  }

  const activeDeadModels = [];
  const now = Date.now();
  for (const [k, v] of deadModels.entries()) {
    if (v.until > now) activeDeadModels.push({ model: k, status: v.status, reason: v.reason });
  }

  const perfSummary = [];
  for (const [k, v] of modelPerf.entries()) {
    perfSummary.push({ target: k, ...v });
  }
  perfSummary.sort((a, b) => (b.ewmaSuccess * 1000 - b.ewmaLatencyMs / 20) - (a.ewmaSuccess * 1000 - a.ewmaLatencyMs / 20));

  return {
    now: new Date().toISOString(),
    principle: FREE_ONLY_PRINCIPLE,
    bindings: {
      workersAI: Boolean(env?.AI),
      kvState: Boolean(env?.GATEWAY_KV)
    },
    customProviders: getCustomProvidersSnapshot(),
    freeScan: getFreeScanReport(),
    serverManager: getServerManagerConfig(),
    renderBridge: getRenderBridgeStatus(env),
    evolution: {
      epoch: getConfigEpoch(),
      dynamicVerifiedCount: evolutionState.dynamicVerifiedTools.length,
      quarantinedCount: evolutionState.quarantinedToolModels.length,
      pendingProposals: evolutionState.staging.filter(p => p.status === 'pending').length,
      lastEvolvedAt: evolutionState.lastEvolvedAt
    },
    telemetry,
    quota: getQuotaSnapshot(),
    activeStickySessions: sessionPins.size,
    virtualTokenCount: Object.keys(virtualTokens).length,
    recentLogs: (recentLogs.length ? recentLogs : debugLogsRing).slice(0, 20),
    modelLeaderboard: perfSummary.slice(0, 20),
    autoUpdate: {
      syncedAt: dynamicCatalog.syncedAt,
      sources: dynamicCatalog.sources,
      changes: dynamicCatalog.changes || { added: [], pruned: [] },
      deadModels: activeDeadModels,
      groupDiscoveryCounts: {
        assistant: dynamicCatalog.discoveredByGroup?.assistant?.length || 0,
        agent: dynamicCatalog.discoveredByGroup?.agent?.length || 0,
        coding: dynamicCatalog.discoveredByGroup?.coding?.length || 0,
        text: dynamicCatalog.discoveredByGroup?.text?.length || 0,
        pics: dynamicCatalog.discoveredByGroup?.pics?.length || 0
      },
      counts: {
        openrouterFree: dynamicCatalog.discoveredFreeModels.openrouter.length,
        xkiroFree: dynamicCatalog.discoveredFreeModels.xkiro.length,
        github: dynamicCatalog.discoveredFreeModels.github.length
      }
    },
    providers
  };
}

export function beatSubsystem(name, { ok = true, latencyMs = null, error = null } = {}) {
  const hb = subsystemHeartbeats[name];
  if (!hb) return null;
  hb.lastBeatAt = new Date().toISOString();
  if (latencyMs != null) hb.lastLatencyMs = latencyMs;
  if (ok) {
    hb.consecutiveErrors = 0;
    hb.status = 'healthy';
    hb.quarantinedUntil = 0;
    hb.isolatedReason = null;
    return hb;
  }
  hb.consecutiveErrors = (hb.consecutiveErrors || 0) + 1;
  hb.totalErrors = (hb.totalErrors || 0) + 1;
  hb.isolatedReason = error ? String(error).slice(0, 140) : 'consecutive_errors';
  // Core chat_router never locks out users completely; enters degraded resilient mode instead
  if (name === 'chat_router') {
    hb.status = hb.consecutiveErrors >= 3 ? 'degraded' : 'healthy';
  } else if (hb.consecutiveErrors >= 3) {
    hb.status = 'isolated';
    hb.quarantinedUntil = Date.now() + 120_000;
  } else {
    hb.status = 'degraded';
  }
  return hb;
}

export function isSubsystemIsolated(name) {
  const hb = subsystemHeartbeats[name];
  if (!hb || name === 'chat_router') return false;
  if (hb.status === 'isolated' && hb.quarantinedUntil > Date.now()) return true;
  if (hb.status === 'isolated' && hb.quarantinedUntil <= Date.now()) {
    // Half-open recovery
    hb.status = 'degraded';
    hb.quarantinedUntil = 0;
  }
  return false;
}

export function getSubsystemsSnapshot() {
  const out = {};
  const now = Date.now();
  for (const [k, v] of Object.entries(subsystemHeartbeats)) {
    const isolatedActive = v.status === 'isolated' && v.quarantinedUntil > now;
    out[k] = {
      ...v,
      status: v.status === 'isolated' && !isolatedActive ? 'recovering' : v.status,
      quarantineRemainingSec: isolatedActive ? Math.ceil((v.quarantinedUntil - now) / 1000) : 0
    };
  }
  return out;
}

export async function forceReviveSubsystem(env, name = 'all') {
  const targets = name === 'all' ? ISOLATABLE_SUBSYSTEMS : (subsystemHeartbeats[name] ? [name] : []);
  for (const t of targets) {
    subsystemHeartbeats[t] = {
      ...subsystemHeartbeats[t],
      status: 'healthy',
      consecutiveErrors: 0,
      quarantinedUntil: 0,
      isolatedReason: null,
      lastBeatAt: new Date().toISOString()
    };
  }
  await persistWatchdogKV(env, true);
  return getSubsystemsSnapshot();
}

export function getWatchdogStateSnapshot() {
  return {
    ...watchdogState,
    healHistory: [...(watchdogState.healHistory || [])],
    subsystems: getSubsystemsSnapshot()
  };
}

export async function persistWatchdogKV(env, force = false) {
  if (!env?.GATEWAY_KV) return;
  if (!force && Date.now() - lastWatchdogFlushAt < 90_000) return;
  lastWatchdogFlushAt = Date.now();
  try {
    await env.GATEWAY_KV.put('watchdog:v1', JSON.stringify({
      watchdog: watchdogState,
      subsystems: subsystemHeartbeats
    }));
  } catch {}
}

export function createPreHealCheckpoint() {
  watchdogState.preHealCheckpoint = {
    at: new Date().toISOString(),
    epoch: evolutionState.epoch || 1,
    routingMode: serverManagerConfig.routingMode || 'adaptive',
    totalRequests: telemetry.totalRequests || 0,
    fail: telemetry.fail || 0,
    dynamicVerifiedTools: [...evolutionState.dynamicVerifiedTools],
    quarantinedToolModels: [...evolutionState.quarantinedToolModels]
  };
  return watchdogState.preHealCheckpoint;
}

export async function recordWatchdogHealEvent(env, { diagnosis, actions, research, activatedUpgrade }) {
  watchdogState.lastHealAt = new Date().toISOString();
  watchdogState.lastDiagnosis = diagnosis ? String(diagnosis).slice(0, 400) : null;
  if (research) watchdogState.latestResearch = research;
  watchdogState.healHistory.unshift({
    at: watchdogState.lastHealAt,
    diagnosis: watchdogState.lastDiagnosis,
    actions: Array.isArray(actions) ? actions.slice(0, 12) : [],
    activatedUpgrade: activatedUpgrade || null
  });
  if (watchdogState.healHistory.length > 20) watchdogState.healHistory.length = 20;
  await persistWatchdogKV(env, true);
}

export async function checkAndRollbackWatchdogIfWorse(env) {
  const cp = watchdogState.preHealCheckpoint;
  if (!cp) return { rolledBack: false };
  const deltaReq = (telemetry.totalRequests || 0) - (cp.totalRequests || 0);
  const deltaFail = (telemetry.fail || 0) - (cp.fail || 0);
  if (deltaReq < 5) return { rolledBack: false, waitingSamples: true };
  const deltaFailRate = deltaFail / deltaReq;
  const baselineRate = cp.totalRequests > 0 ? (cp.fail / cp.totalRequests) : 0;
  // Auto-rollback if recent error rate exceeds 40% AND jumped > 20% over pre-heal baseline
  if (deltaFailRate > 0.40 && deltaFailRate - baselineRate > 0.20) {
    evolutionState.dynamicVerifiedTools = [...(cp.dynamicVerifiedTools || [])];
    evolutionState.quarantinedToolModels = [...(cp.quarantinedToolModels || [])];
    serverManagerConfig.routingMode = cp.routingMode || 'adaptive';
    watchdogState.autoRollbackCount = (watchdogState.autoRollbackCount || 0) + 1;
    watchdogState.preHealCheckpoint = null;
    await persistEvolutionKV(env);
    await persistWatchdogKV(env, true);
    if (env?.GATEWAY_KV) {
      await env.GATEWAY_KV.put('manager:v1', JSON.stringify(serverManagerConfig)).catch(() => {});
    }
    recordDebugLog({
      source: 'watchdog',
      group: 'rollback',
      level: 'error',
      status: 500,
      message: `Auto-rollback #${watchdogState.autoRollbackCount}: error rate spiked to ${Math.round(deltaFailRate * 100)}% after last heal`
    }, env);
    return { rolledBack: true, deltaFailRate, autoRollbackCount: watchdogState.autoRollbackCount };
  }
  return { rolledBack: false, deltaFailRate };
}

export function markCodingTraffic() {
  lastCodingTrafficAt = Date.now();
}

export function isCodingLaneHot(windowMs = 90_000) {
  return lastCodingTrafficAt > 0 && (Date.now() - lastCodingTrafficAt) < windowMs;
}

export async function ensureSoulTables(env) {
  if (!env?.SOUL_DB || soulTablesReady) return Boolean(env?.SOUL_DB);
  try {
    await env.SOUL_DB.batch([
      env.SOUL_DB.prepare('CREATE TABLE IF NOT EXISTS soul_plans (id TEXT PRIMARY KEY, title TEXT, goal TEXT, status TEXT, skill_id TEXT, plan_json TEXT, created_at TEXT, updated_at TEXT)'),
      env.SOUL_DB.prepare('CREATE TABLE IF NOT EXISTS soul_audit (id TEXT PRIMARY KEY, plan_id TEXT, step_id TEXT, actor TEXT, action TEXT, risk_level INTEGER, ok INTEGER, evidence TEXT, created_at TEXT)'),
      env.SOUL_DB.prepare('CREATE TABLE IF NOT EXISTS soul_devices (id TEXT PRIMARY KEY, alias TEXT, transport TEXT, platform TEXT, capabilities_json TEXT, permissions_json TEXT, status TEXT, last_seen_at TEXT)'),
      env.SOUL_DB.prepare('CREATE TABLE IF NOT EXISTS soul_bridge_cmds (id TEXT PRIMARY KEY, bridge_id TEXT, device_id TEXT, command TEXT, status TEXT, cmd_json TEXT, created_at TEXT, updated_at TEXT)')
    ]);
    soulTablesReady = true;
    return true;
  } catch {
    return false;
  }
}

async function persistSoulKV(env) {
  if (!env?.GATEWAY_KV) return;
  const entries = Object.values(soulPlansMap)
    .sort((a, b) => Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0))
    .slice(0, 30);
  const trimmed = {};
  for (const p of entries) trimmed[p.id] = p;
  soulPlansMap = trimmed;
  try {
    await env.GATEWAY_KV.put('soul:v1', JSON.stringify({
      policies: soulPolicies,
      plans: soulPlansMap,
      audit: soulAuditRing.slice(0, 80),
      devices: bridgeDevicesMap,
      commands: Object.fromEntries(Object.entries(bridgeCommandsMap).slice(-40))
    }));
  } catch {}
}

export function getSoulPolicyConfig() {
  return {
    ...soulPolicies,
    toolOverrides: { ...(soulPolicies.toolOverrides || {}) },
    skillCaps: { ...(soulPolicies.skillCaps || {}) }
  };
}

export async function saveSoulPolicyConfig(env, next = {}) {
  soulPolicies = {
    ...soulPolicies,
    ...(next.autoApproveLevel1 !== undefined ? { autoApproveLevel1: Boolean(next.autoApproveLevel1) } : {}),
    ...(next.autoApproveLevel2 !== undefined ? { autoApproveLevel2: Boolean(next.autoApproveLevel2) } : {}),
    ...(next.autoApproveLevel3 !== undefined ? { autoApproveLevel3: Boolean(next.autoApproveLevel3) } : {}),
    ...(next.maxStepsPerPlan !== undefined ? { maxStepsPerPlan: Math.min(12, Math.max(1, Number(next.maxStepsPerPlan) || 8)) } : {}),
    ...(next.stepTimeoutMs !== undefined ? { stepTimeoutMs: Math.min(25000, Math.max(2000, Number(next.stepTimeoutMs) || 12000)) } : {}),
    ...(next.toolOverrides && typeof next.toolOverrides === 'object' ? { toolOverrides: next.toolOverrides } : {}),
    ...(next.skillCaps && typeof next.skillCaps === 'object' ? { skillCaps: next.skillCaps } : {})
  };
  await persistSoulKV(env);
  return getSoulPolicyConfig();
}

export async function saveSoulPlan(env, plan) {
  if (!plan?.id) return null;
  plan.updatedAt = new Date().toISOString();
  soulPlansMap[plan.id] = plan;
  if (await ensureSoulTables(env)) {
    await env.SOUL_DB.prepare(
      'INSERT OR REPLACE INTO soul_plans (id, title, goal, status, skill_id, plan_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      plan.id,
      String(plan.title || '').slice(0, 120),
      String(plan.goal || '').slice(0, 1000),
      String(plan.status || 'planned'),
      plan.skillId || null,
      JSON.stringify(plan),
      plan.createdAt || plan.updatedAt,
      plan.updatedAt
    ).run().catch(() => {});
  }
  await persistSoulKV(env);
  return plan;
}

export async function getSoulPlan(env, id) {
  if (soulPlansMap[id]) return soulPlansMap[id];
  if (await ensureSoulTables(env)) {
    const row = await env.SOUL_DB.prepare('SELECT plan_json FROM soul_plans WHERE id = ?').bind(id).first().catch(() => null);
    if (row?.plan_json) {
      try {
        const parsed = JSON.parse(row.plan_json);
        soulPlansMap[id] = parsed;
        return parsed;
      } catch {}
    }
  }
  return null;
}

export async function listSoulPlans(env, limit = 20) {
  if (await ensureSoulTables(env)) {
    const rows = await env.SOUL_DB.prepare('SELECT plan_json FROM soul_plans ORDER BY updated_at DESC LIMIT ?').bind(limit).all().catch(() => null);
    if (rows?.results?.length) {
      const list = [];
      for (const r of rows.results) {
        try { list.push(JSON.parse(r.plan_json)); } catch {}
      }
      if (list.length) return list;
    }
  }
  return Object.values(soulPlansMap)
    .sort((a, b) => Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0))
    .slice(0, limit);
}

export async function recordSoulAuditEvent(env, entry) {
  const rec = {
    id: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    planId: entry.planId || null,
    stepId: entry.stepId || null,
    actor: entry.actor || 'soul_engine',
    action: String(entry.action || '').slice(0, 120),
    riskLevel: Number(entry.riskLevel || 1),
    ok: entry.ok !== false,
    evidence: String(entry.evidence || '').slice(0, 400)
  };
  soulAuditRing.unshift(rec);
  if (soulAuditRing.length > 80) soulAuditRing.length = 80;
  if (await ensureSoulTables(env)) {
    await env.SOUL_DB.prepare(
      'INSERT OR REPLACE INTO soul_audit (id, plan_id, step_id, actor, action, risk_level, ok, evidence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      rec.id, rec.planId, rec.stepId, rec.actor, rec.action, rec.riskLevel, rec.ok ? 1 : 0, rec.evidence, rec.createdAt
    ).run().catch(() => {});
  }
  return rec;
}

export async function listSoulAuditEvents(env, limit = 30) {
  if (await ensureSoulTables(env)) {
    const rows = await env.SOUL_DB.prepare('SELECT * FROM soul_audit ORDER BY created_at DESC LIMIT ?').bind(limit).all().catch(() => null);
    if (rows?.results?.length) {
      return rows.results.map(r => ({
        id: r.id,
        planId: r.plan_id,
        stepId: r.step_id,
        actor: r.actor,
        action: r.action,
        riskLevel: r.risk_level,
        ok: Boolean(r.ok),
        evidence: r.evidence,
        createdAt: r.created_at
      }));
    }
  }
  return soulAuditRing.slice(0, limit);
}

// === Phase 4 & 5: Bridge Device Capability Registry & Relay Queue ===

export async function registerBridgeDevice(env, input) {
  const id = String(input?.id || input?.deviceId || '').trim().toLowerCase().replace(/[^a-z0-9_:-]/g, '-');
  if (!id) throw new Error('Valid device id is required');
  const existing = bridgeDevicesMap[id] || {};
  const now = new Date().toISOString();
  const strArr = (v, max = 32) => Array.isArray(v) ? v.map(x => String(x || '').trim()).filter(Boolean).slice(0, max) : [];
  const dev = {
    id,
    bridgeId: String(input.bridgeId || existing.bridgeId || id).slice(0, 64),
    alias: String(input.alias || input.name || existing.alias || id).slice(0, 80),
    platform: ['android', 'desktop', 'wearable', 'iot'].includes(input.platform) ? input.platform : (existing.platform || 'android'),
    transport: ['ble', 'classic', 'lan_wss', 'local', 'hybrid'].includes(input.transport) ? input.transport : (existing.transport || 'ble'),
    addressHash: input.addressHash ? String(input.addressHash).slice(0, 64) : (existing.addressHash || null),
    paired: input.paired !== undefined ? Boolean(input.paired) : (existing.paired ?? true),
    connected: input.connected !== undefined ? Boolean(input.connected) : (existing.connected ?? false),
    batteryPct: input.batteryPct !== undefined ? input.batteryPct : (existing.batteryPct ?? null),
    rssi: input.rssi !== undefined ? input.rssi : (existing.rssi ?? null),
    supportedServices: input.supportedServices !== undefined ? strArr(input.supportedServices, 40) : (existing.supportedServices || []),
    supportedCommands: input.supportedCommands !== undefined ? strArr(input.supportedCommands, 40) : (existing.supportedCommands || ['status']),
    limitations: input.limitations !== undefined ? strArr(input.limitations, 20) : (existing.limitations || []),
    permissions: input.permissions !== undefined ? strArr(input.permissions, 16) : (existing.permissions || ['read']),
    status: input.status || (input.connected ? 'connected' : 'standby'),
    lastSeenAt: now
  };
  bridgeDevicesMap[id] = dev;
  if (await ensureSoulTables(env)) {
    await env.SOUL_DB.prepare(
      'INSERT OR REPLACE INTO soul_devices (id, alias, transport, platform, capabilities_json, permissions_json, status, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      dev.id,
      dev.alias,
      dev.transport,
      dev.platform,
      JSON.stringify(dev),
      JSON.stringify(dev.permissions),
      dev.status,
      now
    ).run().catch(() => {});
  }
  await persistSoulKV(env);
  return dev;
}

export async function listBridgeDevices(env) {
  if (await ensureSoulTables(env)) {
    const rows = await env.SOUL_DB.prepare('SELECT capabilities_json FROM soul_devices ORDER BY last_seen_at DESC LIMIT 60').all().catch(() => null);
    if (rows?.results?.length) {
      const list = [];
      for (const r of rows.results) {
        try {
          const parsed = JSON.parse(r.capabilities_json);
          bridgeDevicesMap[parsed.id] = parsed;
          list.push(parsed);
        } catch {}
      }
      if (list.length) return list;
    }
  }
  return Object.values(bridgeDevicesMap).sort((a, b) => Date.parse(b.lastSeenAt || 0) - Date.parse(a.lastSeenAt || 0));
}

export async function deleteBridgeDevice(env, id) {
  delete bridgeDevicesMap[id];
  if (await ensureSoulTables(env)) {
    await env.SOUL_DB.prepare('DELETE FROM soul_devices WHERE id = ?').bind(id).run().catch(() => {});
  }
  await persistSoulKV(env);
  return true;
}

export async function enqueueBridgeCommand(env, { bridgeId = null, deviceId, command, args = {}, riskLevel = 2 }) {
  const devices = await listBridgeDevices(env);
  const dev = devices.find(d => d.id === deviceId || d.alias.toLowerCase() === String(deviceId || '').toLowerCase());
  if (!dev) {
    throw new Error(`Device "${deviceId}" is not paired in the SOUL Device Capability Registry.`);
  }
  const cmdName = String(command || '').trim();
  if (!dev.supportedCommands?.includes(cmdName) && !dev.supportedCommands?.includes('*')) {
    const lim = dev.limitations?.length ? ` Limitations: ${dev.limitations.join('; ')}` : '';
    throw new Error(`Device "${dev.alias}" (${dev.transport}) does not support command "${cmdName}". Supported: ${(dev.supportedCommands || []).join(', ') || 'none'}.${lim}`);
  }
  const targetBridge = bridgeId || dev.bridgeId || dev.id;
  const now = new Date().toISOString();
  const rec = {
    id: `bcmd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    bridgeId: targetBridge,
    deviceId: dev.id,
    deviceAlias: dev.alias,
    command: cmdName,
    args: args && typeof args === 'object' ? args : {},
    riskLevel: Number(riskLevel || 2),
    status: 'pending',
    ok: null,
    evidence: null,
    error: null,
    createdAt: now,
    updatedAt: now
  };
  bridgeCommandsMap[rec.id] = rec;
  if (await ensureSoulTables(env)) {
    await env.SOUL_DB.prepare(
      'INSERT OR REPLACE INTO soul_bridge_cmds (id, bridge_id, device_id, command, status, cmd_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(rec.id, rec.bridgeId, rec.deviceId, rec.command, rec.status, JSON.stringify(rec), now, now).run().catch(() => {});
  }
  await persistSoulKV(env);
  return rec;
}

export async function pollBridgeCommands(env, bridgeId) {
  const bid = String(bridgeId || '').trim();
  const pending = [];
  if (await ensureSoulTables(env)) {
    const rows = await env.SOUL_DB.prepare(
      'SELECT cmd_json FROM soul_bridge_cmds WHERE bridge_id = ? AND status = ? ORDER BY created_at ASC LIMIT 10'
    ).bind(bid, 'pending').all().catch(() => null);
    for (const r of rows?.results || []) {
      try { pending.push(JSON.parse(r.cmd_json)); } catch {}
    }
  } else {
    for (const c of Object.values(bridgeCommandsMap)) {
      if (c.bridgeId === bid && c.status === 'pending') pending.push(c);
    }
  }
  for (const c of pending) {
    c.status = 'dispatched';
    c.updatedAt = new Date().toISOString();
    bridgeCommandsMap[c.id] = c;
    if (await ensureSoulTables(env)) {
      await env.SOUL_DB.prepare(
        'UPDATE soul_bridge_cmds SET status = ?, cmd_json = ?, updated_at = ? WHERE id = ?'
      ).bind('dispatched', JSON.stringify(c), c.updatedAt, c.id).run().catch(() => {});
    }
  }
  return pending;
}

export async function getBridgeCommand(env, cmdId) {
  if (await ensureSoulTables(env)) {
    const row = await env.SOUL_DB.prepare('SELECT cmd_json FROM soul_bridge_cmds WHERE id = ?').bind(cmdId).first().catch(() => null);
    if (row?.cmd_json) {
      try {
        const parsed = JSON.parse(row.cmd_json);
        bridgeCommandsMap[cmdId] = parsed;
        return parsed;
      } catch {}
    }
  }
  return bridgeDevicesMap && bridgeCommandsMap[cmdId] ? bridgeCommandsMap[cmdId] : null;
}

export async function reportBridgeCommandResult(env, cmdId, { ok, evidence = null, error = null, deviceStateUpdate = null }) {
  const cmd = await getBridgeCommand(env, cmdId);
  if (!cmd) throw new Error(`Bridge command not found: ${cmdId}`);
  cmd.ok = Boolean(ok);
  cmd.status = cmd.ok ? 'verified' : 'failed';
  cmd.evidence = evidence ? String(evidence).slice(0, 600) : null;
  cmd.error = error ? String(error).slice(0, 400) : null;
  cmd.updatedAt = new Date().toISOString();
  bridgeCommandsMap[cmd.id] = cmd;

  if (await ensureSoulTables(env)) {
    await env.SOUL_DB.prepare(
      'UPDATE soul_bridge_cmds SET status = ?, cmd_json = ?, updated_at = ? WHERE id = ?'
    ).bind(cmd.status, JSON.stringify(cmd), cmd.updatedAt, cmd.id).run().catch(() => {});
  }
  if (deviceStateUpdate && typeof deviceStateUpdate === 'object') {
    await registerBridgeDevice(env, { id: cmd.deviceId, ...deviceStateUpdate }).catch(() => {});
  }
  await recordSoulAuditEvent(env, {
    actor: `bridge:${cmd.bridgeId}`,
    action: `device:${cmd.command}`,
    riskLevel: cmd.riskLevel || 2,
    ok: cmd.ok,
    evidence: cmd.evidence || cmd.error || cmd.status
  });
  await persistSoulKV(env);
  return cmd;
}

// PHASE 1: Re-export quota functions for router access
export { getKeyRpmLimit, setKeyRpmLimit, predictKeyExhaustion, getPredictedExhaustions };

// PHASE 2: Re-export analytics functions
export { getUsageAnalytics, getProviderHealthReport, checkExhaustionAlerts, getAlertHistory, recordAnalytics, getAnalyticsHistory };

// PHASE 3: Re-export budget functions
export { setProviderBudget, recordBudgetUsage, getBudgetStatus, shouldDowngradeModel, setGlobalDailyBudget, getBudgetAlerts };
