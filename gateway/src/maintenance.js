/**
 * Maintenance bots — role-bound supervisors for the gateway (Phase 1–3).
 *
 *  - Sentinel (read-only): health, error rate, cooldowns, anomaly rate,
 *    KV backup freshness. Alerts on issues.
 *  - Catalog Guardian (read-only + bounded fix): free-only policy audit —
 *    flags paid candidates (Puter user-pays provider, non-:free OpenRouter
 *    models) anywhere in group routing; auto-disables the puter provider
 *    if paid puter candidates ever reappear in config.
 *  - Router Tuner (proposals only): turns provider stats into pending
 *    optimization proposals. Nothing applies without the apply endpoint
 *    (human approval).
 *  - Supervisor: aggregates bot reports, expires auto-disables after 24h,
 *    and performs the one bounded auto-remediation: disabling a
 *    non-protected provider whose failure rate is extreme.
 *
 * State lives in KV `maintenance:v1`. Bots run from the Worker's scheduled
 * handler (cadence-gated) or on demand via POST /v1/admin/maintenance/run.
 */
import { GROUPS, FREE_ONLY_PRINCIPLE, isFreeOnlyBlockedCandidate } from './config.js';
import {
  getStatusSnapshot,
  getServerManagerConfig,
  updateServerManagerConfig,
  getAnomalyReport,
  getSecurityAuditLog,
  getDynamicCatalog,
  getProviderSubscriptionStatus
} from './state.js';
import { emitAlert } from './alerts.js';

const KV_KEY = 'maintenance:v1';
// Providers that must never be auto-disabled (backbone of the free routing).
const PROTECTED_PROVIDERS = new Set(['groq', 'gemini', 'openrouter', 'workers_ai', 'nvidia', 'cohere', 'mistral', 'github', 'freemodel', 'xkiro', 'pollinations_text']);
const AUTO_DISABLE_TTL_MS = 24 * 60 * 60 * 1000;

export const BOT_CADENCE_MS = {
  sentinel: 9 * 60 * 1000,        // effectively every cron tick
  catalog: 55 * 60 * 1000,        // hourly
  tuner: 23 * 60 * 60 * 1000,     // daily
  supervisor: 55 * 60 * 1000      // hourly roll-up
};

let mState = defaultState();
let maintLoadedAt = 0;
// True when in-memory state has changes not yet persisted (e.g. KV write
// quota exhausted). Hydration must never clobber dirty state with stale KV.
let maintDirty = false;

function defaultState() {
  return { bots: {}, proposals: [], actions: [], autoDisabled: {} };
}

export async function hydrateMaintenance(env) {
  if (!env?.GATEWAY_KV) return;
  if (maintDirty) return;
  if (Date.now() - maintLoadedAt < 60_000) return;
  try {
    const raw = await env.GATEWAY_KV.get(KV_KEY, 'json');
    if (raw && typeof raw === 'object') {
      mState = { ...defaultState(), ...raw, bots: raw.bots || {}, proposals: Array.isArray(raw.proposals) ? raw.proposals : [], actions: Array.isArray(raw.actions) ? raw.actions : [], autoDisabled: raw.autoDisabled || {} };
    }
    maintLoadedAt = Date.now();
  } catch {}
}

async function persistMaintenance(env) {
  if (!env?.GATEWAY_KV) return;
  try {
    await env.GATEWAY_KV.put(KV_KEY, JSON.stringify(mState));
    maintLoadedAt = Date.now();
    maintDirty = false;
  } catch {
    maintLoadedAt = Date.now(); // throttle retries; maintDirty stays true
  }
}

function recordAction(env, action, details = {}) {
  mState.actions.unshift({ at: new Date().toISOString(), action, ...details });
  if (mState.actions.length > 100) mState.actions.length = 100;
}

function addProposal(kind, params, reason) {
  const key = `${kind}:${JSON.stringify(params)}`;
  const existing = mState.proposals.find(p => p.status === 'pending' && `${p.kind}:${JSON.stringify(p.params)}` === key);
  if (existing) return existing;
  const proposal = {
    id: `prop_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`,
    kind,
    params,
    reason,
    status: 'pending',
    createdAt: new Date().toISOString()
  };
  mState.proposals.unshift(proposal);
  if (mState.proposals.length > 50) mState.proposals.length = 50;
  return proposal;
}

function isPaidCandidate(c) {
  if (!c) return false;
  if (isFreeOnlyBlockedCandidate(c.provider, c.model)) return true;
  if (getProviderSubscriptionStatus(c.provider)?.status === 'unsubscribed') return true;
  return false;
}

async function runSentinelBot(env, ctx) {
  const snap = getStatusSnapshot(env);
  const t = snap.telemetry || {};
  const total = t.totalRequests || 0;
  const fail = t.fail || 0;
  const errorRate = total > 0 ? fail / total : 0;

  const cooldownProviders = Object.entries(snap.providers || {})
    .filter(([, p]) => (p.cooldowns || []).length > 0)
    .map(([name, p]) => ({
      provider: name,
      slots: p.cooldowns.length,
      maxRetrySec: Math.max(0, ...p.cooldowns.map(c => c.retryInSec || 0))
    }));

  let backupAgeHours = null;
  try {
    const man = await env?.GATEWAY_KV?.get('backup:manifest', 'json');
    if (man?.backedUpAt) backupAgeHours = (Date.now() - new Date(man.backedUpAt).getTime()) / 36e5;
  } catch {}

  const anomaly = getAnomalyReport();
  const issues = [];
  const warnings = [];

  if (!snap.bindings?.workersAI || !snap.bindings?.kvState) {
    issues.push(`Missing bindings (workersAI=${Boolean(snap.bindings?.workersAI)}, kvState=${Boolean(snap.bindings?.kvState)})`);
  }
  if (total >= 50 && errorRate > 0.10) issues.push(`High error rate ${(errorRate * 100).toFixed(1)}% (${fail}/${total} requests)`);
  else if (total >= 50 && errorRate > 0.05) warnings.push(`Elevated error rate ${(errorRate * 100).toFixed(1)}% (${fail}/${total})`);
  if (backupAgeHours == null) warnings.push('No KV backup manifest found (run ship.mjs backup)');
  else if (backupAgeHours > 36) issues.push(`KV backup stale: ${backupAgeHours.toFixed(0)}h old`);
  if ((anomaly?.requestsThisMinute || 0) >= 10 && (anomaly?.errorRate || 0) >= 50) {
    warnings.push(`Anomaly spike: ${anomaly.errorRate}% errors this minute (${anomaly.requestsThisMinute} req)`);
  }
  const longCooldowns = cooldownProviders.filter(c => c.maxRetrySec > 3600);
  if (longCooldowns.length) {
    warnings.push(`${longCooldowns.length} provider(s) in >1h cooldown: ${longCooldowns.map(c => `${c.provider} (${c.maxRetrySec}s)`).join(', ')}`);
  }
  if (snap.serverManager?.maintenanceMode) warnings.push('Gateway is in maintenance mode');

  const healthScore = Math.max(0, Math.min(100, 100 - issues.length * 25 - warnings.length * 8 - Math.round(errorRate * 40)));

  const report = {
    bot: 'sentinel',
    ranAt: new Date().toISOString(),
    healthScore,
    issues,
    warnings,
    metrics: {
      totalRequests: total,
      fail,
      errorRate: +errorRate.toFixed(4),
      cooldownProviders,
      deadModels: snap.autoUpdate?.deadModels?.length || 0,
      backupAgeHours: backupAgeHours == null ? null : +backupAgeHours.toFixed(1),
      anomaly: { requestsThisMinute: anomaly?.requestsThisMinute || 0, errorRate: anomaly?.errorRate || 0 },
      securityEvents24h: (getSecurityAuditLog(50) || []).length
    }
  };

  if (issues.length) {
    emitAlert(ctx, 'maintenance:sentinel:issues', 'Sentinel: gateway issues detected', { issues, warnings }, 6 * 60 * 60 * 1000);
  }
  return report;
}

async function runCatalogBot(env, ctx) {
  const leaks = [];
  const duplicates = [];
  for (const [groupId, group] of Object.entries(GROUPS || {})) {
    const seen = new Set();
    for (const c of group.candidates || []) {
      const id = `${c.provider}:${c.model}`;
      if (seen.has(id)) duplicates.push(`${groupId}:${id}`);
      seen.add(id);
      if (isPaidCandidate(c)) leaks.push(`${groupId}:${id}`);
    }
  }
  const dyn = getDynamicCatalog();
  for (const [groupId, list] of Object.entries(dyn?.discoveredByGroup || {})) {
    for (const c of list || []) {
      if (isPaidCandidate(c)) leaks.push(`${groupId}:discovered:${c.provider}:${c.model}`);
    }
  }

  const issues = [];
  const warnings = [];
  if (leaks.length) issues.push(`Paid-model leakage in routing: ${leaks.length} candidate(s)`);
  if (duplicates.length) warnings.push(`Duplicate candidates: ${duplicates.slice(0, 5).join(', ')}`);

  // Bounded auto-remediation (Phase 3): paid puter candidates can be
  // neutralized at runtime by disabling the puter provider (reversible).
  // OpenRouter paid leaks share the provider with free models, so those
  // are alert-only (fix requires a config change).
  const actions = [];
  if (leaks.some(l => l.includes(':puter:'))) {
    const mgr = getServerManagerConfig();
    if (!(mgr.disabledProviders || []).includes('puter')) {
      await updateServerManagerConfig(env, { disabledProviders: [...(mgr.disabledProviders || []), 'puter'] });
      mState.autoDisabled.puter = { at: Date.now(), reason: 'catalog-guardian: paid puter candidates present in routing' };
      recordAction(env, 'auto_disable_provider', { provider: 'puter', reason: 'paid leakage in group routing' });
      actions.push('auto-disabled puter provider (paid leakage)');
      emitAlert(ctx, 'maintenance:catalog:puter-disabled', 'Catalog Guardian: puter auto-disabled (paid leakage)', { leaks: leaks.slice(0, 20) }, 6 * 60 * 60 * 1000);
    }
  }
  if (leaks.length && !actions.length) {
    emitAlert(ctx, 'maintenance:catalog:paid-leak', 'Catalog Guardian: paid models in routing', { leaks: leaks.slice(0, 20) }, 6 * 60 * 60 * 1000);
  }

  const liveCounts = {};
  for (const [prov, ids] of Object.entries(dyn?.liveProviderModels || {})) liveCounts[prov] = (ids || []).length;

  return {
    bot: 'catalog',
    ranAt: new Date().toISOString(),
    principle: FREE_ONLY_PRINCIPLE,
    freeOnlyOk: leaks.length === 0,
    leaks,
    duplicates,
    issues,
    warnings,
    actions,
    liveModelCounts: liveCounts
  };
}

async function runTunerBot(env, ctx) {
  const snap = getStatusSnapshot(env);
  const mgr = getServerManagerConfig();
  const created = [];
  const providerStats = {};

  for (const [name, p] of Object.entries(snap.providers || {})) {
    const ok = p.ok || 0;
    const fail = p.fail || 0;
    const total = ok + fail;
    providerStats[name] = { ok, fail, rate: total ? +(fail / total).toFixed(3) : 0 };
    if (!PROTECTED_PROVIDERS.has(name) && total >= 20 && fail / total > 0.6) {
      const prop = addProposal(
        'disable_provider',
        { provider: name },
        `Provider ${name} failing at ${Math.round((fail / total) * 100)}% (${fail}/${total}) — disable until it recovers`
      );
      if (prop.status === 'pending' && !created.includes(prop.id)) created.push(prop.id);
    }
  }

  const maxGroupSize = Math.max(0, ...Object.values(GROUPS || {}).map(g => (g.candidates || []).length));
  const cap = Number(mgr.maxCandidatesPerRequest) || 12;
  if (cap < maxGroupSize) {
    const prop = addProposal(
      'set_max_candidates',
      { value: Math.min(24, maxGroupSize) },
      `Candidate cap ${cap} is below largest group size ${maxGroupSize}; later candidates (incl. refusal-failover targets) can never be attempted`
    );
    if (prop.status === 'pending' && !created.includes(prop.id)) created.push(prop.id);
  }

  const slowModels = (snap.modelLeaderboard || [])
    .filter(m => !String(m.target || '').startsWith('puter::') && (m.samples || 0) >= 5 && (m.ewmaSuccess || 0) < 0.5)
    .slice(0, 5)
    .map(m => ({ target: m.target, samples: m.samples, ewmaSuccess: m.ewmaSuccess, ewmaLatencyMs: m.ewmaLatencyMs }));

  const timeoutFailures = (snap.recentLogs || []).filter(l => String(l.message || '').includes('TIMEOUT') || String(l.detail || '').includes('TIMEOUT')).length;

  return {
    bot: 'tuner',
    ranAt: new Date().toISOString(),
    proposalsCreated: created,
    pendingProposals: mState.proposals.filter(p => p.status === 'pending').length,
    slowModels,
    providerStats,
    metrics: { maxGroupSize, candidateCap: cap, recentTimeoutFailures: timeoutFailures }
  };
}

async function expireAutoDisabled(env, ctx) {
  const mgr = getServerManagerConfig();
  const disabled = [...(mgr.disabledProviders || [])];
  let changed = false;
  for (const [provider, info] of Object.entries(mState.autoDisabled || {})) {
    if (Date.now() - (info.at || 0) >= AUTO_DISABLE_TTL_MS && disabled.includes(provider)) {
      const next = disabled.filter(p => p !== provider);
      await updateServerManagerConfig(env, { disabledProviders: next });
      delete mState.autoDisabled[provider];
      recordAction(env, 'auto_enable_provider', { provider, reason: 'auto-disable expired after 24h' });
      changed = true;
    }
  }
  return changed;
}

async function runSupervisorBot(env, ctx) {
  await expireAutoDisabled(env, ctx);
  const snap = getStatusSnapshot(env);
  const issues = [...(mState.bots.sentinel?.issues || [])];
  if (mState.bots.catalog && !mState.bots.catalog.freeOnlyOk) {
    issues.push(`Catalog Guardian: paid leakage (${(mState.bots.catalog.leaks || []).length} candidate(s))`);
  }
  const pending = mState.proposals.filter(p => p.status === 'pending');
  if (pending.length) issues.push(`${pending.length} pending optimization proposal(s) awaiting approval`);

  // Bounded auto-remediation (Phase 3): disable a non-protected provider
  // only on extreme, well-sampled failure. Reversible after 24h above.
  const actions = [];
  const mgr = getServerManagerConfig();
  for (const [name, p] of Object.entries(snap.providers || {})) {
    const total = (p.ok || 0) + (p.fail || 0);
    if (PROTECTED_PROVIDERS.has(name)) continue;
    if ((mgr.disabledProviders || []).includes(name)) continue;
    if (total >= 30 && total > 0 && (p.fail / total) > 0.6) {
      const cur = getServerManagerConfig();
      await updateServerManagerConfig(env, { disabledProviders: [...(cur.disabledProviders || []), name] });
      mState.autoDisabled[name] = { at: Date.now(), reason: `supervisor: fail rate ${Math.round((p.fail / total) * 100)}% (${p.fail}/${total})` };
      recordAction(env, 'auto_disable_provider', { provider: name, ok: p.ok, fail: p.fail });
      actions.push(`auto-disabled ${name} (fail ${p.fail}/${total})`);
      emitAlert(ctx, `maintenance:auto-disable:${name}`, `Supervisor: ${name} auto-disabled`, { ok: p.ok, fail: p.fail }, 6 * 60 * 60 * 1000);
    }
  }

  const report = {
    bot: 'supervisor',
    ranAt: new Date().toISOString(),
    healthScore: mState.bots.sentinel?.healthScore ?? null,
    issues,
    actions,
    pendingProposals: pending.map(p => ({ id: p.id, kind: p.kind, reason: p.reason })),
    autoDisabled: Object.keys(mState.autoDisabled || {})
  };
  if (issues.length) {
    emitAlert(ctx, 'maintenance:supervisor:digest', 'Supervisor: gateway maintenance digest', { issues: issues.slice(0, 10), pendingProposals: pending.length }, 12 * 60 * 60 * 1000);
  }
  return report;
}

const BOT_RUNNERS = {
  sentinel: runSentinelBot,
  catalog: runCatalogBot,
  tuner: runTunerBot,
  supervisor: runSupervisorBot
};

function isDue(bot) {
  const last = mState.bots[bot]?.ranAt;
  if (!last) return true;
  return Date.now() - new Date(last).getTime() > (BOT_CADENCE_MS[bot] || 3600000);
}

export async function runMaintenanceBots(env, ctx, { trigger = 'cron', forceBot = null } = {}) {
  await hydrateMaintenance(env);
  maintDirty = true;
  const ran = [];
  const want = (bot) => forceBot === 'all' || forceBot === bot || isDue(bot);

  for (const bot of ['sentinel', 'catalog', 'tuner']) {
    if (!want(bot)) continue;
    try {
      const report = await BOT_RUNNERS[bot](env, ctx);
      mState.bots[bot] = report;
      ran.push(bot);
    } catch (err) {
      mState.bots[bot] = { bot, ranAt: new Date().toISOString(), error: String(err?.message || err) };
      ran.push(`${bot}(error)`);
    }
  }
  if (forceBot === 'all' || forceBot === 'supervisor' || ran.length > 0 || isDue('supervisor')) {
    try {
      const report = await runSupervisorBot(env, ctx);
      mState.bots.supervisor = report;
      ran.push('supervisor');
    } catch (err) {
      mState.bots.supervisor = { bot: 'supervisor', ranAt: new Date().toISOString(), error: String(err?.message || err) };
      ran.push('supervisor(error)');
    }
  }

  await persistMaintenance(env);
  return { ran, trigger, snapshot: await getMaintenanceSnapshot(env) };
}

export async function getMaintenanceSnapshot(env) {
  await hydrateMaintenance(env);
  return {
    generatedAt: new Date().toISOString(),
    cadenceMs: BOT_CADENCE_MS,
    bots: mState.bots,
    proposals: mState.proposals,
    pendingProposals: mState.proposals.filter(p => p.status === 'pending').length,
    actions: mState.actions.slice(0, 20),
    autoDisabled: mState.autoDisabled
  };
}

export async function applyMaintenanceProposal(env, proposalId) {
  await hydrateMaintenance(env);
  const proposal = mState.proposals.find(p => p.id === proposalId);
  if (!proposal) return { ok: false, error: 'proposal_not_found' };
  if (proposal.status !== 'pending') return { ok: false, error: `proposal_${proposal.status}` };

  const mgr = getServerManagerConfig();
  if (proposal.kind === 'disable_provider') {
    const provider = String(proposal.params?.provider || '').trim();
    if (!provider) return { ok: false, error: 'invalid_provider' };
    await updateServerManagerConfig(env, { disabledProviders: [...new Set([...(mgr.disabledProviders || []), provider])] });
  } else if (proposal.kind === 'enable_provider') {
    const provider = String(proposal.params?.provider || '').trim();
    if (!provider) return { ok: false, error: 'invalid_provider' };
    await updateServerManagerConfig(env, { disabledProviders: (mgr.disabledProviders || []).filter(p => p !== provider) });
    delete mState.autoDisabled[provider];
  } else if (proposal.kind === 'set_max_candidates') {
    const value = Math.min(24, Math.max(1, Number(proposal.params?.value) || 12));
    await updateServerManagerConfig(env, { maxCandidatesPerRequest: value });
  } else if (proposal.kind === 'set_default_timeout') {
    const value = Math.min(300000, Math.max(3000, Number(proposal.params?.value) || 60000));
    await updateServerManagerConfig(env, { defaultTimeoutMs: value });
  } else {
    return { ok: false, error: 'unknown_proposal_kind' };
  }

  proposal.status = 'applied';
  proposal.appliedAt = new Date().toISOString();
  maintDirty = true;
  recordAction(env, 'apply_proposal', { proposalId: proposal.id, kind: proposal.kind, params: proposal.params });
  await persistMaintenance(env);
  return { ok: true, proposal };
}

export async function dismissMaintenanceProposal(env, proposalId) {
  await hydrateMaintenance(env);
  const proposal = mState.proposals.find(p => p.id === proposalId);
  if (!proposal) return { ok: false, error: 'proposal_not_found' };
  proposal.status = 'dismissed';
  proposal.dismissedAt = new Date().toISOString();
  maintDirty = true;
  recordAction(env, 'dismiss_proposal', { proposalId: proposal.id, kind: proposal.kind });
  await persistMaintenance(env);
  return { ok: true, proposal };
}
