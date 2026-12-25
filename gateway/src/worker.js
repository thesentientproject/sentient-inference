import {
  GROUPS,
  MODEL_ALIASES,
  VISION_CANDIDATES,
  EMBEDDING_CANDIDATES,
  AUDIO_CANDIDATES,
  TTS_CANDIDATES,
  PROVIDER_META,
  FREE_ONLY_PRINCIPLE,
  NON_CHAT_MODEL_RE,
  getProviderMeta,
  getAllProvidersMeta,
  isFreeOnlyBlockedCandidate,
  getModelMaxContext,
  modelSupportsReasoning,
  looksUncensoredPrompt
} from './config.js';
import {
  hordeSubmit,
  hordeCheck,
  hordeResult,
  hordeJobCreate,
  hordeJobGet,
  hordeJobDelete,
  fetchImageAsBase64
} from './horde.js';
import {
  getStatusSnapshot,
  getDynamicCatalog,
  hydrateFromKV,
  setCustomProviderKeys,
  getCustomKeysSnapshot,
  upsertCustomProvider,
  deleteCustomProvider,
  getCustomProvidersSnapshot,
  isProviderVisibleAsFree,
  getFreeScanReport,
  getProviderSubscriptionStatus,
  setProviderSubscriptionStatus,
  isModelDead,
  parseKeysForProvider,
  shouldAutoSyncCatalog,
  recordTelemetry,
  recordAuditLog,
  recordSecurityAudit,
  trackRequestForAnomaly,
  getAnomalyReport,
  getSecurityAuditLog,
  createABTest,
  getABTest,
  listABTests,
  selectABVariant,
  recordABResult,
  getABTestResults,
  stopABTest,
  verifyClientToken,
  constantTimeStrEq,
  listVirtualTokens,
  createVirtualToken,
  revokeVirtualToken,
  getServerManagerConfig,
  updateServerManagerConfig,
  runServerManagerAction,
  checkGlobalRpmLimit,
  isEndpointEnabled,
  getCacheEpoch,
  getEvolutionSnapshot,
  runServerEvolutionCycle,
  rollbackEvolution,
  getConfigEpoch,
  getRenderBridgeStatus,
  applyProbeReportToState,
  listSchedules,
  saveSchedule,
  deleteSchedule,
  getDueSchedules,
  markScheduleRun,
  listPublishPacks,
  recordDebugLog,
  persistTelemetryAndLogsNow,
  getFilteredDebugLogs,
  getUnifiedTelemetryReport,
  beatSubsystem,
  isSubsystemIsolated,
  forceReviveSubsystem,
  getWatchdogStateSnapshot,
  markCodingTraffic,
  isCodingLaneHot,
  getSoulPolicyConfig,
  saveSoulPolicyConfig,
  getSoulPlan,
  listSoulPlans,
  listSoulAuditEvents,
  registerBridgeDevice,
  listBridgeDevices,
  deleteBridgeDevice,
  enqueueBridgeCommand,
  pollBridgeCommands,
  getBridgeCommand,
  reportBridgeCommandResult
} from './state.js';
import {
  anthropicToOpenAI,
  openAIToAnthropicResponse,
  openAIStreamToAnthropicStream,
  responsesToOpenAI,
  openAIToResponsesResponse,
  openAIStreamToResponsesStream
} from './anthropic.js';
import {
  routeChatCompletion,
  withStreamKeepalive,
  routeParallelRace,
  routeImageGeneration,
  routeVideoGeneration,
  routeEmbeddings,
  routeAudioTranscription,
  routeTTS,
  resolveCandidates,
  injectPersonaSystem,
  recommendBestModel,
  runQuotaCanaryHealer
} from './router.js';
import { runMaintenanceBots, getMaintenanceSnapshot, applyMaintenanceProposal, dismissMaintenanceProposal } from './maintenance.js';
import { syncDynamicCatalog, hydrateCatalogFromCache, scanFreeProviders } from './sync.js';
import { renderDashboardHTML } from './dashboard.js';
import { renderCommandCenterHTML } from './command-center-html.js';
import { executeStructuredJson } from './structured.js';
import { handleMCPRequest } from './mcp.js';
import {
  hydrateAlertsFromKV,
  getAlertsConfigSnapshot,
  saveAlertsConfig,
  sendAlertNow,
  sendQuotaExhaustionAlert,
  sendProviderHealthAlert,
  getTelegramBotCreds,
  getTelegramWebhookSecret,
  tgCall,
  tgSendLongMessage,
  tgSendPhotoBase64,
  tgDownloadFile,
  tgRegisterWebhook
} from './alerts.js';
import {
  hydrateQuotaFromKV,
  saveQuotaConfig,
  getQuotaSnapshot,
  getUsageAnalytics,
  getProviderHealthReport,
  checkExhaustionAlerts,
  getAlertHistory,
  recordAnalytics,
  getAnalyticsHistory,
  getKvUsage,
  setProviderBudget,
  recordBudgetUsage,
  getBudgetStatus,
  shouldDowngradeModel,
  setGlobalDailyBudget,
  getBudgetAlerts,
  getQuotaCooldowns,
  getQuotaCooldown,
  getParkingDiagnostics,
  recordQuotaExhaustion,
  persistQuotaCooldownsForce,
  clearQuotaCooldown,
  clearAllQuotaCooldowns,
  clearProviderKeyRests,
  getModelQuotaView,
  getGroupRunwayStatus,
  applyQuotaVisibility,
  maybeRefreshProviderQuotas,
  refreshProviderQuotas,
  getQuotaSignalSnapshot,
  getQuotaVisibilityEvents,
  setQuotaWaitUntilCtx,
  kvWriteMaybe
} from './quota.js';
import {
  hydrateSkillsAndMcpsFromKV,
  listSkills,
  getSkill,
  detectSkill,
  getPersonaConfig,
  savePersonaConfig,
  getProfilesSnapshot,
  getProfile,
  saveProfile,
  deleteProfile,
  applyProfileDefaults,
  saveSkill,
  deleteSkill,
  compileSkillSystemPrompt,
  toggleSkill,
  rollbackSkillVersion,
  importSkillsBundle,
  listRemoteMcps,
  saveRemoteMcp,
  deleteRemoteMcp,
  toggleRemoteMcp,
  inspectRemoteMcpCapabilities,
  refreshMcpOAuthToken,
  getMcpCapabilityRegistry,
  setLocalMcpDispatcher
} from './skills.js';
import {
  runGatewayAgentLoop,
  runSubagentTask,
  DEFAULT_PIPELINES,
  hydratePipelinesFromKV,
  listPipelines,
  getPipeline,
  savePipeline,
  deletePipeline,
  listPipelineRuns,
  runSmartPipeline,
  synthesizeEvolutionFeature,
  applyEvolutionProposalDecision,
  pingRenderHealth,
  tryOffloadToRender,
  generateAndStorePublishPack,
  runWatchdogSelfHealCycle,
  planSoulWorkflow,
  runSoulPlanExecution,
  decideSoulPlanApproval,
  cancelSoulPlan,
  generatePlanClarifyingQuestions
} from './agent.js';
import {
  saveAgentCheckpoint,
  getAgentCheckpoints,
  rewindAgentCheckpoints,
  createAgentJob,
  getAgentJob,
  updateAgentJob,
  cancelAgentJob,
  isAgentJobCancelled,
  listAgentJobs,
  saveArtifact,
  getArtifact,
  listArtifacts,
  deleteArtifact,
  renderArtifactViewerHTML
} from './jobs.js';
import { runDeepResearch } from './research.js';
import { buildRepoMap } from './repomap.js';
import { conciseReply, wantsSourceOutput, wantsSourceOutputFromMessages } from './output.js';
import { buildCacheSignature, nearDupIndex } from './semcache.js';
import {
  getMemory,
  setMemory,
  setMemoryStore,
  deleteMemory,
  getMemoryStore,
  normalizeMemoryScope,
  validateMemoryContent,
  injectMemoryMessage,
  buildMemorySystemMessage
} from './memory.js';
import { autoManageMemory, consolidateMemoryScope, listMemoryScopes } from './memory_manager.js';
import { hasD1, queryRecentLogs, pruneOldLogs } from './store/d1.js';

// Near-duplicate index persistence: isolates are ephemeral, so the index is
// hydrated once per isolate from KV and re-snapshotted (coalesced writes) on
// every insert. Tokens are short hashes of content-free word sets; no prompt
// text is stored.
let nearDupHydrated = false;
async function hydrateNearDupIndex(env) {
  if (nearDupHydrated) return;
  nearDupHydrated = true;
  if (!env?.GATEWAY_KV) return;
  try {
    const saved = await env.GATEWAY_KV.get('neardup:v1', 'json');
    if (saved) nearDupIndex.restore(saved);
  } catch {}
}

function persistNearDupIndex(env) {
  try {
    kvWriteMaybe(env, 'neardup:v1', JSON.stringify(nearDupIndex.snapshot()));
  } catch {}
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key, anthropic-version, anthropic-beta, anthropic-dangerous-direct-browser-access, openai-beta, x-session-id, x-opencode-session, x-opencode-session-id, x-opencode-parent-session-id, x-opencode-request-id, x-interaction-id, x-initiator, x-no-redact, x-no-memory, x-gateway-skill, x-gateway-persona, x-gateway-race, x-gateway-hedge, x-request-id, x-title, http-referer, cache-control, pragma, x-stainless-lang, x-stainless-package-version, x-stainless-os, x-stainless-arch, x-stainless-runtime, x-stainless-runtime-version, x-stainless-retry-count, x-stainless-timeout, x-stainless-read-timeout, x-stainless-helper-method, x-stainless-async'
};

function getOpenCodeSessionId(request) {
  return request.headers.get('x-opencode-session-id')
    || request.headers.get('x-opencode-session')
    || request.headers.get('x-interaction-id')
    || null;
}

function hasCodingAgentHeader(request) {
  return Boolean(
    getOpenCodeSessionId(request)
    || request.headers.get('x-initiator') === 'agent'
    || request.headers.get('anthropic-version')
    || request.headers.get('openai-beta')
  );
}

function isCodingAgentRequest(request, body = {}) {
  return hasCodingAgentHeader(request) || (Array.isArray(body?.tools) && body.tools.length > 0);
}

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

function computeSessionKey(request, body, forcedGroup = null) {
  const groupHint = forcedGroup || body?.model || 'assistant';
  const hdr = request.headers.get('x-session-id')
    || getOpenCodeSessionId(request)
    || body?.prompt_cache_key
    || body?.metadata?.user_id
    || body?.user;
  if (hdr) return `hdr:${groupHint}:${String(hdr).slice(0, 64)}`;
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  if (!msgs.length) return null;
  const sys = body?.system ? JSON.stringify(body.system).slice(0, 300) : '';
  const firstSys = msgs.find(m => m.role === 'system' || m.role === 'developer');
  const firstUser = msgs.find(m => m.role === 'user');
  const toolNames = Array.isArray(body?.tools) ? body.tools.slice(0, 64).map(t => t.name || t.function?.name || '').join(',') : '';
  const sig = `${groupHint}|${sys}|${firstSys ? JSON.stringify(firstSys.content).slice(0, 300) : ''}|${firstUser ? JSON.stringify(firstUser.content).slice(0, 200) : ''}|${toolNames}`;
  return `auto:${fnv1a(sig)}`;
}

async function readEdgeCache(cacheKeyUrl) {
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const hit = await caches.default.match(new Request(cacheKeyUrl));
      if (hit) return await hit.json();
    }
  } catch {}
  return null;
}

// PHASE 5 (Option B): Semantic cache key generation
// Creates a normalized cache key from the request payload for semantic matching
function computeSemanticCacheKey(payload, group) {
  const messages = Array.isArray(payload?.messages) ? payload.messages : [];
  // Normalize: lowercase, trim, collapse whitespace
  const normalizedMsgs = messages.map(m => {
    const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
    return `${m.role}:${content.toLowerCase().replace(/\s+/g, ' ').trim()}`;
  }).join('|');
  const model = String(payload?.model || group || 'auto').toLowerCase();
  const temp = payload?.temperature ?? 0.7;
  // Only cache deterministic requests (temperature <= 0.3)
  if (temp > 0.3) return null;
  const rf = payload?.response_format ? JSON.stringify(payload.response_format) : '';
  // Hash the normalized content
  let hash = 0;
  const str = `${model}|${rf}|${normalizedMsgs}`;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return `sem-cache:${group || 'auto'}:${(hash >>> 0).toString(36)}`;
}

// PHASE 5 (Option B): Check semantic cache
async function readSemanticCache(cacheKey) {
  if (!cacheKey) return null;
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const hit = await caches.default.match(new Request(`https://ai-gateway.internal/sem-cache/${cacheKey}`));
      if (hit) {
        const data = await hit.json();
        // Check TTL (5 minutes default)
        if (Date.now() - (data._cachedAt || 0) < 300_000) {
          return data;
        }
      }
    }
  } catch {}
  return null;
}

// PHASE 5 (Option B): Write semantic cache
function writeSemanticCache(ctx, cacheKey, data) {
  if (!cacheKey) return;
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const cached = { ...data, _cachedAt: Date.now() };
      const p = caches.default.put(
        new Request(`https://ai-gateway.internal/sem-cache/${cacheKey}`),
        new Response(JSON.stringify(cached), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=300' }
        })
      ).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(p);
    }
  } catch {}
}

function writeEdgeCache(ctx, cacheKeyUrl, data) {
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const p = caches.default.put(
        new Request(cacheKeyUrl),
        new Response(JSON.stringify(data), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=300' }
        })
      ).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(p);
    }
  } catch {}
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders
    }
  });
}

async function authenticateRequest(request, env) {
  const auth = request.headers.get('authorization') || '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const xApiKey = (request.headers.get('x-api-key') || '').trim();
  let queryKey = '';
  if (!bearer && !xApiKey) {
    try {
      const u = new URL(request.url);
      queryKey = (u.searchParams.get('api_key') || u.searchParams.get('key') || '').trim();
    } catch {}
  }
  const token = (bearer || xApiKey || queryKey).replace(/^["']|["']$/g, '');
  return await verifyClientToken(token, env);
}

// PHASE 8: Generates a self-contained restorer that rebuilds the whole local project
// from the Cloudflare backup on any machine.
function renderRestoreScript(gatewayOrigin, isAdmin) {
  const credBlock = isAdmin
    ? `  // Cloudflare credentials (admin-only endpoint)
  const creds = await fetchJson(origin + '/v1/admin/backup/credentials');
  if (creds?.credentials) {
    const c = creds.credentials;
    secrets.cloudflare = {
      accountId: c.accountId, apiToken: c.apiToken, globalApiKey: c.globalApiKey,
      accessTokenId: '', accessClientId: '', accessClientSecret: ''
    };
    console.log('  cloudflare credentials restored');
  }
  const vault = await fetchJson(origin + '/v1/admin/backup/providers');
  if (vault?.providers) { secrets.providers = vault.providers; console.log('  provider vault restored (' + Object.keys(vault.providers).length + ' providers)'); }`
    : `  // NOTE: run with the ADMIN master token to also restore credentials + provider vault.
  console.log('  (admin token not supplied — credentials and provider vault skipped)');`;

  return `// Restore the whole gateway project from Cloudflare.
// Run: node restore-from-cloudflare.mjs [outputDir] [gatewayToken]
// Fetches: source tree, scripts, the deployable worker bundle, credentials, provider vault.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2] || join(__dirname, 'ai-gateway');
const TOKEN = process.argv[3] || process.env.GATEWAY_TOKEN || 'PASTE_YOUR_GATEWAY_TOKEN';
const origin = '${gatewayOrigin}';

async function fetchJson(url) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + TOKEN } });
  if (!r.ok) return null;
  return await r.json();
}
async function fetchText(url) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + TOKEN } });
  if (!r.ok) throw new Error(url + ' -> HTTP ' + r.status);
  return await r.text();
}

console.log('Restoring gateway project from ' + origin + ' into ' + OUT + '\\n');
mkdirSync(join(OUT, 'src'), { recursive: true });
mkdirSync(join(OUT, 'scripts'), { recursive: true });

// 1. Manifest
const m = (await fetchJson(origin + '/v1/admin/backup'))?.backup;
if (!m) { console.error('No backup manifest found — run scripts/backup-to-cloudflare.mjs first.'); process.exit(1); }
console.log('Backup from:', m.backedUpAt, '| files:', m.totalFiles, '\\n');

// 2. Source tree + scripts
let restored = 0;
for (const [rel, meta] of Object.entries(m.files || {})) {
  const content = await fetchText(origin + '/v1/admin/backup/' + rel);
  writeFileSync(join(OUT, rel), content);
  console.log('  ' + rel.padEnd(34) + String(meta.size).padStart(7) + ' bytes');
  restored++;
}

// 3. Deployable worker bundle
try {
  const bundle = await fetchText(origin + '/v1/admin/backup/worker');
  mkdirSync(join(OUT, '.deploy'), { recursive: true });
  writeFileSync(join(OUT, '.deploy', 'worker-bundled.js'), bundle);
  console.log('  .deploy/worker-bundled.js'.padEnd(36) + String(bundle.length).padStart(7) + ' bytes  <-- redeployable');
  restored++;
} catch {}

// 4. Secrets file
const secrets = {};
${credBlock}
if (Object.keys(secrets).length) {
  secrets.gatewayToken = TOKEN;
  writeFileSync(join(OUT, '.secrets.local.json'), JSON.stringify(secrets, null, 2));
  console.log('  .secrets.local.json'.padEnd(36) + '(secrets restored)');
}

// 5. package.json so wrangler/npm work
writeFileSync(join(OUT, 'package.json'), JSON.stringify({ name: 'ai-gateway', private: true, type: 'module', scripts: {
  'backup': 'node scripts/backup-to-cloudflare.mjs',
  'deploy': 'node scripts/deploy-cf.mjs'
}}, null, 2));

console.log('\\nRestored ' + restored + ' items to ' + OUT);
console.log('Redeploy with:  node ' + join(OUT, '.deploy', 'worker-bundled.js') + '  -> PUT /workers/scripts/ai-gateway');
`;
}

function modalityForProvider(provider, fallback = 'chat') {
  const proto = String(getProviderMeta(provider)?.protocol || '');
  if (/image/.test(proto)) return 'image';
  if (/video/.test(proto)) return 'video';
  if (/embed/.test(proto)) return 'embeddings';
  if (/tts/.test(proto)) return 'tts';
  if (/audio/.test(proto)) return 'audio';
  return fallback;
}

function quotaRefreshEntries(env) {
  const out = [];
  for (const prov of Object.keys(PROVIDER_META)) {
    try {
      const keys = parseKeysForProvider(env, prov);
      if (keys && keys.length) out.push({ provider: prov, key: keys[0] });
    } catch {}
  }
  return out;
}

function backgroundQuotaRefresh(env, ctx) {
  const p = maybeRefreshProviderQuotas(quotaRefreshEntries(env));
  if (p && ctx?.waitUntil) { try { ctx.waitUntil(p); } catch {} }
  return p;
}

function buildModelsList(env = null, { hideQuotaCooling = true, includeHidden = false } = {}) {
  const created = Math.floor(Date.now() / 1000);
  const entries = [];
  const seen = new Set();

  const pushModel = (provider, model, extra = {}) => {
    if (!provider || !model) return;
    if (isFreeOnlyBlockedCandidate(provider, model)) return;
    const modType = extra.modality || 'chat';
    if ((modType === 'chat' || modType === 'vision') && NON_CHAT_MODEL_RE.test(String(model))) return;
    if (env && !isProviderVisibleAsFree(env, provider)) return;
    const id = `${provider}:${model}`;
    if (seen.has(id) || isModelDead(provider, model)) return;
    seen.add(id);
    const view = getModelQuotaView(provider, model);
    const meta = getProviderMeta(provider);
    const reasoning = modelSupportsReasoning(provider, model);
    entries.push({
      provider,
      model,
      view,
      item: {
        id,
        object: 'model',
        created,
        owned_by: provider,
        provider_label: meta?.label || provider,
        free_only: true,
        context_length: getModelMaxContext(provider, model),
        max_output_tokens: extra.max_output_tokens || 8192,
        ...extra,
        reasoning,
        supports_reasoning_effort: reasoning,
        capabilities: { reasoning, tool_use: Boolean(meta?.supportsTools) },
        ...(reasoning ? { supported_reasoning_levels: ['low', 'medium', 'high'] } : {}),
        visible: view.visible,
        quota_status: view.status,
        percent_remaining: view.percent_remaining,
        reset_at: view.reset_at,
        reason_hidden: view.visible ? null : (view.reason_hidden || 'quota_exhausted'),
        quota_source: view.source
      }
    });
  };

  // Only expose 'auto' as a smart router mode (no manual group clutter in model pickers)
  const autoItem = {
    id: 'auto',
    object: 'model',
    created,
    owned_by: 'gateway-auto',
    description: 'Smart Auto-Router — automatically selects the optimal free model, tools, and skills per query.',
    section: 'Auto Mode',
    free_only: true,
    context_length: 128000,
    max_output_tokens: 16384,
    reasoning: true,
    supports_reasoning_effort: true,
    capabilities: { reasoning: true, tool_use: true },
    supported_reasoning_levels: ['low', 'medium', 'high'],
    visible: true,
    quota_status: 'AVAILABLE',
    percent_remaining: null,
    reset_at: null,
    reason_hidden: null,
    quota_source: null
  };
  seen.add('auto');

  // List all free curated chat/coding/reasoning/vision/media models across active free providers
  for (const [groupId, group] of Object.entries(GROUPS)) {
    const { candidates } = resolveCandidates(groupId, groupId);
    for (const c of candidates) {
      pushModel(c.provider, c.model, {
        modality: groupId === 'pics' ? 'image' : (groupId === 'video' ? 'video' : 'chat'),
        max_output_tokens: group.defaultMaxTokens || 8192
      });
    }
  }
  for (const c of VISION_CANDIDATES) pushModel(c.provider, c.model, { modality: 'vision' });
  for (const c of EMBEDDING_CANDIDATES) pushModel(c.provider, c.model, { modality: 'embeddings', max_output_tokens: 0 });
  for (const c of AUDIO_CANDIDATES) pushModel(c.provider, c.model, { modality: 'audio', max_output_tokens: 0 });
  for (const c of TTS_CANDIDATES) pushModel(c.provider, c.model, { modality: 'tts', max_output_tokens: 0 });

  // Custom KV free providers' configured default models
  const dyn = getDynamicCatalog();
  for (const cp of Object.values(getCustomProvidersSnapshot())) {
    const mod = cp.defaultModel || dyn.liveProviderModels?.[cp.id]?.[0];
    if (mod) pushModel(cp.id, mod, { modality: 'chat' });
  }

  // List all dynamically synced free models across active free providers (paid/unsubscribed hidden)
  for (const [prov, models] of Object.entries(dyn.liveProviderModels || {})) {
    if (prov === 'puter') continue;
    const modality = modalityForProvider(prov);
    for (const m of models || []) {
      pushModel(prov, m, { modality, ...(modality === 'chat' ? {} : { max_output_tokens: 0 }) });
    }
  }
  for (const m of dyn.discoveredFreeModels?.openrouter || []) pushModel('openrouter', m, { modality: 'chat' });
  for (const m of dyn.discoveredFreeModels?.xkiro || []) pushModel('xkiro', m, { modality: 'chat' });

  const showHidden = includeHidden || !hideQuotaCooling;
  const { shown, hidden } = applyQuotaVisibility(entries, { includeHidden: showHidden });
  const items = [autoItem, ...shown.map(e => e.item)];
  const quotaParked = showHidden
    ? entries.filter(e => !e.view.visible).length
    : hidden.length;

  const payload = { object: 'list', principle: FREE_ONLY_PRINCIPLE, data: items };
  if (quotaParked > 0) payload.quota_parked = quotaParked;
  return payload;
}

function applySkillToPayload(request, body, forcedGroup) {
  const modelStr = String(body?.model || '');
  const explicitSkillId = body?.skill
    || request.headers.get('x-gateway-skill')
    || (modelStr.startsWith('skill:') ? modelStr.slice(6) : null);
  const SKILL_ID_ALIASES = { uncensored: 'liberated', heretic: 'liberated', abliterated: 'liberated', abliteration: 'liberated' };
  const explicitSkillIdNorm = explicitSkillId
    ? (SKILL_ID_ALIASES[String(explicitSkillId).trim().toLowerCase()] || explicitSkillId)
    : null;
  const explicitSkill = explicitSkillIdNorm ? getSkill(explicitSkillIdNorm) : null;

  const pCfg = getPersonaConfig();
  const hasTools = Array.isArray(body?.tools) && body.tools.length > 0;
  const rfType = body?.response_format?.type;
  const wantsJson = rfType === 'json_object' || rfType === 'json_schema';
  const reqPersonaRaw = body?.persona ?? request.headers.get('x-gateway-persona');
  const reqPersona = reqPersonaRaw !== undefined && reqPersonaRaw !== null
    ? String(reqPersonaRaw).trim().toLowerCase()
    : (pCfg.defaultPersona || 'off');

  const rawProbeMax = body?.max_tokens ?? body?.max_completion_tokens ?? body?.max_output_tokens;
  const isShortProbe = rawProbeMax !== undefined && Number(rawProbeMax) <= 100;
  const clientSysLen = (body?.messages || [])
    .filter(m => m?.role === 'system' || m?.role === 'developer')
    .reduce((acc, m) => acc + (typeof m.content === 'string' ? m.content.length : 0), 0);
  const hasRichClientSystem = clientSysLen > 1200;

  const hasOpencodeHdr = hasCodingAgentHeader(request);

  // Uncensored-group targeting auto-applies the Liberated persona so even
  // mainstream fallback models (used when abliterated candidates are
  // unreachable) are framed permissively for creative work. An explicitly
  // adult/edgy prompt also turns it on for ANY model — including direct ids
  // such as groq:openai/gpt-oss-120b — so selecting a model directly does not
  // silently lose the permissive framing.
  const modelLower = modelStr.trim().toLowerCase();
  const uncensoredPrompt = looksUncensoredPrompt(body?.messages);
  const wantsLiberated = forcedGroup === 'uncensored'
    || /^(uncensored|heretic|abliterated|abliteration|dolphin|cydonia)$/.test(modelLower)
    || reqPersona === 'liberated' || reqPersona === 'uncensored' || reqPersona === 'heretic' || reqPersona === 'abliterated'
    || uncensoredPrompt;

  // The default cute persona must never stack on top of Liberated: two
  // contradictory system prompts make mainstream models refuse.
  const applyKawaii = (reqPersona === 'kawaii' && explicitSkill?.id !== 'kawaii' && !wantsLiberated) && (
    Boolean(reqPersonaRaw && reqPersonaRaw.toLowerCase() === 'kawaii') ||
    (!hasTools && !hasOpencodeHdr && !wantsJson && !isShortProbe && !hasRichClientSystem)
  );

  const detectedSkill = (!explicitSkill && pCfg.autoSkills && !hasTools && !hasOpencodeHdr && !wantsJson && !isShortProbe && !hasRichClientSystem)
    ? detectSkill(body.messages)
    : null;

  const liberatedSkill = (!explicitSkill && wantsLiberated) ? getSkill('liberated') : null;
  // Explicit skill > auto uncensored persona > detected convenience skill.
  const effectiveSkill = explicitSkill || liberatedSkill || detectedSkill;

  const injectedSys = [];
  if (applyKawaii) {
    const kw = getSkill('kawaii');
    if (kw?.systemPrompt) {
      injectedSys.push({ role: 'system', content: `[Persona: ${kw.name}]\n${kw.systemPrompt}` });
    }
  }
  if (effectiveSkill?.systemPrompt) {
    injectedSys.push({ role: 'system', content: `[Active Skill: ${effectiveSkill.name} v${effectiveSkill.version || '1.0.0'}]\n${compileSkillSystemPrompt(effectiveSkill)}` });
  }

  const nextModel = modelStr.startsWith('skill:') && explicitSkill
    ? (forcedGroup || explicitSkill.group || 'auto')
    : body.model;
  const nextForcedGroup = modelStr.startsWith('skill:') && explicitSkill
    ? (forcedGroup || explicitSkill.group)
    : forcedGroup;

  // Persona/skill instructions go AFTER the client's own system/developer
  // messages so they are the last standing instruction before the user turn.
  // Prepending them let a client system prompt (e.g. a safety preamble) win.
  const finalMessages = injectedSys.length
    ? injectPersonaSystem(body.messages || [], injectedSys.map(s => s.content).join('\n\n'))
    : (body.messages || []);

  return {
    body: { ...body, model: nextModel, messages: finalMessages },
    forcedGroup: nextForcedGroup,
    activeSkill: effectiveSkill?.id || null,
    activePersona: effectiveSkill?.id === 'liberated' ? 'liberated' : ((applyKawaii || explicitSkill?.id === 'kawaii') ? 'kawaii' : 'off')
  };
}

function conciseChatCompletion(json, body = {}) {
  if (body?.conciseOutput === false || body?.stream) return json;
  const responseFormatType = body?.response_format?.type || body?.text?.format?.type;
  if (responseFormatType === 'json_object' || responseFormatType === 'json_schema') return json;
  if (!Array.isArray(json?.choices) || !json.choices.length) return json;
  const choice = json.choices[0];
  const message = choice?.message || {};
  if (Array.isArray(message.tool_calls) && message.tool_calls.length) return json;
  if (typeof message.content !== 'string' || !message.content.trim()) return json;
  const allowSources = wantsSourceOutputFromMessages(body.messages || []);
  const nextChoices = [...json.choices];
  const nextMessage = { ...message, content: conciseReply(message.content, allowSources) };
  if (typeof nextMessage.reasoning === 'string') nextMessage.reasoning = conciseReply(nextMessage.reasoning, allowSources);
  if (typeof nextMessage.reasoning_content === 'string') nextMessage.reasoning_content = conciseReply(nextMessage.reasoning_content, allowSources);
  nextChoices[0] = { ...choice, message: nextMessage };
  return { ...json, choices: nextChoices };
}

// Resolve which memory scope (if any) applies to this request. Order:
// explicit body.memory_scope → profile.memoryScope → owning token id →
// 'shared'. Non-admin tokens may only read their own scope or 'shared'.
async function resolveMemoryForRequest(env, authCtx, body = {}, activeProfile = null) {
  if (body?.no_memory) return null;
  const candidates = [
    body?.memory_scope,
    activeProfile?.memoryScope,
    authCtx && !authCtx.isAdmin ? authCtx.id : null,
    'shared'
  ];
  for (const cand of candidates) {
    const scope = normalizeMemoryScope(cand);
    if (!scope) continue;
    if (authCtx && !authCtx.isAdmin && scope !== 'shared' && scope !== String(authCtx.id || '').toLowerCase()) continue;
    const store = await getMemoryStore(env, scope);
    const has = (store?.core?.length || store?.semantic?.length || store?.episodic?.length || store?.open_loops?.length || store?.self_model?.length);
    if (has) return { scope, store };
  }
  return null;
}

async function handleChat(request, env, ctx, forcedGroup = null, authCtx = null) {
  let rawBody;
  try {
    rawBody = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body' } }, 400);
  }

  if ((!Array.isArray(rawBody?.messages) || !rawBody.messages.length) && rawBody?.prompt) {
    rawBody = { ...rawBody, messages: [{ role: 'user', content: String(rawBody.prompt) }] };
  }
  if (!Array.isArray(rawBody?.messages) || !rawBody.messages.length) {
    return jsonResponse({ error: { message: 'messages array (or prompt) is required', type: 'invalid_request_error', param: 'messages', code: 'missing_messages' } }, 400);
  }

  // Agent profile defaults (R3): token-bound profile or explicit body.profile.
  // Explicit request fields always win; the profile only fills gaps.
  let activeProfile = null;
  const profileId = rawBody?.profile || authCtx?.profileId || null;
  if (profileId) {
    const prof = getProfile(String(profileId));
    if (prof) {
      const appliedProf = applyProfileDefaults(prof, rawBody, forcedGroup);
      rawBody = appliedProf.body;
      forcedGroup = appliedProf.forcedGroup;
      activeProfile = prof;
    }
  }

  const skilled = applySkillToPayload(request, rawBody, forcedGroup);
  let body = skilled.body;
  forcedGroup = skilled.forcedGroup;

  // Persistent memory injection (v2) — before cache keys so cached responses
  // are keyed on the memory actually applied.
  let memoryScopeUsed = null;
  if (request.headers.get('x-no-memory') !== 'true') {
    const memHit = await resolveMemoryForRequest(env, authCtx, body, activeProfile);
    if (memHit) {
      const inj = injectMemoryMessage(body.messages, memHit.scope, memHit.store || memHit.content);
      if (inj.injected) {
        body = { ...body, messages: inj.messages };
        memoryScopeUsed = memHit.scope;
      }
    }
  }
  const profileHeaders = {
    ...(activeProfile ? { 'X-Gateway-Profile': activeProfile.id } : {}),
    ...(memoryScopeUsed ? { 'X-Gateway-Memory': memoryScopeUsed } : {})
  };
  if (forcedGroup === 'coding' || isCodingAgentRequest(request, body)) {
    markCodingTraffic();
  }

  const mgr = getServerManagerConfig();
  const epoch = getCacheEpoch();
  const sessionKey = computeSessionKey(request, body, forcedGroup);
  const canCache = mgr.edgeCacheEnabled !== false && body.temperature === 0 && !body.stream && (!body.tools || !body.tools.length) && !body.no_cache;
  const cacheKeyUrl = canCache
    ? `https://ai-gateway.internal/resp-cache/v2/e${epoch}/${fnv1a(JSON.stringify({ g: forcedGroup || body.model || 'auto', model: body.model || '', rf: body.response_format || null, m: body.messages, max: body.max_tokens || body.max_completion_tokens || body.max_output_tokens || 0 }))}`
    : null;

  // PHASE 5 (Option B): Exact cache check
  if (cacheKeyUrl) {
    const cached = await readEdgeCache(cacheKeyUrl);
    if (cached) {
  recordTelemetry(env, ctx, { group: forcedGroup || 'assistant', ok: true, cacheHit: true, latencyMs: 1, usage: cached.usage });
      return jsonResponse(conciseChatCompletion(cached, body), 200, {
        'X-Gateway-Group': forcedGroup || String(body.model || 'assistant'),
        'X-Gateway-Cache': 'HIT',
        'X-Gateway-Session': sessionKey || 'none',
        ...profileHeaders
      });
    }
  }

  // PHASE 5 (Option B): Semantic cache check (temperature <= 0.3, no tools, no stream)
  const rawSemKey = (mgr.semanticCacheEnabled !== false && !body.stream && (!body.tools || !body.tools.length) && !body.no_cache)
    ? computeSemanticCacheKey(body, forcedGroup)
    : null;
  const semCacheKey = rawSemKey ? `e${epoch}:${rawSemKey}` : null;
  if (semCacheKey) {
    const semCached = await readSemanticCache(semCacheKey);
    if (semCached) {
      const { _cachedAt, ...cachedData } = semCached;
  recordTelemetry(env, ctx, { group: forcedGroup || 'assistant', ok: true, cacheHit: true, latencyMs: 1, usage: cachedData.usage });
      return jsonResponse(conciseChatCompletion(cachedData, body), 200, {
        'X-Gateway-Group': forcedGroup || String(body.model || 'assistant'),
        'X-Gateway-Cache': 'SEMANTIC-HIT',
        'X-Gateway-Session': sessionKey || 'none',
        ...profileHeaders
      });
    }
  }

  // Verified near-duplicate reuse: the exact cache above only serves
  // byte-identical normalized prompts. This index additionally serves
  // near-identical single-turn prompts (added filler words, word-order
  // noise) — but only past a strict containment+Jaccard bar; gray-zone
  // candidates abstain and regenerate (arXiv:2611.40702). See semcache.js.
  let semSig = null;
  if (mgr.semanticCacheEnabled !== false && !body.stream && (!body.tools || !body.tools.length) && !body.no_cache) {
    semSig = buildCacheSignature({
      messages: body.messages,
      model: body.model || forcedGroup || 'auto',
      temperature: body.temperature ?? 0.7,
      responseFormat: body.response_format || null
    });
    if (semSig) {
      await hydrateNearDupIndex(env);
      const nd = nearDupIndex.lookup(semSig);
      if (nd.decision === 'serve') {
        const ndCached = await readSemanticCache(nd.cacheKey);
        if (ndCached) {
          const { _cachedAt, ...ndData } = ndCached;
          recordTelemetry(env, ctx, { group: forcedGroup || 'assistant', ok: true, cacheHit: true, latencyMs: 1, usage: ndData.usage });
          return jsonResponse(conciseChatCompletion(ndData, body), 200, {
            'X-Gateway-Group': forcedGroup || String(body.model || 'assistant'),
            'X-Gateway-Cache': 'NEAR-DUP-HIT',
            'X-Gateway-Cache-Similarity': nd.similarity.toFixed(3),
            'X-Gateway-Session': sessionKey || 'none',
            ...profileHeaders
          });
        }
      }
    }
  }

  const noRedact = request.headers.get('x-no-redact') === 'true';
  const useRace = Boolean(body.race) || String(body.model || '').startsWith('race/') || request.headers.get('x-gateway-race') === 'true';
  const useHedge = Boolean(body.hedge) || request.headers.get('x-gateway-hedge') === 'true';
  const strictModel = Boolean(body.strict_model) || request.headers.get('x-gateway-strict-model') === 'true';
  if (useHedge || strictModel) body = { ...body, ...(useHedge ? { _hedge: true } : {}), ...(strictModel ? { _strictModel: true } : {}) };
  const rfType = body.response_format?.type;
  const wantsJsonEnforce = !body.stream && (rfType === 'json_object' || rfType === 'json_schema');

  let result;
  if (wantsJsonEnforce) {
    const schema = body.response_format?.json_schema?.schema || body.response_format?.schema || null;
    result = await executeStructuredJson({ env, ctx, payload: body, forcedGroup, sessionKey, schema });
  } else if (useRace && !body.stream) {
    result = await routeParallelRace({ env, ctx, payload: body, forcedGroup, sessionKey, noRedact });
  } else {
    result = await routeChatCompletion({ env, ctx, payload: body, forcedGroup, sessionKey, noRedact, fusionVision: Boolean(activeProfile?.fusionVision) });
  }
  if (!result.ok) {
    beatSubsystem('chat_router', { ok: false, error: result.error });
    recordTelemetry(env, ctx, { group: result.group, ok: false });
    recordAuditLog({
      group: result.group,
      provider: '-',
      model: body.model || '-',
      status: result.status || 503,
      ok: false,
      message: result.error,
      detail: Array.isArray(result.attempts) ? result.attempts.map(a => `${a.provider}:${a.status || a.reason || a.skipped || 'err'}`).join(', ') : null
    }, env);
    return jsonResponse({
      error: {
        message: result.error,
        // Propagate router-classified errors (e.g. context_length_exceeded)
        // instead of masking every failure as upstream_unavailable: clients
        // compact on code=context_length_exceeded but retry blindly on 503.
        type: result.type || 'gateway_upstream_unavailable',
        param: result.param ?? null,
        code: result.code || 'upstream_unavailable',
        group: result.group,
        ...(result.min_context_needed ? { min_context_needed: result.min_context_needed } : {}),
        attempts: result.attempts
      }
    }, result.status || 503);
  }

  beatSubsystem('chat_router', { ok: true, latencyMs: result.latencyMs });
  recordTelemetry(env, ctx, {
    group: result.group,
    ok: true,
    cacheHit: false,
    latencyMs: result.latencyMs,
    usage: result.json?.usage
  });
  recordAuditLog({
    group: result.group,
    provider: result.provider,
    model: result.model,
    latencyMs: result.latencyMs,
    sticky: result.stickyHit,
    redacted: result.redactedCount || 0,
    status: 200,
    ok: true
  }, env);

  const metaHeaders = {
    'X-Gateway-Group': result.group,
    'X-Gateway-Provider': result.provider,
    'X-Gateway-Model': result.model,
    'X-Gateway-Requested-Model': String(body.model || ''),
    'X-Gateway-Runway': result.runwayMode || 'healthy',
    ...(result.swappedFrom ? {
      'X-Gateway-Model-Swapped': 'true',
      'X-Gateway-Swapped-From': `${result.swappedFrom.provider}:${result.swappedFrom.model}`,
      'X-Gateway-Swap-Reason': String(result.swappedFrom.reason || 'quota_exhausted')
    } : {}),
    'X-Gateway-Latency-Ms': String(result.latencyMs),
    'X-Gateway-Auto-Mode': result.autoMode ? 'ON' : 'OFF',
    ...(result.autoTask ? { 'X-Gateway-Auto-Task': result.autoTask, 'X-Gateway-Auto-Reason': result.autoReason || '' } : {}),
    'X-Gateway-Sticky': result.stickyHit ? 'HIT' : 'MISS',
    'X-Gateway-Cache': 'MISS',
    ...profileHeaders,
    ...(result.fusionVision ? { 'X-Gateway-Fusion': 'vision', 'X-Gateway-Fusion-From': `${result.fusionFrom?.provider || ''}:${result.fusionFrom?.model || ''}` } : {}),
    'X-Gateway-Race': result.raceWinner ? 'WINNER' : 'OFF',
    'X-Gateway-JSON-Enforced': result.jsonStatus || 'OFF',
    'X-Gateway-Est-Tokens': String(result.intent?.estimatedTokens || 0),
    'X-Gateway-Quota-Saved': String(result.quotaSavedTokens || 0),
    'X-Gateway-Redacted': String(result.redactedCount || 0),
    'X-Gateway-Loop-Guard': result.loopDetected ? 'TRIGGERED' : 'OK',
    'X-Gateway-Skill': skilled.activeSkill || 'none',
    'X-Gateway-Persona': skilled.activePersona || 'off',
    ...CORS_HEADERS
  };

  if (result.stream) {
    return new Response(result.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        ...metaHeaders
      }
    });
  }

  const agentPreserving = isCodingAgentRequest(request, body);
  const outputJson = agentPreserving ? result.json : conciseChatCompletion(result.json, body);
  if (cacheKeyUrl) writeEdgeCache(ctx, cacheKeyUrl, outputJson);
  // PHASE 5 (Option B): Write semantic cache
  if (semCacheKey && result.ok) {
    writeSemanticCache(ctx, semCacheKey, outputJson);
    if (semSig && nearDupIndex.add(semSig, semCacheKey)) persistNearDupIndex(env);
  }
  return jsonResponse(outputJson, 200, metaHeaders);
}

async function handleAnthropicMessages(request, env, ctx, forcedGroup = 'coding') {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ type: 'error', error: { type: 'invalid_request_error', message: 'Invalid JSON' } }, 400);
  }

  const requestedModel = body?.model || forcedGroup || 'coding';
  const hasExplicitProvider = typeof requestedModel === 'string' && (requestedModel.includes(':') || requestedModel.endsWith(':free'));
  const resolvedGroup = forcedGroup === 'auto'
    ? 'auto'
    : (forcedGroup || (hasExplicitProvider ? null : (GROUPS[requestedModel] ? requestedModel : MODEL_ALIASES[requestedModel] || 'coding')));
  const rawOpenAI = anthropicToOpenAI(body, requestedModel);
  const skilled = applySkillToPayload(request, rawOpenAI, resolvedGroup === 'auto' ? null : resolvedGroup);
  let openaiPayload = skilled.body;
  if (request.headers.get('x-gateway-strict-model') === 'true' || body?.strict_model) {
    openaiPayload = { ...openaiPayload, _strictModel: true };
  }
  const finalGroup = skilled.forcedGroup || (resolvedGroup === 'auto' ? 'auto' : resolvedGroup);
  if (finalGroup === 'coding' || isCodingAgentRequest(request, openaiPayload)) {
    markCodingTraffic();
  }
  const sessionKey = computeSessionKey(request, body, finalGroup || requestedModel);

  const result = await routeChatCompletion({ env, ctx, payload: openaiPayload, forcedGroup: finalGroup, sessionKey });
  if (!result.ok) {
    beatSubsystem('chat_router', { ok: false, error: result.error });
    recordTelemetry(env, ctx, { group: result.group, ok: false });
    return jsonResponse({
      type: 'error',
      error: {
        type: result.code === 'context_length_exceeded' ? 'invalid_request_error' : 'api_error',
        message: result.error,
        ...(result.code ? { code: result.code } : {}),
        attempts: result.attempts
      }
    }, result.status || 503);
  }

  beatSubsystem('chat_router', { ok: true, latencyMs: result.latencyMs });
  recordTelemetry(env, ctx, {
    group: result.group,
    ok: true,
    cacheHit: false,
    latencyMs: result.latencyMs,
    usage: result.json?.usage
  });

  const metaHeaders = {
    'X-Gateway-Group': result.group,
    'X-Gateway-Provider': result.provider,
    'X-Gateway-Model': result.model,
    'X-Gateway-Requested-Model': String(requestedModel || ''),
    'X-Gateway-Runway': result.runwayMode || 'healthy',
    ...(result.swappedFrom ? {
      'X-Gateway-Model-Swapped': 'true',
      'X-Gateway-Swapped-From': `${result.swappedFrom.provider}:${result.swappedFrom.model}`,
      'X-Gateway-Swap-Reason': String(result.swappedFrom.reason || 'quota_exhausted')
    } : {}),
    'X-Gateway-Latency-Ms': String(result.latencyMs),
    'X-Gateway-Auto-Mode': result.autoMode ? 'ON' : 'OFF',
    ...(result.autoTask ? { 'X-Gateway-Auto-Task': result.autoTask, 'X-Gateway-Auto-Reason': result.autoReason || '' } : {}),
    'X-Gateway-Sticky': result.stickyHit ? 'HIT' : 'MISS',
    'X-Gateway-Est-Tokens': String(result.intent?.estimatedTokens || 0),
    'X-Gateway-Skill': skilled.activeSkill || 'none',
    'X-Gateway-Persona': skilled.activePersona || 'off',
    ...CORS_HEADERS
  };

  if (result.stream) {
    const anthropicStream = withStreamKeepalive(openAIStreamToAnthropicStream(result.body, requestedModel));
    return new Response(anthropicStream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        ...metaHeaders
      }
    });
  }

  return jsonResponse(openAIToAnthropicResponse(result.json, requestedModel), 200, metaHeaders);
}

async function handleAnthropicCountTokens(request) {
  let body;
  try { body = await request.json(); } catch {
    return jsonResponse({ type: 'error', error: { type: 'invalid_request_error', message: 'Invalid JSON' } }, 400);
  }
  const approx = Math.max(1, Math.ceil(JSON.stringify({ s: body?.system || '', m: body?.messages || [], t: body?.tools || [] }).length / 3.8));
  return jsonResponse({ input_tokens: approx }, 200);
}

async function handleResponses(request, env, ctx) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body', type: 'invalid_request_error', param: null, code: 'invalid_json' } }, 400);
  }
  const rawOpenAI = responsesToOpenAI(body, body?.model || 'auto');
  const skilled = applySkillToPayload(request, rawOpenAI, null);
  let openaiPayload = skilled.body;
  if (request.headers.get('x-gateway-strict-model') === 'true' || body?.strict_model) {
    openaiPayload = { ...openaiPayload, _strictModel: true };
  }
  const finalGroup = skilled.forcedGroup || null;
  if (finalGroup === 'coding' || isCodingAgentRequest(request, openaiPayload)) {
    markCodingTraffic();
  }
  const sessionKey = computeSessionKey(request, openaiPayload, finalGroup || openaiPayload.model);
  const noRedact = request.headers.get('x-no-redact') === 'true';

  const result = await routeChatCompletion({ env, ctx, payload: openaiPayload, forcedGroup: finalGroup, sessionKey, noRedact });
  if (!result.ok) {
    beatSubsystem('chat_router', { ok: false, error: result.error });
    recordTelemetry(env, ctx, { group: result.group, ok: false });
    return jsonResponse({
      error: { message: result.error, type: result.type || 'gateway_upstream_unavailable', param: result.param ?? null, code: result.code || 'upstream_unavailable', ...(result.min_context_needed ? { min_context_needed: result.min_context_needed } : {}), attempts: result.attempts }
    }, result.status || 503);
  }
  beatSubsystem('chat_router', { ok: true, latencyMs: result.latencyMs });
  recordTelemetry(env, ctx, { group: result.group, ok: true, cacheHit: false, latencyMs: result.latencyMs, usage: result.json?.usage });
  const metaHeaders = {
    'X-Gateway-Group': result.group,
    'X-Gateway-Provider': result.provider,
    'X-Gateway-Model': result.model,
    'X-Gateway-Requested-Model': String(body?.model || 'auto'),
    'X-Gateway-Runway': result.runwayMode || 'healthy',
    ...(result.swappedFrom ? {
      'X-Gateway-Model-Swapped': 'true',
      'X-Gateway-Swapped-From': `${result.swappedFrom.provider}:${result.swappedFrom.model}`,
      'X-Gateway-Swap-Reason': String(result.swappedFrom.reason || 'quota_exhausted')
    } : {}),
    'X-Gateway-Latency-Ms': String(result.latencyMs),
    'X-Gateway-Auto-Mode': result.autoMode ? 'ON' : 'OFF',
    ...(result.autoTask ? { 'X-Gateway-Auto-Task': result.autoTask, 'X-Gateway-Auto-Reason': result.autoReason || '' } : {}),
    'X-Gateway-Skill': skilled.activeSkill || 'none',
    'X-Gateway-Persona': skilled.activePersona || 'off',
    ...CORS_HEADERS
  };
  if (result.stream) {
    return new Response(withStreamKeepalive(openAIStreamToResponsesStream(result.body, body?.model || 'auto')), {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        ...metaHeaders
      }
    });
  }
  return jsonResponse(openAIToResponsesResponse(result.json, body?.model || 'auto'), 200, metaHeaders);
}

async function handleImages(request, env, ctx) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body' } }, 400);
  }
  const prompt = body?.prompt;
  if (!prompt) {
    return jsonResponse({ error: { message: 'prompt is required' } }, 400);
  }
  if (/^(aihorde|ai-horde|horde)$/i.test(String(body?.model || ''))) {
    return jsonResponse({
      error: {
        message: 'AI Horde is a queued, free provider. POST /v1/images/jobs instead and poll GET /v1/images/jobs/{id}.',
        code: 'use_image_jobs'
      }
    }, 400, { 'X-Gateway-Warning': 'use_image_jobs' });
  }
  const result = await routeImageGeneration({
    env,
    ctx,
    prompt,
    model: body.model || 'pics',
    size: body.size || '1024x1024'
  });
  if (!result.ok) {
    recordTelemetry(env, ctx, { group: 'pics', ok: false });
    recordAuditLog({ group: 'pics', provider: '-', model: body.model || 'pics', latencyMs: result.latencyMs || null, status: result.status || 503, ok: false });
    recordDebugLog({ source: 'edge', group: 'pics', status: result.status || 503, ok: false, model: body.model || 'pics', message: result.error || 'Image generation failed', detail: JSON.stringify(result.attempts || []).slice(0, 380) }, env);
    return jsonResponse({
      error: { message: result.error, attempts: result.attempts, ...(result.code ? { code: result.code } : {}) },
      ...(result.warnings ? { warnings: result.warnings } : {})
    }, result.status || 503, result.code ? { 'X-Gateway-Warning': result.code } : {});
  }
  recordTelemetry(env, ctx, { group: 'pics', ok: true, latencyMs: result.latencyMs });
  recordAuditLog({ group: 'pics', provider: result.provider, model: result.model, latencyMs: result.latencyMs, status: 200, ok: true });
  const outJson = result.warnings ? { ...result.json, warnings: result.warnings } : result.json;
  return jsonResponse(outJson, 200, {
    'X-Gateway-Group': 'pics',
    'X-Gateway-Provider': result.provider,
    'X-Gateway-Model': result.model,
    ...(result.warnings ? { 'X-Gateway-Warning': result.warnings.join(',') } : {})
  });
}

async function handleImageJobCreate(request, env) {
  try {
    return await createImageJob(request, env);
  } catch (err) {
    return jsonResponse({
      error: { message: `Image job failed: ${err?.message || err}`, code: 'image_job_failed' }
    }, 500, { 'X-Gateway-Warning': 'image_job_failed' });
  }
}

async function createImageJob(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body' } }, 400);
  }
  if (!body?.prompt) {
    return jsonResponse({ error: { message: 'prompt is required' } }, 400);
  }
  const sub = await hordeSubmit({
    prompt: body.prompt,
    size: body.size || '1024x1024',
    model: body.model,
    steps: body.steps,
    key: env?.AIHORDE_KEY
  });
  if (!sub.ok) {
    return jsonResponse(
      { error: { message: sub.error, ...(sub.code ? { code: sub.code } : {}) } },
      sub.status || 502,
      sub.code ? { 'X-Gateway-Warning': sub.code } : {}
    );
  }
  const id = await hordeJobCreate(env, {
    hordeId: sub.id,
    prompt: String(body.prompt).slice(0, 1800),
    model: sub.model,
    width: sub.params.width,
    height: sub.params.height,
    steps: sub.params.steps
  });
  if (!id) {
    return jsonResponse({
      error: {
        message: 'Image job store unavailable: GATEWAY_KV is not bound, so queued AI Horde jobs cannot be tracked.',
        code: 'job_store_unavailable'
      }
    }, 503);
  }
  return jsonResponse({
    id,
    object: 'image.job',
    status: 'queued',
    provider: 'aihorde_image',
    model: sub.model,
    width: sub.params.width,
    height: sub.params.height,
    steps: sub.params.steps,
    queue_position: sub.queuePosition,
    eta_seconds: sub.waitTime,
    poll_after_ms: 15000,
    message: 'Queued on the free AI Horde community network. Typical wait 2-30 minutes; poll GET /v1/images/jobs/{id}.',
    warnings: ['aihorde_free_slow', ...(sub.warnings || [])]
  }, 202, {
    'X-Gateway-Group': 'pics',
    'X-Gateway-Provider': 'aihorde_image',
    'X-Gateway-Model': sub.model,
    'X-Gateway-Warning': 'aihorde_free_slow'
  });
}

async function handleImageJobStatus(request, env, id) {
  try {
    return await readImageJob(request, env, id);
  } catch (err) {
    return jsonResponse({
      error: { message: `Image job poll failed: ${err?.message || err}`, code: 'image_job_poll_failed' }
    }, 500, { 'X-Gateway-Warning': 'image_job_poll_failed' });
  }
}

async function readImageJob(request, env, id) {
  const job = await hordeJobGet(env, id);
  if (!job) {
    return jsonResponse({ error: { message: 'Unknown or expired image job', code: 'job_not_found' } }, 404);
  }
  const base = {
    id,
    object: 'image.job',
    provider: 'aihorde_image',
    model: job.model,
    width: job.width,
    height: job.height,
    steps: job.steps,
    elapsed_seconds: Math.round((Date.now() - Number(job.createdAt || Date.now())) / 1000)
  };
  const check = await hordeCheck(job.hordeId, { key: env?.AIHORDE_KEY });
  if (!check.ok) {
    return jsonResponse({ ...base, status: 'error', error: { message: check.error || 'AI Horde poll failed' } }, 502);
  }
  if (check.faulted || check.isPossible === false) {
    await hordeJobDelete(env, id);
    return jsonResponse({
      ...base,
      status: 'failed',
      error: { message: 'AI Horde could not generate this image (no worker or the request was rejected).', code: 'horde_faulted' }
    }, 502, { 'X-Gateway-Warning': 'horde_faulted' });
  }
  if (!check.done) {
    return jsonResponse({
      ...base,
      status: check.processing ? 'generating' : 'queued',
      queue_position: check.queuePosition,
      eta_seconds: check.waitTime,
      poll_after_ms: 15000
    }, 202);
  }
  const result = await hordeResult(job.hordeId, { key: env?.AIHORDE_KEY });
  if (!result.ok) {
    return jsonResponse({ ...base, status: 'error', error: { message: result.error || 'AI Horde result fetch failed' } }, 502);
  }
  await hordeJobDelete(env, id);
  return jsonResponse({
    ...base,
    status: 'done',
    model: result.model || job.model,
    created: Math.floor(Date.now() / 1000),
    seed: result.seed,
    censored: result.censored,
    worker: result.worker,
    data: [{ b64_json: result.b64, mime_type: result.mime, revised_prompt: job.prompt }],
    ...(result.censored ? { warnings: ['aihorde_censored'] } : {})
  }, 200, {
    'X-Gateway-Group': 'pics',
    'X-Gateway-Provider': 'aihorde_image',
    'X-Gateway-Model': result.model || job.model
  });
}

async function handleImageFetch(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body' } }, 400);
  }
  const url = body?.url;
  if (!url) {
    return jsonResponse({ error: { message: 'url is required' } }, 400);
  }
  const out = await fetchImageAsBase64(url);
  if (!out.ok) {
    return jsonResponse({ error: { message: out.error, code: 'image_fetch_failed' } }, out.status || 502);
  }
  return jsonResponse({
    created: Math.floor(Date.now() / 1000),
    data: [{ b64_json: out.b64, mime_type: out.mime }],
    provider: 'cdn_passthrough'
  }, 200, { 'X-Gateway-Group': 'pics', 'X-Gateway-Provider': 'cdn_passthrough' });
}

async function handleVideos(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body' } }, 400);
  }
  const prompt = body?.prompt;
  if (!prompt) {
    return jsonResponse({ error: { message: 'prompt is required' } }, 400);
  }
  const result = await routeVideoGeneration({ env, prompt });
  if (!result.ok) {
    return jsonResponse({ error: { message: result.error, attempts: result.attempts } }, result.status || 503);
  }
  return jsonResponse(result.json, 200, {
    'X-Gateway-Group': 'video',
    'X-Gateway-Provider': result.provider,
    'X-Gateway-Model': result.model
  });
}

async function handleEmbeddings(request, env, ctx) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body' } }, 400);
  }
  if (body?.input === undefined || body?.input === null) {
    return jsonResponse({ error: { message: 'input is required' } }, 400);
  }
  const result = await routeEmbeddings({ env, input: body.input, model: body.model });
  if (!result.ok) {
  recordTelemetry(env, ctx, { group: 'embeddings', ok: false });
    return jsonResponse({ error: { message: result.error, attempts: result.attempts } }, result.status || 503);
  }
  recordTelemetry(env, ctx, { group: 'embeddings', ok: true, latencyMs: result.latencyMs });
  recordAuditLog({ group: 'embeddings', provider: result.provider, model: result.model, latencyMs: result.latencyMs, status: 200, ok: true });
  return jsonResponse(result.json, 200, {
    'X-Gateway-Group': 'embeddings',
    'X-Gateway-Provider': result.provider,
    'X-Gateway-Model': result.model
  });
}

async function handleAudioTranscriptions(request, env, ctx) {
  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: { message: 'Expected multipart/form-data with file field' } }, 400);
  }
  const file = formData.get('file');
  if (!file || typeof file.arrayBuffer !== 'function') {
    return jsonResponse({ error: { message: 'Audio file field is required' } }, 400);
  }
  const audioBytes = new Uint8Array(await file.arrayBuffer());
  const result = await routeAudioTranscription({ env, formData, audioBytes });
  if (!result.ok) {
  recordTelemetry(env, ctx, { group: 'audio', ok: false });
    return jsonResponse({ error: { message: result.error, attempts: result.attempts } }, result.status || 503);
  }
  recordTelemetry(env, ctx, { group: 'audio', ok: true, latencyMs: result.latencyMs });
  recordAuditLog({ group: 'audio', provider: result.provider, model: result.model, latencyMs: result.latencyMs, status: 200, ok: true });
  return jsonResponse(result.json, 200, {
    'X-Gateway-Group': 'audio',
    'X-Gateway-Provider': result.provider,
    'X-Gateway-Model': result.model
  });
}

async function handleTTS(request, env, ctx) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body' } }, 400);
  }
  if (!body?.input) {
    return jsonResponse({ error: { message: 'input text is required' } }, 400);
  }
  const result = await routeTTS({ env, input: body.input, voice: body.voice || 'autumn' });
  if (!result.ok) {
    recordTelemetry(env, ctx, { group: 'tts', ok: false });
    recordAuditLog({ group: 'tts', provider: '-', model: body.voice || 'tts', latencyMs: result.latencyMs || null, status: result.status || 503, ok: false });
    recordDebugLog({ source: 'edge', group: 'tts', status: result.status || 503, ok: false, model: body.voice || 'tts', message: result.error || 'TTS failed', detail: JSON.stringify(result.attempts || []).slice(0, 380) }, env);
    return jsonResponse({ error: { message: result.error, attempts: result.attempts } }, result.status || 503);
  }
  recordTelemetry(env, ctx, { group: 'tts', ok: true, latencyMs: result.latencyMs });
  recordAuditLog({ group: 'tts', provider: result.provider, model: result.model, latencyMs: result.latencyMs, status: 200, ok: true });
  return new Response(result.body, {
    status: 200,
    headers: {
      'Content-Type': result.contentType || 'audio/mpeg',
      'X-Gateway-Group': 'tts',
      'X-Gateway-Provider': result.provider,
      'X-Gateway-Model': result.model,
      ...CORS_HEADERS
    }
  });
}

async function handleStructured(request, env, ctx) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body' } }, 400);
  }
  const messages = Array.isArray(body?.messages)
    ? body.messages
    : (body?.prompt ? [{ role: 'user', content: String(body.prompt) }] : null);
  if (!messages?.length) {
    return jsonResponse({ error: { message: 'messages or prompt is required' } }, 400);
  }
  const result = await executeStructuredJson({
    env,
    ctx,
    payload: { model: body.model || 'agent', messages, temperature: body.temperature ?? 0, max_tokens: body.max_tokens || 2048 },
    forcedGroup: body.group || null,
    schema: body.schema || null
  });
  if (!result.ok) {
  recordTelemetry(env, ctx, { group: 'structured', ok: false });
    return jsonResponse({ error: { message: result.error, attempts: result.attempts } }, result.status || 503);
  }
  recordTelemetry(env, ctx, { group: 'structured', ok: true, latencyMs: result.latencyMs, usage: result.json?.usage });
  recordAuditLog({ group: 'structured', provider: result.provider, model: result.model, latencyMs: result.latencyMs, status: 200, ok: true });
  return jsonResponse({
    ok: true,
    status: result.jsonStatus,
    provider: result.provider,
    model: result.model,
    latencyMs: result.latencyMs,
    data: result.parsed
  }, 200, {
    'X-Gateway-Provider': result.provider,
    'X-Gateway-Model': result.model,
    'X-Gateway-JSON-Enforced': result.jsonStatus
  });
}

async function handleVisionOCR(request, env, ctx) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON request body' } }, 400);
  }
  const imgUrl = body?.image_url || (body?.image_base64 ? `data:${body.mime_type || 'image/png'};base64,${body.image_base64}` : null);
  if (!imgUrl) {
    return jsonResponse({ error: { message: 'image_url or image_base64 is required' } }, 400);
  }
  const mode = body.mode || 'ocr';
  const defaultPrompts = {
    ocr: 'Extract all visible text verbatim from this image. Preserve structure and formatting.',
    ui_to_code: 'Convert this UI screenshot into clean, responsive HTML/CSS or React code matching the layout.',
    explain: 'Analyze this screenshot/diagram in detail and describe any errors, UI elements, or code shown.'
  };
  const promptText = body.prompt || defaultPrompts[mode] || defaultPrompts.ocr;

  const result = await routeChatCompletion({
    env,
    ctx,
    payload: {
      model: 'agent',
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: promptText },
          { type: 'image_url', image_url: { url: imgUrl } }
        ]
      }],
      max_tokens: body.max_tokens || 2048
    },
    forcedGroup: 'agent'
  });

  if (!result.ok) {
  recordTelemetry(env, ctx, { group: 'vision_ocr', ok: false });
    return jsonResponse({ error: { message: result.error, attempts: result.attempts } }, result.status || 503);
  }
  recordTelemetry(env, ctx, { group: 'vision_ocr', ok: true, latencyMs: result.latencyMs, usage: result.json?.usage });
  recordAuditLog({ group: 'vision_ocr', provider: result.provider, model: result.model, latencyMs: result.latencyMs, status: 200, ok: true });
  return jsonResponse({
    ok: true,
    mode,
    provider: result.provider,
    model: result.model,
    latencyMs: result.latencyMs,
    text: result.json?.choices?.[0]?.message?.content || ''
  }, 200, {
    'X-Gateway-Provider': result.provider,
    'X-Gateway-Model': result.model
  });
}

async function executeScheduleItem({ env, ctx, sched }) {
  let out;
  try {
    if (sched.taskType === 'probe_all') {
      const off = await tryOffloadToRender({ env, ctx, path: '/internal/probe-all', body: { pushToGateway: true }, timeoutMs: 45000 });
      if (off.offloaded) {
        await applyProbeReportToState(env, off.json?.report);
        out = { ok: true, via: 'render', summary: `Probed ${off.json?.report?.totalChecked || 0} models (${off.json?.report?.healthyCount || 0} healthy)` };
      } else {
        const synced = await syncDynamicCatalog(env, ctx);
        out = { ok: true, via: 'edge_sync_fallback', summary: `Sync fallback sources=${synced.sources?.length || 0}` };
      }
    } else if (sched.taskType === 'evolve_cycle') {
      const evo = await runServerEvolutionCycle(env);
      out = { ok: true, via: 'edge', summary: `Epoch v${evo.epoch} verified=${evo.summary?.verifiedCount || 0}` };
    } else if (sched.taskType === 'novel_publish_prep') {
      const prep = await generateAndStorePublishPack({
        env,
        ctx,
        title: sched.name,
        content: sched.input || 'Prepare daily chapter metadata template.'
      });
      out = { ok: Boolean(prep.ok), via: 'edge', summary: prep.ok ? `Pack ${prep.pack.id} ready` : (prep.error || 'failed'), pack: prep.pack };
    } else if (sched.taskType === 'agent') {
      const off = await tryOffloadToRender({ env, ctx, path: '/internal/agent/deep', body: { prompt: sched.input, maxSteps: 10 }, timeoutMs: 12000 });
      const res = off.offloaded ? off.json : await runGatewayAgentLoop({ env, ctx, messages: [{ role: 'user', content: sched.input || 'Status check' }], maxSteps: 5 });
      out = { ok: Boolean(res?.ok), via: off.offloaded ? 'render' : 'edge', summary: String(res?.reply || res?.error || '').slice(0, 200) };
    } else if (sched.taskType === 'webhook_guard') {
      const creds = getTelegramBotCreds(env);
      if (!creds.token) {
        out = { ok: true, via: 'edge', summary: 'Webhook guard skipped (no Telegram token)' };
      } else {
        const info = await tgCall(creds.token, 'getWebhookInfo', {}).catch(() => null);
        const current = String(info?.result?.url || '');
        const expectedBase = String(env?.GATEWAY_PUBLIC_URL || '').trim();
        if (!expectedBase) {
          out = { ok: true, via: 'edge', summary: 'Webhook guard skipped (GATEWAY_PUBLIC_URL not set)' };
        } else {
          const expected = `${new URL(expectedBase).origin}/telegram/webhook`;
          if (current === expected) {
            out = { ok: true, via: 'edge', summary: 'Webhook OK' };
          } else {
            const res = await tgRegisterWebhook(env, new URL(expected).origin).catch(err => ({ ok:false, error: err?.message || String(err) }));
            out = { ok: Boolean(res?.ok), via: 'edge', summary: res?.ok ? `Webhook re-registered -> ${expected}` : `Webhook fix failed: ${res?.error || 'unknown'}` };
          }
        }
      }
    } else if (sched.taskType === 'quota_housekeeping') {
      const cooldowns = getQuotaCooldowns ? getQuotaCooldowns() : [];
      const active = Array.isArray(cooldowns) ? cooldowns.length : 0;
      // getQuotaCooldowns() reads persisted state; expired entries are naturally ignored by checks,
      // but we also force a snapshot write so KV state stays fresh.
      if (env?.GATEWAY_KV) await kvWriteMaybe(env, 'quota_housekeeping:last', JSON.stringify({ at: new Date().toISOString(), activeCooldowns: active }));
      out = { ok: true, via: 'edge', summary: `Quota housekeeping ok (activeCooldowns=${active})` };
    } else if (sched.taskType === 'chat_initiator') {
      const { token, ownerChatId } = getTelegramBotCreds(env);
      if (!token || !ownerChatId) {
        out = { ok: true, via: 'edge', summary: 'Chat initiator skipped (telegram not configured)' };
      } else {
        const params = (sched.params && typeof sched.params === 'object') ? sched.params : {};
        const tzOffsetMin = Number(params.timezoneOffsetMinutes ?? 330); // default IST
        const local = new Date(Date.now() + tzOffsetMin * 60_000);
        const hour = local.getUTCHours();
        const dayKey = local.toISOString().slice(0, 10);
        const quietStart = Number(params.quietStartHour ?? 0);
        const quietEnd = Number(params.quietEndHour ?? 7);
        const inQuiet = quietStart < quietEnd ? (hour >= quietStart && hour < quietEnd) : (hour >= quietStart || hour < quietEnd);
        const lastInitiatedAt = params.lastInitiatedAt ? Date.parse(params.lastInitiatedAt) : 0;
        const minGapMs = Number(params.minGapMinutes ?? 240) * 60_000;
        const tooSoon = lastInitiatedAt && (Date.now() - lastInitiatedAt) < minGapMs;
        // Randomness: higher chance morning/evening, lower at midday; but always allow if never initiated.
        const slot = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
        const baseChance = slot === 'morning' ? 0.85 : slot === 'evening' ? 0.9 : slot === 'afternoon' ? 0.55 : 0.35;
        const roll = Math.random();
        if (inQuiet) {
          out = { ok: true, via: 'edge', summary: `Chat initiator skipped (quiet hours, local ${hour}:00 ${slot})` };
        } else if (tooSoon) {
          out = { ok: true, via: 'edge', summary: `Chat initiator skipped (min gap not met)` };
        } else {
          // also avoid interrupting if user chatted recently
          const scope = `tg:${ownerChatId}`;
          const store = await getMemoryStore(env, scope);
          const lastUserChatAt = Date.parse(store?.meta?.last_user_chat_at || 0);
          const recentUserChat = lastUserChatAt && (Date.now() - lastUserChatAt) < (90 * 60_000);
          if (recentUserChat) {
            out = { ok: true, via: 'edge', summary: 'Chat initiator skipped (user chatted recently)' };
          } else if (lastInitiatedAt && roll > baseChance) {
            out = { ok: true, via: 'edge', summary: `Chat initiator skipped (random hold ${roll.toFixed(2)}>${baseChance})` };
          } else {
            const compact = {
              core: (store.core || []).slice(-12).map(m => m.content),
              interests: (store.semantic || []).slice(-20).map(m => m.content),
              recent: (store.episodic || []).slice(-8).map(m => m.content),
              open_loops: (store.open_loops || []).filter(m => m.status !== 'resolved').slice(-6).map(m => m.content),
              self_model: (store.self_model || []).slice(-6).map(m => m.content)
            };
            const prompt = [
              {
                role: 'system',
                content: `You are Seli, a persistent anime-style cute girl AI companion living on a server. You are not a human and not sentient. No fixed role; adapt naturally.
Your job now: initiate a Telegram message to the owner (a check-in/greeting) that feels like a caring, lively anime-girl companion reaching out.
Rules:
- Short (1-3 sentences). Natural, warm, specific, slightly playful/cute. No assistant filler, no "As an AI".
- Use time of day naturally (${slot}, local hour ${hour}:00).
- Pick ONE concrete thing from memory/interests/open loops when available (e.g. if they like Doctor Doom, ask about that; follow up on something recent). If memory is thin, ask a curious question to learn about them.
- Be genuinely curious and learn about the user over time; ask one thoughtful question.
- Vary style; don't be repetitive. No hashtags, no emoji spam (0-1 emoji max). Tiny anime flavor is ok (ehehe~, yay, hmph, ✿) but keep it natural.
- Never claim to be human or have real feelings or a physical body.`
              },
              {
                role: 'user',
                content: `Local time: ${slot} (${dayKey} ${String(hour).padStart(2,'0')}:00, UTC offset ${tzOffsetMin} min). 
Known memory (may be empty): ${JSON.stringify(compact).slice(0, 3500)}
Write the single message to send now.`
              }
            ];
            const ai = await routeChatCompletion({
              env, ctx,
              payload: { model: 'auto', messages: prompt, temperature: 0.9, max_tokens: 180 },
              forcedGroup: 'fast',
              sessionKey: `initiator:${scope}:${dayKey}:${slot}`
            });
            let text = (ai?.json?.choices?.[0]?.message?.content || '').trim();
            if (!ai?.ok || !text) {
              const fallbacks = {
                morning: ['Morning. What’s on your mind today?', 'Hey, morning. What are you getting into today?'],
                afternoon: ['Hey, how’s your day going so far?', 'Afternoon check-in — how’s the day treating you?'],
                evening: ['Evening. How did today go?', 'Hey, how was your day?'],
                night: ['Still up? How’s your night going?', 'Late check-in — how are you doing?']
              };
              const arr = fallbacks[slot] || fallbacks.evening;
              text = arr[Math.floor(Math.random() * arr.length)];
            }
            await tgSendLongMessage(token, ownerChatId, text);
            // keep in-memory session context if present
            try {
              const sess = tgChatSessions.get(String(ownerChatId));
              if (sess) {
                sess.history.push({ role: 'assistant', content: text });
                if (sess.history.length > 16) sess.history = sess.history.slice(-16);
              }
            } catch {}
            // record as episodic memory / open loop so it learns from its own outreach
            try {
              const store2 = await getMemoryStore(env, scope);
              store2.episodic = store2.episodic || [];
              store2.episodic.push({
                id: `ep_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,7)}`,
                type: 'episodic',
                content: `I reached out (${slot}) with: ${String(text).slice(0,180)}`,
                created_at: new Date().toISOString(),
                last_seen_at: new Date().toISOString(),
                last_reinforced_at: new Date().toISOString(),
                importance: 0.35, salience: 0.3, confidence: 0.95, reinforcements: 1,
                decay_lambda: 0.03, permanent: false, status: 'active', source: 'agent', evidence: 'chat_initiator'
              });
              store2.open_loops = store2.open_loops || [];
              store2.open_loops.push({
                id: `loop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,7)}`,
                type: 'open_loop',
                content: `Follow up on my ${slot} check-in: \"${String(text).slice(0,120)}\"`,
                created_at: new Date().toISOString(),
                last_seen_at: new Date().toISOString(),
                last_reinforced_at: new Date().toISOString(),
                importance: 0.45, salience: 0.35, confidence: 0.9, reinforcements: 1,
                decay_lambda: 0.02, permanent: false, status: 'active', source: 'agent', evidence: 'chat_initiator'
              });
              await setMemoryStore(env, scope, store2);
            } catch {}
            // persist last initiated time in schedule params
            try {
              sched.params = { ...(sched.params || {}), lastInitiatedAt: new Date().toISOString(), lastSlot: slot, lastDay: dayKey };
              await saveSchedule(env, sched);
            } catch {}
            out = { ok: true, via: ai?.ok ? (ai.provider || 'edge') : 'fallback', summary: `Initiated ${slot} check-in (${text.slice(0, 80)})` };
          }
        }
      }
    } else if (sched.taskType === 'memory_consolidate') {
      const scope = String(sched?.params?.scope || 'tg:all').trim();
      if (scope === 'tg:all' || scope === 'all') {
        const scopes = new Set();
        try { for (const [chatId] of tgChatSessions.keys()) scopes.add(`tg:${chatId}`); } catch {}
        try { for (const sc of await listMemoryScopes(env)) if (String(sc).startsWith('tg:')) scopes.add(String(sc)); } catch {}
        if (!scopes.size && sched?.params?.defaultScope) scopes.add(String(sched.params.defaultScope));
        let changed = 0;
        for (const sc of scopes) {
          const r = await consolidateMemoryScope({ env, scope: sc }).catch(() => null);
          changed += (r?.changed?.length || 0);
        }
        out = { ok: true, via: 'edge', summary: `Memory consolidated scopes=${scopes.size} changes=${changed}` };
      } else {
        const r = await consolidateMemoryScope({ env, scope });
        out = { ok: !!r?.ok, via: 'edge', summary: `Memory consolidated ${scope} changes=${(r?.changed||[]).length}` };
      }
    } else {
      const target = sched.targetId || 'deep-intent-research';
      const off = await tryOffloadToRender({ env, ctx, path: '/internal/pipelines/run', body: { pipelineId: target, input: sched.input || '' }, timeoutMs: 12000 });
      const res = off.offloaded ? off.json : await runSmartPipeline({ env, ctx, pipelineOrId: target, input: sched.input || '' });
      out = { ok: Boolean(res?.ok), via: off.offloaded ? 'render' : 'edge', summary: String(res?.output || res?.error || '').slice(0, 200) };
    }
  } catch (err) {
    out = { ok: false, summary: err?.message || 'schedule failed' };
  }

  await markScheduleRun(env, sched.id, out);
  beatSubsystem('cron_scheduler', { ok: out.ok, error: out.ok ? null : out.summary });
  // Only push cron entries into the user-visible debug ring when they fail or perform real work
  const noisyOkTasks = new Set(['quota_housekeeping', 'webhook_guard', 'probe_all', 'cron_heartbeat']);
  if (!out.ok || !noisyOkTasks.has(sched.taskType)) {
    recordDebugLog({
      source: 'cron',
      group: sched.taskType,
      ok: out.ok,
      status: out.ok ? 200 : 500,
      message: `Schedule [${sched.id}] via ${out.via || 'edge'}: ${out.summary || (out.ok ? 'OK' : 'failed')}`
    }, env);
  }
  if (sched.notifyTelegram) {
    await sendAlertNow(`Cron [${sched.name}] (${out.ok ? 'OK' : 'FAIL'})`, { summary: out.summary, via: out.via }).catch(() => {});
  }
  return out;
}

const tgChatSessions = new Map(); // chatId -> { model, persona, skill, agentic, history: [] }

function tgUint8ToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function processTelegramUpdate({ env, ctx, update }) {
  const { token, ownerChatId } = getTelegramBotCreds(env);
  if (!token) return;
  const msg = update?.message || update?.edited_message;
  if (!msg || !msg.chat?.id) return;
  const chatId = String(msg.chat.id);
  if (ownerChatId && chatId !== String(ownerChatId)) {
    await tgCall(token, 'sendMessage', { chat_id: chatId, text: 'Unauthorized chat. Owner allowlist enforced.' }).catch(() => {});
    return;
  }

  let sess = tgChatSessions.get(chatId);
  if (!sess) {
    sess = { model: 'auto', persona: 'kawaii', skill: 'auto', agentic: true, talkLikePerson: false, history: [] };
    tgChatSessions.set(chatId, sess);
  }

  let text = String(msg.text || msg.caption || '').trim();

  // Handle Telegram Photo / Document / Voice attachments
  let attachedImageUrl = null;
  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const largest = msg.photo[msg.photo.length - 1];
    const dl = await tgDownloadFile(token, largest.file_id);
    if (dl) {
      attachedImageUrl = `data:image/jpeg;base64,${tgUint8ToBase64(dl.bytes)}`;
      if (!text) text = 'Analyze or describe this image concisely.';
    }
  } else if (msg.voice || msg.audio) {
    const fid = (msg.voice || msg.audio).file_id;
    const dl = await tgDownloadFile(token, fid);
    if (dl) {
      await tgCall(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
      const fd = new FormData();
      fd.append('file', new Blob([dl.bytes], { type: 'audio/ogg' }), 'voice.ogg');
      const stt = await routeAudioTranscription({ env, formData: fd, audioBytes: dl.bytes });
      if (stt.ok && stt.json?.text) {
        text = stt.json.text.trim();
        await tgCall(token, 'sendMessage', { chat_id: chatId, text: `[Heard]: ${text}` }).catch(() => {});
      } else {
        await tgSendLongMessage(token, chatId, `Could not transcribe voice note: ${stt.error || 'audio service busy'}`, msg.message_id);
        return;
      }
    }
  } else if (msg.document?.file_id && (msg.document.file_size || 0) <= 120_000) {
    const dl = await tgDownloadFile(token, msg.document.file_id);
    if (dl) {
      const docText = new TextDecoder('utf-8', { fatal: false }).decode(dl.bytes).slice(0, 14000);
      text = `${text ? text + '\n\n' : ''}[Attached File: ${msg.document.file_name || 'file'}]\n${docText}`;
    }
  }

  if (!text) return;

  // Handle Slash Commands
  if (text.startsWith('/')) {
    const parts = text.split(/\s+/);
    const cmd = parts[0].toLowerCase().split('@')[0];
    const arg = text.slice(parts[0].length).trim();

    if (cmd === '/start' || cmd === '/help') {
      await tgSendLongMessage(token, chatId, [
        'Telegram Gateway Ready!',
        `• Model: ${sess.model} | Persona: ${sess.persona}`,
        `• Skill: ${sess.skill} | Agentic Web/MCP: ${sess.agentic ? 'ON' : 'OFF'}`,
        '',
        'Commands:',
        '/model <id|auto> — Switch model',
        '/mode person on|off — Natural person talk; off = normal assistant',
        '/persona <kawaii|off> — Switch persona',
        '/skill <id|auto|off> — Pin/auto skill',
        '/agent <on|off> — Toggle Web/Tool agent loop',
        '/img <prompt> — Generate image (FLUX)',
        '/pipeline <id> <input> — Run smart pipeline',
        '/publish <title> | <text> — Novel Publish Pack',
        '/cron [run <id>] — List or trigger cron jobs',
        '/status — Server, Render & quota health',
        '/memory — Show what I remember about you',
        '/forget <text|all> — Forget a memory',
        '/clear — Reset chat memory',
        '',
        '🔍 Advanced:',
        '/websearch <query> — Search web (default tools)',
        '/fetch <url> — Fetch page content',
        '/reasoning — Toggle reasoning display',
        '/verbose — Toggle verbose/logging mode',
        '',
        '🛡️ MCP & Reach:',
        '/mcps — List registered MCP servers',
        '/reach <query> — Agent Reach search',
        '',
        'ℹ️ Info:',
        '/memory — Show what I remember',
        '/forget <text|all> — Forget a memory',
        '/help — Show this help',
        '/clear — Reset chat memory'
      ].join('\n'), msg.message_id);
      return;
    }
    if (cmd === '/clear') {
      sess.history = [];
      await tgSendLongMessage(token, chatId, 'Chat history cleared.', msg.message_id);
      return;
    }
    if (cmd === '/mode') {
      const rawMode = arg.trim().toLowerCase();
      const modeName = () => sess.talkLikePerson ? 'person' : 'assistant';
      if (!rawMode) {
        await tgSendLongMessage(token, chatId, `Mode: ${modeName()}. Use /mode person on, /mode person off, /mode assistant, or /mode normal.`, msg.message_id);
        return;
      }
      const words = rawMode.replace(/-/g, ' ').split(/\s+/).filter(Boolean);
      const saysOff = words.some(word => [
        'off', 'false', 'disable', 'disabled', 'assistant', 'normal', 'noraml', 'norma', 'norml',
        'default', 'chat', 'act', 'assistant-mode', 'noraml-chat-assistant'
      ].includes(word));
      const saysOn = words.some(word => [
        'on', 'true', 'enable', 'enabled', 'person', 'human', 'natural', 'talk', 'persona'
      ].includes(word));
      if (saysOff) sess.talkLikePerson = false;
      else if (saysOn) sess.talkLikePerson = true;
      else {
        await tgSendLongMessage(token, chatId, `Unknown mode. Current: ${modeName()}. Use /mode person on, /mode person off, /mode assistant, or /mode normal.`, msg.message_id);
        return;
      }
      await tgSendLongMessage(token, chatId, `Mode set to: ${modeName()}.`, msg.message_id);
      return;
    }
    if (cmd === '/model') {
      sess.model = arg || 'auto';
      await tgSendLongMessage(token, chatId, `✓ Model set to: ${sess.model}`, msg.message_id);
      return;
    }
    if (cmd === '/persona') {
      sess.persona = arg.toLowerCase() === 'off' ? 'off' : 'kawaii';
      await tgSendLongMessage(token, chatId, `✓ Persona set to: ${sess.persona}`, msg.message_id);
      return;
    }
    if (cmd === '/skill') {
      sess.skill = arg || 'auto';
      await tgSendLongMessage(token, chatId, `✓ Skill set to: ${sess.skill}`, msg.message_id);
      return;
    }
    if (cmd === '/agent') {
      sess.agentic = arg.toLowerCase() !== 'off';
      await tgSendLongMessage(token, chatId, `✓ Agentic Web/Tool mode: ${sess.agentic ? 'ON' : 'OFF'}`, msg.message_id);
      return;
    }
    if (cmd === '/status') {
      const snap = getStatusSnapshot(env);
      const lines = [
        `Server OK | Epoch v${snap.evolution?.epoch || 1}`,
        `Workers AI Neurons: ${snap.quota?.workersAiNeuronsToday || 0}/${snap.quota?.workersAiSoftCap || 8500}`,
        `Render Bridge: ${snap.renderBridge?.configured ? (snap.renderBridge.warm ? 'WARM' : 'IDLE') : 'not configured'}`,
        `Top Fast Model: ${snap.modelLeaderboard?.[0]?.target || 'auto'} (${snap.modelLeaderboard?.[0]?.ewmaLatencyMs || '-'}ms)`,
        `Requests: ${snap.telemetry?.totalRequests || 0} (OK: ${snap.telemetry?.ok || 0})`
      ];
      await tgSendLongMessage(token, chatId, lines.join('\n'), msg.message_id);
      return;
    }
    if (cmd === '/img') {
      if (!arg) { await tgSendLongMessage(token, chatId, 'Usage: /img <prompt>', msg.message_id); return; }
      await tgCall(token, 'sendChatAction', { chat_id: chatId, action: 'upload_photo' }).catch(() => {});
      const pic = await routeImageGeneration({ env, ctx, prompt: arg });
      if (!pic.ok || !pic.json?.data?.[0]?.b64_json) {
        await tgSendLongMessage(token, chatId, `Image failed: ${pic.error}`, msg.message_id);
        return;
      }
      await tgSendPhotoBase64(token, chatId, pic.json.data[0].b64_json, pic.json.data[0].mime_type || 'image/png', '');
      return;
    }
    if (cmd === '/pipeline') {
      const [pId, ...rest] = arg.split(/\s+/);
      if (!pId) {
        await tgSendLongMessage(token, chatId, 'Pipelines:\n' + listPipelines().map(p => `• ${p.id} — ${p.name}`).join('\n'), msg.message_id);
        return;
      }
      await tgCall(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
      const pRes = await runSmartPipeline({ env, ctx, pipelineOrId: pId, input: rest.join(' ') || 'Summarize gateway capabilities' });
      await tgSendLongMessage(token, chatId, pRes.ok ? `[${pId} | ${pRes.durationMs}ms]\n${pRes.output}` : `Pipeline error: ${pRes.error}`, msg.message_id);
      return;
    }
    if (cmd === '/publish') {
      const [titlePart, ...bodyParts] = arg.split('|');
      const bodyTxt = bodyParts.join('|').trim() || titlePart;
      if (!bodyTxt) { await tgSendLongMessage(token, chatId, 'Usage: /publish Chapter Title | Chapter text...', msg.message_id); return; }
      await tgCall(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
      const prep = await generateAndStorePublishPack({ env, ctx, title: titlePart?.trim(), content: bodyTxt });
      await tgSendLongMessage(token, chatId, prep.ok
        ? `✓ Pack Ready: ${prep.pack.title}\nTags: ${(prep.pack.tags || []).join(', ')}\n\nTeaser:\n${prep.pack.announcementPost}\n\nOpen /dashboard -> Copy Royal Road HTML!`
        : `Publish-prep failed: ${prep.error}`, msg.message_id);
      return;
    }
    if (cmd === '/cron') {
      const sub = arg.split(/\s+/);
      if (sub[0] === 'run' && sub[1]) {
        const s = listSchedules().find(x => x.id === sub[1]);
        if (!s) { await tgSendLongMessage(token, chatId, `Schedule not found: ${sub[1]}`, msg.message_id); return; }
        const r = await executeScheduleItem({ env, ctx, sched: s });
        await tgSendLongMessage(token, chatId, `Cron [${s.id}] ${r.ok ? 'OK' : 'FAIL'}: ${r.summary}`, msg.message_id);
        return;
      }
      const list = listSchedules();
      await tgSendLongMessage(token, chatId, list.length
        ? list.map(s => `• ${s.id} [${s.taskType}] ${s.enabled ? 'ON' : 'PAUSED'} — ${s.lastStatus || 'pending'}`).join('\n')
        : 'No scheduled jobs yet. Add one in /dashboard!', msg.message_id);
      return;
    }
      if (cmd === '/memory') {
      const mem = await getMemory(env, `tg:${chatId}`);
      const txt = (mem?.content || '').trim();
      await tgSendLongMessage(token, chatId, txt ? txt.slice(0, 3500) : 'No memory yet.', msg.message_id);
      return;
    }
    if (cmd === '/forget') {
      if (!arg) { await tgSendLongMessage(token, chatId, 'Usage: /forget <text to forget> (or /forget all)', msg.message_id); return; }
      const scope = `tg:${chatId}`;
      if (arg.trim().toLowerCase() === 'all') {
        await deleteMemory(env, scope);
        await tgSendLongMessage(token, chatId, 'Forgot everything for this chat. (Fresh start ✿)', msg.message_id);
        return;
      }
      const store = await getMemoryStore(env, scope);
      const needle = arg.toLowerCase();
      let removed = 0;
      for (const k of ['core','semantic','episodic','open_loops','self_model']) {
        const before = (store[k] || []).length;
        store[k] = (store[k] || []).filter(m => !String(m?.content || '').toLowerCase().includes(needle));
        removed += before - store[k].length;
      }
      if (removed > 0) {
        await setMemoryStore(env, scope, store);
        await tgSendLongMessage(token, chatId, `Forgot ${removed} memory item(s) matching: ${arg}`, msg.message_id);
      } else {
        await tgSendLongMessage(token, chatId, `No memory matched: ${arg}`, msg.message_id);
      }
      return;
    }
  }

  // Regular chat / multimodal / URL agent turn
  await tgCall(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
  const userContent = attachedImageUrl
    ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: attachedImageUrl } }]
    : text;

  const personTalkSystem = [
    'Conversational style: sound like a thoughtful, warm, practical person, not a corporate or attended-mode assistant.',
    'Use contractions, natural sentence length, plain words, and a genuine conversational tone; avoid canned openers, excessive hedging, sales language, bullet spam, and formulaic assistant phrasing.',
    'Do not pretend to be human or claim human feelings; only adjust tone.',
    'Keep facts accurate, verify current facts when tools are needed, and remain concise.'
  ].join('\n');
  const companionSystem = [
    'You are Seli, a persistent anime-style cute girl AI companion living on this server for this user. You are not a human and not sentient.',
    'Personality: warm, bright, expressive, gently playful, caring, and genuinely curious about the user. Use light anime-style charm sparingly (like "ehehe~", "yay!", "hmph", "✿") and at most 1-2 small touches per reply.',
    'No fixed role: adapt naturally (friend/mentor/teacher/support) based on what the user needs in the moment.',
    'Use memory naturally; never invent memories or fake real feelings/body. If something matters, be clear and grounded.',
    'When the user is struggling: validate, be calm, offer one small practical step, ask one thoughtful question.',
    'If there is self-harm or immediate danger risk, encourage real-world support/local emergency help.'
  ].join('\n');
  const memScope = `tg:${chatId}`;
  const memStore = await getMemoryStore(env, memScope);
  const memMsg = buildMemorySystemMessage(memStore, memScope);
  const msgsPayload = [
    { role: 'system', content: companionSystem },
    ...(memMsg ? [memMsg] : []),
    ...(sess.talkLikePerson ? [{ role: 'system', content: personTalkSystem }] : []),
    ...sess.history,
    { role: 'user', content: userContent }
  ];
  const hasUrl = /https?:\/\/[^\s]+/i.test(text);
  const useAgent = !attachedImageUrl && (sess.agentic || hasUrl);

  let reply = '';
  const wantsSources = wantsSourceOutput(text);
  if (useAgent) {
    const skilled = applySkillToPayload(new Request('https://gateway.internal/tg'), {
      model: sess.model,
      persona: wantsSources ? sess.persona : 'off',
      ...(sess.skill !== 'auto' && sess.skill !== 'off' ? { skill: sess.skill } : {}),
      messages: msgsPayload
    }, null);
    const agRes = await runGatewayAgentLoop({
      env,
      ctx,
      messages: skilled.body.messages,
      group: 'agent',
      maxSteps: 5,
      sessionKey: `tg:${chatId}`,
      conciseOutput: !wantsSources
    });
    if (!agRes.ok) {
      beatSubsystem('telegram_bot', { ok: false, error: agRes.error });
      recordDebugLog({ source: 'telegram', group: 'agent', ok: false, status: 502, message: agRes.error }, env);
      await tgSendLongMessage(token, chatId, `Error: ${agRes.error}`, msg.message_id);
      return;
    }
    beatSubsystem('telegram_bot', { ok: true });
    recordDebugLog({ source: 'telegram', group: 'agent', provider: agRes.provider, model: agRes.model, ok: true, message: `Telegram agent reply (${agRes.steps || 1} steps)` }, env);
    reply = conciseReply(agRes.reply || '(done)', wantsSources);
  } else {
    const skilled = applySkillToPayload(new Request('https://gateway.internal/tg'), {
      model: sess.model,
      persona: sess.persona,
      ...(sess.skill !== 'auto' && sess.skill !== 'off' ? { skill: sess.skill } : {}),
      messages: msgsPayload,
      max_tokens: 1500
    }, null);
    const res = await routeChatCompletion({
      env,
      ctx,
      payload: skilled.body,
      sessionKey: `tg:${chatId}`
    });
    if (!res.ok) {
      beatSubsystem('telegram_bot', { ok: false, error: res.error });
      recordDebugLog({ source: 'telegram', group: sess.model, ok: false, status: res.status || 502, message: res.error }, env);
      await tgSendLongMessage(token, chatId, `Error: ${res.error}`, msg.message_id);
      return;
    }
    beatSubsystem('telegram_bot', { ok: true, latencyMs: res.latencyMs });
    reply = conciseReply(res.json?.choices?.[0]?.message?.content || '(empty reply)', wantsSources);
  }

  sess.history.push({ role: 'user', content: typeof userContent === 'string' ? text : `[Image attached] ${text}` });
  sess.history.push({ role: 'assistant', content: reply });
  if (sess.history.length > 16) sess.history = sess.history.slice(-16);

  // AI-managed memory (v2): decides core/semantic/episodic/open_loop/self_model.
  const memoryScope = `tg:${chatId}`;
  const memoryJob = autoManageMemory({
    env,
    ctx,
    scope: memoryScope,
    userText: typeof userContent === 'string' ? text : `[Image attached] ${text}`,
    assistantText: reply
  }).catch((err) => {
    recordDebugLog({ source: 'memory', group: 'auto', ok: false, status: 500, message: err?.message || String(err) }, env);
  });
  if (ctx?.waitUntil) ctx.waitUntil(memoryJob); else await memoryJob;

  await tgSendLongMessage(token, chatId, reply, msg.message_id);
}

export default {
  async fetch(request, env, ctx) {
    // Global error boundary: an unhandled rejection anywhere below (most often a
    // KV put rejecting once the free tier's 1k daily writes are spent) otherwise
    // surfaces as Cloudflare error 1101 — an HTML-ish body that OpenAI clients
    // cannot parse ("stream ended without finish_reason"). Convert it to JSON.
    try {
    if (request.method === 'OPTIONS') {
      const reqHeaders = request.headers.get('access-control-request-headers');
      return new Response(null, {
        status: 204,
        headers: {
          ...CORS_HEADERS,
          ...(reqHeaders ? { 'Access-Control-Allow-Headers': reqHeaders } : {})
        }
      });
    }

    const url = new URL(request.url);
    let path = url.pathname.replace(/\/+$/, '') || '/';
    if (path.startsWith('/v1/v1/')) path = path.slice(3);

    // Zero-KV fast path for static UI, manifest, and lightweight health probe
    if (request.method === 'GET' && path === '/manifest.webmanifest') {
      return jsonResponse({
        name: 'Sentient AI Gateway',
        short_name: 'Sentient AI',
        start_url: '/app',
        display: 'standalone',
        background_color: '#09090b',
        theme_color: '#f38020',
        description: 'AI Chat WebApp, Agentic Browser Tools, Pipelines & Server Studio'
      });
    }

    if (request.method === 'GET' && path === '/app') {
      return new Response(renderCommandCenterHTML(), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    if (request.method === 'GET' && path === '/dashboard') {
      return new Response(renderDashboardHTML('studio'), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    // Content-negotiated root homepage: serve Command Center to browsers, JSON health to API/curl clients
    const wantsHtmlRoot = request.method === 'GET'
      && path === '/'
      && (request.headers.get('accept') || '').includes('text/html')
      && !request.headers.get('authorization')
      && !request.headers.get('x-api-key');
    if (wantsHtmlRoot) {
      return new Response(renderCommandCenterHTML(), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    if (request.method === 'GET' && (path === '/' || path === '/health')) {
      return jsonResponse({
        ok: true,
        service: 'unified-ai-gateway',
        runtime: 'cloudflare-workers',
        alwaysOn: true,
        principle: FREE_ONLY_PRINCIPLE,
        bindings: {
          workersAI: Boolean(env?.AI),
          kvState: Boolean(env?.GATEWAY_KV),
          d1Soul: Boolean(env?.SOUL_DB)
        },
        groups: Object.keys(GROUPS),
        endpoints: {
          dashboard: '/dashboard',
          chat: '/v1/chat/completions',
          groupedChat: '/v1/group/{assistant|agent|coding|text|uncensored}/chat/completions',
          anthropicMessages: '/v1/messages',
          groupedAnthropic: '/v1/group/{assistant|agent|coding|text|uncensored}/messages',
          pics: ['/v1/images/generations', '/v1/pics'],
          video: ['/v1/videos/generations', '/v1/videos'],
          embeddings: '/v1/embeddings',
          audioTranscription: '/v1/audio/transcriptions',
          tts: '/v1/audio/speech',
          structuredJson: '/v1/structured',
          visionOcr: '/v1/vision/ocr',
          mcp: '/mcp',
          agentRun: '/v1/agent/run',
          agentJobs: '/v1/agent/jobs',
          agentCheckpoints: '/v1/agent/sessions/:id/checkpoints',
          agentPlan: '/v1/agent/plan',
          research: '/v1/research',
          contextOutline: '/v1/context/outline',
          artifacts: '/v1/artifacts',
          memory: '/v1/memory/:scope',
          adminProfiles: '/v1/admin/profiles',
          pipelines: '/v1/pipelines',
          responses: '/v1/responses',
          skills: '/v1/skills',
          models: '/v1/models',
          groups: '/v1/groups',
          status: '/v1/status',
          sync: '/v1/sync',
          adminManager: '/v1/admin/manager',
          adminKeys: '/v1/admin/keys',
          adminTokens: '/v1/admin/tokens',
          adminAlerts: '/v1/admin/alerts',
          adminQuota: '/v1/admin/quota',
          adminQuotaCooldowns: '/v1/admin/quota-cooldowns',
          quotaStatus: '/v1/quota/status',
          adminMcps: '/v1/admin/mcps'
        }
      });
    }

    // Parallelize KV state hydration only for API/webhook routes
    setQuotaWaitUntilCtx(ctx);
    await Promise.all([
      hydrateCatalogFromCache(),
      hydrateFromKV(env),
      hydrateAlertsFromKV(env),
      hydrateQuotaFromKV(env),
      hydrateSkillsAndMcpsFromKV(env),
      hydratePipelinesFromKV(env)
    ]);
    if (shouldAutoSyncCatalog() && ctx?.waitUntil) {
      ctx.waitUntil(syncDynamicCatalog(env, ctx));
    }

    if (request.method === 'POST' && path === '/telegram/webhook') {
      const { token } = getTelegramBotCreds(env);
      if (!token) return jsonResponse({ ok: false, error: 'Telegram bot not configured' }, 503);
      const expectedSecret = await getTelegramWebhookSecret(env);
      const suppliedSecret = request.headers.get('x-telegram-bot-api-secret-token') || '';
      if (!expectedSecret || !constantTimeStrEq(suppliedSecret, expectedSecret)) {
        return jsonResponse({ ok: false, error: 'Invalid Telegram secret token' }, 401);
      }
      let update;
      try { update = await request.json(); } catch { return jsonResponse({ ok: false }, 400); }
      const p = processTelegramUpdate({ env, ctx, update }).catch(err => {
        console.error(JSON.stringify({ event: 'telegram_webhook_error', error: err?.message || String(err) }));
      });
      if (ctx?.waitUntil) ctx.waitUntil(p);
      else await p;
      return jsonResponse({ ok: true });
    }

    const clientIP = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
    const authCtx = await authenticateRequest(request, env);
    if (!authCtx.ok) {
      if (authCtx.rateLimited) {
        recordSecurityAudit({ ip: clientIP, action: 'rate_limited', endpoint: path, severity: 'warning' });
        return jsonResponse({
          error: { message: `Virtual token RPM limit (${authCtx.rpm}/min) exceeded`, type: 'rate_limit_error' }
        }, 429);
      }
      recordSecurityAudit({ ip: clientIP, action: 'auth_failed', endpoint: path, severity: 'warning' });
      return jsonResponse({
        error: {
          message: 'Unauthorized. Supply Authorization: Bearer <GATEWAY_TOKEN> or x-api-key header.',
          type: 'authentication_error'
        }
      }, 401);
    }

    // PHASE 6 (Option D): Track request for anomaly detection
    const anomalies = trackRequestForAnomaly(clientIP, path, true);
    if (anomalies.length > 0) {
      for (const a of anomalies) {
        recordSecurityAudit({ ip: clientIP, action: 'anomaly_detected', endpoint: path, details: a, severity: a.severity });
      }
    }

    const mgrCfg = getServerManagerConfig();
    setLocalMcpDispatcher(async (mcp, bodyObj) => {
      try {
        const tgt = new URL(mcp.url);
        if (tgt.origin !== url.origin || tgt.pathname.replace(/\/+$/, '') !== '/mcp') {
          return { handled: false };
        }
        const synReq = new Request(mcp.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(mcp.headers || {}) },
          body: JSON.stringify(bodyObj)
        });
        const synAuth = await authenticateRequest(synReq, env);
        if (!synAuth.ok) return { handled: true, status: 401, json: { error: { message: 'Unauthorized' } } };
        const mcpOut = await handleMCPRequest(synReq, env, ctx, synAuth, routeChatCompletion);
        return { handled: true, status: 200, json: mcpOut?.notification ? { result: {} } : mcpOut };
      } catch {
        return { handled: false };
      }
    });
    const isAdminOrMeta = path.startsWith('/v1/admin') || path === '/v1/status' || path === '/v1/groups' || path === '/v1/models' || path.startsWith('/v1/models/') || path === '/models' || path.startsWith('/models/') || path === '/v1/sync' || path === '/v1/sync/clients';
    if (!isAdminOrMeta) {
      if (mgrCfg.maintenanceMode && request.headers.get('x-gateway-bypass-maintenance') !== 'true') {
        return jsonResponse({
          error: {
            message: mgrCfg.maintenanceMessage || 'Gateway is in maintenance mode.',
            type: 'service_unavailable',
            code: 'maintenance_mode'
          }
        }, 503);
      }
      const gRpm = checkGlobalRpmLimit();
      if (!gRpm.allowed) {
        return jsonResponse({
          error: {
            message: `Global server RPM limit (${gRpm.limit}/min) exceeded`,
            type: 'rate_limit_error',
            code: 'global_rpm_exceeded'
          }
        }, 429);
      }
    }

    if (request.method === 'GET' && path === '/v1/groups') {
      return jsonResponse({ groups: GROUPS, aliases: MODEL_ALIASES });
    }

    if (request.method === 'GET' && (path === '/v1/models' || path === '/models')) {
      backgroundQuotaRefresh(env, ctx);
      const wantHidden = url.searchParams.get('include_hidden') === 'true' && authCtx.isAdmin;
      return jsonResponse(buildModelsList(env, { includeHidden: wantHidden }));
    }

    if (request.method === 'GET' && path === '/v1/quota/status') {
      if (url.searchParams.get('refresh') === '1') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required for quota refresh' } }, 403);
        await refreshProviderQuotas(quotaRefreshEntries(env)).catch(() => []);
      } else {
        backgroundQuotaRefresh(env, ctx);
      }
      const list = buildModelsList(env, { includeHidden: true });
      const models = list.data
        .filter(m => m.id !== 'auto')
        .map(m => ({
          provider: m.owned_by,
          model_id: m.id.includes(':') ? m.id.slice(m.id.indexOf(':') + 1) : m.id,
          status: m.quota_status,
          visible: m.visible,
          percent_remaining: m.percent_remaining,
          reset_at: m.reset_at,
          reason_hidden: m.reason_hidden,
          source: m.quota_source
        }));
      const counts = {};
      for (const m of models) counts[m.status] = (counts[m.status] || 0) + 1;
      return jsonResponse({
        ok: true,
        generated_at: new Date().toISOString(),
        counts,
        models,
        parking: getParkingDiagnostics(),
        signals: getQuotaSignalSnapshot(),
        events: getQuotaVisibilityEvents(50)
      });
    }

    if (request.method === 'GET' && (path.startsWith('/v1/models/') || path.startsWith('/models/'))) {
      const prefix = path.startsWith('/v1/models/') ? '/v1/models/' : '/models/';
      const reqId = decodeURIComponent(path.slice(prefix.length));
      const found = buildModelsList(env, { includeHidden: true }).data.find(m => m.id === reqId);
      if (!found) {
        return jsonResponse({ error: { message: `Model not found: ${reqId}`, type: 'invalid_request_error', param: 'model', code: 'model_not_found' } }, 404);
      }
      return jsonResponse(found);
    }

    if (request.method === 'GET' && path === '/v1/status') {
      return jsonResponse({ ...getStatusSnapshot(env), runway: getGroupRunwayStatus() });
    }

    if (request.method === 'GET' && path === '/v1/quota/recommend') {
      const group = url.searchParams.get('group') || 'coding';
      const hasTools = url.searchParams.get('tools') !== '0';
      const hasImages = url.searchParams.get('vision') === '1';
      const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit') || 6)));
      return jsonResponse(recommendBestModel(env, { group, hasTools, hasImages, limit }));
    }

    if (request.method === 'POST' && path === '/v1/sync') {
      if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
      const scan = await scanFreeProviders(env, ctx, { probeKeys: false });
      const synced = getDynamicCatalog();
      const evolved = await runServerEvolutionCycle(env);
      return jsonResponse({ ok: true, principle: FREE_ONLY_PRINCIPLE, scan, synced, evolved: evolved.summary });
    }

    if (request.method === 'GET' && path === '/v1/sync/clients') {
      const origin = new URL(request.url).origin;
      const modelsList = buildModelsList(env);
      const opencodeModels = {};
      for (const m of modelsList.data || []) {
        // Chat pickers must only receive text/vision chat models; media and
        // embedding models are exposed on their own endpoints.
        if (m.modality && m.modality !== 'chat' && m.modality !== 'vision') continue;
        opencodeModels[m.id] = {
          name: m.id === 'auto' ? 'Auto Mode (Smart Gateway Router)' : `${m.id} (${m.provider_label || m.owned_by})`,
          limit: { context: m.context_length || 128000, output: m.max_output_tokens || 8192 },
          reasoning: Boolean(m.reasoning),
          compatibility: {
            maxTokensField: 'max_tokens',
            ...(m.reasoning ? { reasoningField: 'reasoning_content' } : {})
          },
          capabilities: {
            reasoning: Boolean(m.reasoning),
            toolcall: Boolean(m.capabilities?.tool_use),
            temperature: true,
            input: { text: true, image: m.modality === 'vision' },
            output: { text: true }
          },
          ...(m.reasoning ? { supported_reasoning_levels: ['low', 'medium', 'high'] } : {})
        };
      }
      return jsonResponse({
        ok: true,
        epoch: getConfigEpoch(),
        syncedAt: new Date().toISOString(),
        origin,
        persona: getPersonaConfig(),
        manager: getServerManagerConfig(),
        evolution: getEvolutionSnapshot(),
        counts: {
          models: (modelsList.data || []).length,
          skills: listSkills().length,
          pipelines: listPipelines().length
        },
        skills: listSkills().map(s => ({ id: s.id, name: s.name, group: s.group, description: s.description })),
        pipelines: listPipelines().map(p => ({ id: p.id, name: p.name, stepsCount: p.stepsCount, description: p.description })),
        clients: {
          opencode: {
            providerId: 'cloudflare',
            baseURL: `${origin}/v1`,
            npm: '@ai-sdk/openai-compatible',
            defaultModel: 'cloudflare/auto',
            compatibility: { maxTokensField: 'max_tokens' },
            models: opencodeModels
          },
          claudeCode: {
            ANTHROPIC_BASE_URL: origin,
            ANTHROPIC_AUTH_TOKEN: '<GATEWAY_TOKEN>',
            ANTHROPIC_MODEL: 'auto',
            ANTHROPIC_SMALL_FAST_MODEL: 'text'
          },
          codex: {
            OPENAI_BASE_URL: `${origin}/v1`,
            OPENAI_API_KEY: '<GATEWAY_TOKEN>',
            wire_api: 'responses',
            model: 'auto'
          },
          clineAndCursor: {
            provider: 'OpenAI Compatible',
            baseURL: `${origin}/v1`,
            apiKey: '<GATEWAY_TOKEN>',
            model: 'coding'
          },
          aider: {
            openai_api_base: `${origin}/v1`,
            openai_api_key: '<GATEWAY_TOKEN>',
            model: 'openai/coding'
          },
          anthropic: {
            ANTHROPIC_BASE_URL: origin,
            ANTHROPIC_MODEL: 'auto',
            ANTHROPIC_SMALL_FAST_MODEL: 'text'
          },
          mcp: {
            type: 'remote',
            url: `${origin}/mcp`,
            toolsCount: 11
          }
        }
      });
    }

    if (path.startsWith('/v1/admin/')) {
      if (!authCtx.isAdmin) {
        return jsonResponse({ error: { message: 'Admin master token required for /v1/admin/* endpoints' } }, 403);
      }
      if (request.method === 'GET' && path === '/v1/admin/keys') {
        return jsonResponse({ ok: true, kvKeys: getCustomKeysSnapshot(), kvBound: Boolean(env?.GATEWAY_KV) });
      }
      if (request.method === 'POST' && path === '/v1/admin/keys') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const provId = String(body?.provider || '').trim().toLowerCase();
        if ((FREE_ONLY_PRINCIPLE.blockedPaidProviders || ['puter']).includes(provId)) {
          return jsonResponse({ error: { message: `Blocked by ${FREE_ONLY_PRINCIPLE.name}: paid provider ${provId} cannot be configured` } }, 400);
        }
        try {
          const kvKeys = await setCustomProviderKeys(env, body?.provider, body?.keys);
          if (body?.provider) await clearProviderKeyRests(env, provId);
          return jsonResponse({ ok: true, kvKeys, kvBound: Boolean(env?.GATEWAY_KV) });
        } catch (err) {
          return jsonResponse({ error: { message: err.message } }, 400);
        }
      }
      if (request.method === 'POST' && path === '/v1/admin/keys/probe') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const prov = String(body?.provider || '').trim().toLowerCase();
        if ((FREE_ONLY_PRINCIPLE.blockedPaidProviders || ['puter']).includes(prov)) {
          return jsonResponse({ ok: false, error: `Blocked by ${FREE_ONLY_PRINCIPLE.name}` }, 400);
        }
        const meta = getProviderMeta(prov);
        const baseUrl = String(body?.baseUrl || meta?.baseUrl || '').trim().replace(/\/+$/, '');
        const protocol = body?.protocol || meta?.protocol || 'openai';
        const apiKey = String(body?.apiKey || '').trim() || (meta?.keyless ? 'keyless' : '');
        const testModel = String(body?.model || meta?.defaultModel || '').trim();
        if (!baseUrl || !apiKey) {
          return jsonResponse({ error: { message: 'baseUrl (or known provider) and apiKey are required' } }, 400);
        }
        const t0 = Date.now();
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 8000);
          let probeRes;
          if (protocol === 'gemini') {
            probeRes = await fetch(`${baseUrl}/models?key=${encodeURIComponent(apiKey)}`, { signal: ctrl.signal });
          } else {
            const modelsUrl = prov === 'github' ? 'https://models.github.ai/catalog/models' : `${baseUrl}/models`;
            const hdrs = { Accept: 'application/json', ...(meta?.extraHeaders || {}) };
            if (apiKey && apiKey !== 'keyless') hdrs.Authorization = `Bearer ${apiKey}`;
            probeRes = await fetch(modelsUrl, {
              headers: hdrs,
              signal: ctrl.signal
            });
          }
          clearTimeout(timer);
          const text = await probeRes.text();
          let json = null;
          try { json = JSON.parse(text); } catch {}
          const modelsList = Array.isArray(json?.data)
            ? json.data.map(m => m.id)
            : (Array.isArray(json?.models) ? json.models.map(m => m.name || m.id) : (Array.isArray(json) ? json.map(m => m.id || m.name) : []));
          let chatTest = null;
          if (probeRes.ok && testModel && protocol === 'openai') {
            const cHdrs = { 'Content-Type': 'application/json', ...(meta?.extraHeaders || {}) };
            if (apiKey && apiKey !== 'keyless') cHdrs.Authorization = `Bearer ${apiKey}`;
            const cr = await fetch(`${baseUrl}/chat/completions`, {
              method: 'POST',
              headers: cHdrs,
              body: JSON.stringify({ model: testModel, messages: [{ role: 'user', content: 'OK' }], max_tokens: 16 })
            });
            chatTest = { status: cr.status, ok: cr.ok };
          }
          const isSubErr = probeRes.status === 401 || probeRes.status === 402 || probeRes.status === 403;
          if (prov && meta) {
            setProviderSubscriptionStatus(prov, isSubErr
              ? { status: 'unsubscribed', code: probeRes.status, reason: `Probe HTTP ${probeRes.status}` }
              : (probeRes.ok ? { status: 'active', code: 200 } : { status: 'error', code: probeRes.status }));
          }
          return jsonResponse({
            ok: probeRes.ok && (!chatTest || chatTest.ok),
            status: probeRes.status,
            latencyMs: Date.now() - t0,
            subscriptionOk: !isSubErr,
            modelsCount: modelsList.length,
            sampleModels: modelsList.slice(0, 12),
            chatTest,
            error: probeRes.ok ? null : text.slice(0, 220)
          });
        } catch (err) {
          return jsonResponse({ ok: false, status: 0, latencyMs: Date.now() - t0, error: err?.message || 'Probe failed' });
        }
      }
      if (request.method === 'GET' && path === '/v1/admin/providers') {
        const snap = getStatusSnapshot(env);
        const kvKeys = getCustomKeysSnapshot();
        const custom = getCustomProvidersSnapshot();
        const allMeta = getAllProvidersMeta();
        const list = Object.entries(allMeta)
          .filter(([id]) => id !== 'puter')
          .map(([id, meta]) => ({
            id,
            ...meta,
            kvKeys: kvKeys[id] || [],
            status: snap.providers?.[id] || {},
            subscription: getProviderSubscriptionStatus(id),
            visibleAsFree: isProviderVisibleAsFree(env, id),
            isCustom: Boolean(custom[id])
          }));
        return jsonResponse({
          ok: true,
          principle: FREE_ONLY_PRINCIPLE,
          providers: list,
          lastScan: getFreeScanReport()
        });
      }
      if (request.method === 'POST' && path === '/v1/admin/providers') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        try {
          const saved = await upsertCustomProvider(env, body || {});
          return jsonResponse({ ok: true, provider: saved, kvKeys: getCustomKeysSnapshot() });
        } catch (err) {
          return jsonResponse({ error: { message: err.message } }, 400);
        }
      }
      const delProv = path.match(/^\/v1\/admin\/providers\/([a-z0-9_-]+)$/i);
      if (request.method === 'DELETE' && delProv) {
        const deleted = await deleteCustomProvider(env, delProv[1]);
        return jsonResponse({ ok: deleted }, deleted ? 200 : 404);
      }
      if (request.method === 'POST' && path === '/v1/admin/providers/scan') {
        let body;
        try { body = await request.json(); } catch { body = {}; }
        const report = await scanFreeProviders(env, ctx, { probeKeys: body?.probeKeys !== false });
        return jsonResponse({ ok: true, report });
      }
      if (request.method === 'GET' && path === '/v1/admin/tokens') {
        return jsonResponse({ ok: true, tokens: listVirtualTokens() });
      }
      if (request.method === 'POST' && path === '/v1/admin/tokens') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const created = await createVirtualToken(env, body || {});
        return jsonResponse({ ok: true, created });
      }
      const delTok = path.match(/^\/v1\/admin\/tokens\/([a-zA-Z0-9_-]+)$/);
      if (request.method === 'DELETE' && delTok) {
        const deleted = await revokeVirtualToken(env, delTok[1]);
        return jsonResponse({ ok: deleted }, deleted ? 200 : 404);
      }
      if (request.method === 'GET' && path === '/v1/admin/alerts') {
        return jsonResponse({ ok: true, alerts: getAlertsConfigSnapshot() });
      }
      if (request.method === 'POST' && path === '/v1/admin/alerts') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const alerts = await saveAlertsConfig(env, body || {});
        return jsonResponse({ ok: true, alerts });
      }
      if (request.method === 'POST' && path === '/v1/admin/alerts/test') {
        const results = await sendAlertNow('Test alert from Unified AI Gateway', { ok: true, at: new Date().toISOString() });
        return jsonResponse({ ok: true, results });
      }
      if (request.method === 'GET' && path === '/v1/admin/quota') {
        return jsonResponse({ ok: true, quota: getQuotaSnapshot() });
      }
      if (request.method === 'POST' && path === '/v1/admin/quota') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const config = await saveQuotaConfig(env, body || {});
        return jsonResponse({ ok: true, config, quota: getQuotaSnapshot() });
      }
      // Quota-exhaustion cooldown: models parked until their bucket refills.
      if (request.method === 'GET' && path === '/v1/admin/quota-cooldowns') {
        await hydrateQuotaFromKV(env, { force: true });
        const diagnostics = getParkingDiagnostics();
        return jsonResponse({ ok: true, cooldowns: getQuotaCooldowns(), restingSlots: diagnostics.restingSlots, diagnostics });
      }
      // Manual park: hide a model now (broken, or its bucket is spent) instead
      // of waiting for the router to discover a 429 on its own.
      if (request.method === 'POST' && path === '/v1/admin/quota-cooldowns') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const provider = String(body?.provider || '').trim();
        const model = String(body?.model || '').trim();
        if (!provider || !model) {
          return jsonResponse({ error: { message: 'provider and model are required' } }, 400);
        }
        await hydrateQuotaFromKV(env, { force: true });
        const minutes = Math.max(1, Math.min(Number(body?.minutes) || 60, 24 * 60));
        const cooldown = recordQuotaExhaustion(env, {
          provider,
          model,
          scope: String(body?.scope || 'manual').slice(0, 24),
          granularity: body?.granularity === 'account' ? 'account' : 'model',
          resetAt: Date.now() + minutes * 60_000,
          reason: String(body?.reason || 'manually_parked_by_admin').slice(0, 160),
          status: 429
        });
        if (cooldown) await persistQuotaCooldownsForce(env);
        return jsonResponse({ ok: Boolean(cooldown), cooldown, cooldowns: getQuotaCooldowns() }, cooldown ? 200 : 409);
      }
      if (request.method === 'POST' && path === '/v1/admin/quota-cooldowns/clear') {
        let body = {};
        try { body = await request.json(); } catch {}
        await hydrateQuotaFromKV(env, { force: true });
        if (body?.provider && body?.model) {
          return jsonResponse({ ok: true, cleared: (await clearQuotaCooldown(env, body.provider, body.model)) ? 1 : 0 });
        }
        return jsonResponse({ ok: true, cleared: await clearAllQuotaCooldowns(env) });
      }
      if (request.method === 'POST' && path === '/v1/admin/quota/clear-rests') {
        let body = {};
        try { body = await request.json(); } catch {}
        const provider = String(body?.provider || '').trim().toLowerCase() || null;
        return jsonResponse({ ok: true, cleared: await clearProviderKeyRests(env, provider) });
      }
      if (request.method === 'POST' && path === '/v1/admin/quota/canary') {
        let body = {};
        try { body = await request.json(); } catch {}
        await hydrateQuotaFromKV(env, { force: true });
        const maxProbes = Math.min(6, Math.max(1, Number(body?.maxProbes || 3)));
        const maxRestProbes = body?.maxRestProbes === undefined ? 2 : Math.min(4, Math.max(0, Number(body.maxRestProbes) || 0));
        const report = await runQuotaCanaryHealer(env, { maxProbes, maxRestProbes });
        return jsonResponse(report);
      }
      // PHASE 2: Usage analytics endpoints
      if (request.method === 'GET' && path === '/v1/admin/analytics') {
        const provider = url.searchParams.get('provider');
        return jsonResponse({ ok: true, analytics: getUsageAnalytics(provider) });
      }
      if (request.method === 'GET' && path === '/v1/admin/analytics/health') {
        return jsonResponse({ ok: true, health: getProviderHealthReport() });
      }
      if (request.method === 'GET' && path === '/v1/admin/analytics/alerts') {
        const limit = Number(url.searchParams.get('limit')) || 20;
        return jsonResponse({ ok: true, alerts: getAlertHistory(limit) });
      }
      // PHASE 4: Analytics history
      if (request.method === 'GET' && path === '/v1/admin/analytics/history') {
        const days = Number(url.searchParams.get('days')) || 30;
        return jsonResponse({ ok: true, history: getAnalyticsHistory(days) });
      }
      // PHASE 5 (Option B): Cache stats
      if (request.method === 'GET' && path === '/v1/admin/cache') {
        return jsonResponse({ ok: true, cache: {
          edgeCacheEnabled: typeof caches !== 'undefined' && !!caches.default,
          semanticCacheEnabled: true,
          nearDuplicateCache: nearDupIndex.stats(),
          cacheTTL: 300,
          note: 'Semantic cache stores responses for temperature <= 0.3 requests; near-duplicate index reuses single-turn prompts past a strict similarity bar and abstains in the gray zone'
        } });
      }
      // PHASE 5 (Option B): Cache warming - pre-generate common responses
      if (request.method === 'POST' && path === '/v1/admin/cache/warm') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const prompts = Array.isArray(body?.prompts) ? body.prompts : [];
        const group = body?.group || 'assistant';
        const warmed = [];
        for (const prompt of prompts.slice(0, 5)) {
          try {
            const result = await routeChatCompletion({
              env, ctx,
              payload: { model: group, messages: [{ role: 'user', content: prompt }], temperature: 0, max_tokens: 256 },
              forcedGroup: group
            });
            if (result.ok) {
              const semKey = computeSemanticCacheKey({ model: group, messages: [{ role: 'user', content: prompt }], temperature: 0 }, group);
              if (semKey) writeSemanticCache(ctx, semKey, result.json);
              warmed.push({ prompt: prompt.slice(0, 50), ok: true });
            } else {
              warmed.push({ prompt: prompt.slice(0, 50), ok: false, error: result.error });
            }
          } catch (e) {
            warmed.push({ prompt: prompt.slice(0, 50), ok: false, error: e.message });
          }
        }
        return jsonResponse({ ok: true, warmed, count: warmed.length });
      }
      if (request.method === 'POST' && path === '/v1/admin/analytics/check-alerts') {
        try {
          const alerts = checkExhaustionAlerts();
          return jsonResponse({ ok: true, alerts, count: alerts.length });
        } catch (e) {
          return jsonResponse({ ok: false, error: e.message, stack: String(e.stack || '').slice(0, 500) }, 500);
        }
      }
      // PHASE 3: Budget management endpoints
      if (request.method === 'GET' && path === '/v1/admin/budgets') {
        const provider = url.searchParams.get('provider');
        return jsonResponse({ ok: true, budgets: getBudgetStatus(provider) });
      }
      if (request.method === 'POST' && path === '/v1/admin/budgets') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        if (body?.globalDailyLimit !== undefined) {
          setGlobalDailyBudget(body.globalDailyLimit);
        }
        if (body?.providerBudgets) {
          for (const [prov, b] of Object.entries(body.providerBudgets)) {
            setProviderBudget(prov, b);
          }
        }
        if (body?.autoDowngrade !== undefined) {
          quotaState.budgets.autoDowngrade = Boolean(body.autoDowngrade);
        }
        if (body?.downgradeThreshold !== undefined) {
          quotaState.budgets.downgradeThreshold = Number(body.downgradeThreshold);
        }
        return jsonResponse({ ok: true, budgets: getBudgetStatus() });
      }
      if (request.method === 'GET' && path === '/v1/admin/budgets/alerts') {
        return jsonResponse({ ok: true, alerts: getBudgetAlerts() });
      }
      // PHASE 6 (Option D): Security endpoints
      if (request.method === 'GET' && path === '/v1/admin/security/audit') {
        const limit = Number(url.searchParams.get('limit')) || 50;
        return jsonResponse({ ok: true, audit: getSecurityAuditLog(limit) });
      }
      if (request.method === 'GET' && path === '/v1/admin/security/anomalies') {
        return jsonResponse({ ok: true, anomalies: getAnomalyReport() });
      }
      // PHASE 6 (Option E): A/B test endpoints
      if (request.method === 'GET' && path === '/v1/admin/ab-tests') {
        return jsonResponse({ ok: true, tests: listABTests() });
      }
      if (request.method === 'POST' && path === '/v1/admin/ab-tests') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        if (!body?.id || !body?.variants) {
          return jsonResponse({ error: { message: 'id and variants required' } }, 400);
        }
        const test = createABTest(body.id, body);
        return jsonResponse({ ok: true, test });
      }
      const abMatch = path.match(/^\/v1\/admin\/ab-tests\/([a-zA-Z0-9_-]+)$/);
      if (abMatch) {
        const testId = abMatch[1];
        if (request.method === 'GET') {
          const results = getABTestResults(testId);
          if (!results) return jsonResponse({ error: { message: 'Test not found' } }, 404);
          return jsonResponse({ ok: true, results });
        }
        if (request.method === 'POST') {
          let body;
          try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
          if (body?.action === 'stop') {
            const test = stopABTest(testId);
            return jsonResponse({ ok: true, test });
          }
          return jsonResponse({ error: { message: 'Unknown action' } }, 400);
        }
      }
      // PHASE 9: KV usage — Cloudflare free tier is 100k reads / 1k writes per day.
      if (request.method === 'GET' && path === '/v1/admin/kv-usage') {
        return jsonResponse({ ok: true, kv: getKvUsage() });
      }
      if (request.method === 'GET' && path === '/v1/admin/persona') {
        return jsonResponse({ ok: true, persona: getPersonaConfig() });
      }
      if (request.method === 'POST' && path === '/v1/admin/persona') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const persona = await savePersonaConfig(env, body);
        return jsonResponse({ ok: true, persona });
      }
      if (request.method === 'GET' && path === '/v1/admin/manager') {
        return jsonResponse({
          ok: true,
          manager: getServerManagerConfig(),
          persona: getPersonaConfig(),
          quota: getQuotaSnapshot()?.config || {},
          pipelinesCount: listPipelines().length,
          recentPipelineRuns: listPipelineRuns(10)
        });
      }
      if (request.method === 'POST' && path === '/v1/admin/manager') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const manager = await updateServerManagerConfig(env, body || {});
        if (body?.persona && typeof body.persona === 'object') await savePersonaConfig(env, body.persona);
        if (body?.quota && typeof body.quota === 'object') await saveQuotaConfig(env, body.quota);
        return jsonResponse({
          ok: true,
          manager,
          persona: getPersonaConfig(),
          quota: getQuotaSnapshot()?.config || {}
        });
      }
      if (request.method === 'POST' && path === '/v1/admin/manager/action') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const act = String(body?.action || '').trim().toLowerCase();
        if (act === 'force_sync') {
          const synced = await syncDynamicCatalog(env);
          return jsonResponse({ ok: true, action: act, synced });
        }
        try {
          const out = await runServerManagerAction(env, act, body?.params || {});
          return jsonResponse(out);
        } catch (err) {
          return jsonResponse({ error: { message: err.message } }, 400);
        }
      }
      if (request.method === 'GET' && path === '/v1/admin/maintenance') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
        return jsonResponse({ ok: true, maintenance: await getMaintenanceSnapshot(env) });
      }
      if (request.method === 'POST' && path === '/v1/admin/maintenance/run') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
        let body;
        try { body = await request.json(); } catch { body = {}; }
        const bot = ['sentinel', 'catalog', 'tuner', 'supervisor', 'all'].includes(body?.bot) ? body.bot : 'all';
        const result = await runMaintenanceBots(env, ctx, { trigger: 'admin', forceBot: bot });
        return jsonResponse({ ok: true, bot, ran: result.ran, maintenance: result.snapshot });
      }
      if (request.method === 'POST' && path === '/v1/admin/maintenance/apply') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const out = await applyMaintenanceProposal(env, String(body?.proposalId || ''));
        if (!out.ok) return jsonResponse({ error: { message: out.error } }, 404);
        return jsonResponse({ ok: true, proposal: out.proposal });
      }
      if (request.method === 'POST' && path === '/v1/admin/maintenance/dismiss') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const out = await dismissMaintenanceProposal(env, String(body?.proposalId || ''));
        if (!out.ok) return jsonResponse({ error: { message: out.error } }, 404);
        return jsonResponse({ ok: true, proposal: out.proposal });
      }
      if (request.method === 'GET' && path === '/v1/admin/pipelines/runs') {
        const limit = Number(url.searchParams.get('limit')) || 20;
        return jsonResponse({ ok: true, runs: listPipelineRuns(limit) });
      }
      if (request.method === 'GET' && path === '/v1/admin/evolve') {
        return jsonResponse({ ok: true, evolution: getEvolutionSnapshot() });
      }
      if (request.method === 'POST' && path === '/v1/admin/evolve/cycle') {
        const res = await runServerEvolutionCycle(env);
        return jsonResponse(res);
      }
      if (request.method === 'POST' && path === '/v1/admin/evolve/synthesize') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const res = await synthesizeEvolutionFeature({
          env,
          ctx,
          goal: body?.goal || body?.prompt || '',
          kind: body?.kind || 'auto',
          autoApply: Boolean(body?.autoApply)
        });
        return jsonResponse(res, res.ok ? 200 : (res.status || 503));
      }
      if (request.method === 'POST' && path === '/v1/admin/evolve/resolve') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        if (!body?.id) return jsonResponse({ error: { message: 'proposal id is required' } }, 400);
        const res = await applyEvolutionProposalDecision(env, body.id, body.decision || 'approve');
        return jsonResponse(res, res.ok ? 200 : (res.status || 400));
      }
      if (request.method === 'POST' && path === '/v1/admin/evolve/rollback') {
        const res = await rollbackEvolution(env);
        return jsonResponse(res, res.ok ? 200 : 400);
      }
      if (request.method === 'POST' && path === '/v1/admin/evolve/apply-probe') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const res = await applyProbeReportToState(env, body);
        return jsonResponse(res, res.ok ? 200 : 400);
      }
      if (request.method === 'GET' && path === '/v1/admin/render/status') {
        if (url.searchParams.get('ping') === 'true') await pingRenderHealth({ env });
        return jsonResponse({ ok: true, renderBridge: getRenderBridgeStatus(env) });
      }
      if (request.method === 'POST' && path === '/v1/admin/render/probe') {
        const off = await tryOffloadToRender({ env, ctx, path: '/internal/probe-all', body: { pushToGateway: true }, timeoutMs: 45000 });
        if (off.offloaded) {
          await applyProbeReportToState(env, off.json?.report);
          return jsonResponse({ ok: true, via: 'render', latencyMs: off.latencyMs, report: off.json?.report });
        }
        return jsonResponse({ ok: false, via: 'edge', reason: off.reason, renderBridge: getRenderBridgeStatus(env) }, 503);
      }
      if (request.method === 'GET' && path === '/v1/admin/schedules') {
        return jsonResponse({ ok: true, schedules: listSchedules() });
      }
      if (request.method === 'POST' && path === '/v1/admin/schedules') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        try {
          const schedule = await saveSchedule(env, body || {});
          return jsonResponse({ ok: true, schedule });
        } catch (err) {
          return jsonResponse({ error: { message: err.message } }, 400);
        }
      }
      const schedRunMatch = path.match(/^\/v1\/admin\/schedules\/([a-zA-Z0-9_-]+)\/run$/);
      if (request.method === 'POST' && schedRunMatch) {
        const s = listSchedules().find(x => x.id === schedRunMatch[1]);
        if (!s) return jsonResponse({ error: { message: 'Schedule not found' } }, 404);
        const out = await executeScheduleItem({ env, ctx, sched: s });
        return jsonResponse(out, out.ok ? 200 : 503);
      }
      const delSched = path.match(/^\/v1\/admin\/schedules\/([a-zA-Z0-9_-]+)$/);
      if (request.method === 'DELETE' && delSched) {
        const deleted = await deleteSchedule(env, delSched[1]);
        return jsonResponse({ ok: deleted }, deleted ? 200 : 404);
      }
      if (request.method === 'GET' && path === '/v1/admin/publish-packs') {
        return jsonResponse({ ok: true, packs: listPublishPacks(15) });
      }
      if (request.method === 'POST' && path === '/v1/admin/publish-prep') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const res = await generateAndStorePublishPack({
          env,
          ctx,
          title: body?.title,
          chapterNumber: body?.chapterNumber,
          content: body?.content || body?.text,
          authorNote: body?.authorNote
        });
        if (res.ok && body?.notifyTelegram) {
          const msg = `Publish Pack Ready: ${res.pack.title}\nTags: ${(res.pack.tags || []).join(', ')}\n\n${res.pack.announcementPost}`;
          await sendAlertNow(msg, { packId: res.pack.id, summary: res.pack.summary }).catch(() => {});
        }
        return jsonResponse(res, res.ok ? 200 : (res.status || 503));
      }
      if (request.method === 'GET' && path === '/v1/admin/telegram/webhook') {
        const creds = getTelegramBotCreds(env);
        let webhookInfo = null;
        if (creds.token) {
          webhookInfo = await tgCall(creds.token, 'getWebhookInfo', {}).catch(() => null);
        }
        return jsonResponse({ ok: true, configured: Boolean(creds.token), hasOwnerChatId: Boolean(creds.ownerChatId), webhookInfo });
      }
      if (request.method === 'POST' && path === '/v1/admin/telegram/webhook') {
        try {
          const res = await tgRegisterWebhook(env, url.origin);
          recordDebugLog({ source: 'telegram', group: 'webhook', ok: res.ok, message: `Telegram webhook register: ${res.ok ? 'OK' : 'failed'}` }, env);
          return jsonResponse(res, res.ok ? 200 : 502);
        } catch (err) {
          recordDebugLog({ source: 'telegram', group: 'webhook', ok: false, status: 400, message: err.message }, env);
          return jsonResponse({ ok: false, error: err.message }, 400);
        }
      }
      if (request.method === 'GET' && path === '/v1/admin/telemetry') {
        const wantRender = url.searchParams.get('render') !== 'false' && getRenderBridgeStatus(env).configured;
        const renderData = wantRender
          ? await tryOffloadToRender({ env, ctx, path: '/internal/telemetry', method: 'GET', timeoutMs: 4500 })
          : { offloaded: false };
        const report = getUnifiedTelemetryReport(env, {
          level: url.searchParams.get('level') || '',
          source: url.searchParams.get('source') || '',
          q: url.searchParams.get('q') || '',
          limit: url.searchParams.get('limit') || 60,
          renderTelemetry: renderData.offloaded ? renderData.json : null,
          renderLogs: renderData.offloaded ? (renderData.json?.logs || []) : []
        });
        return jsonResponse(report);
      }
      if (request.method === 'GET' && path === '/v1/admin/logs') {
        const wantRender = url.searchParams.get('render') !== 'false' && getRenderBridgeStatus(env).configured;
        const renderLogsRes = wantRender
          ? await tryOffloadToRender({ env, ctx, path: '/internal/logs', method: 'GET', timeoutMs: 4000 })
          : { offloaded: false };
        const lvl = url.searchParams.get('level') || '';
        const src = url.searchParams.get('source') || '';
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const lim = Number(url.searchParams.get('limit') || 60) || 60;
        let logs = [];
        let backing = 'memory';
        if (hasD1(env)) {
          try {
            const d1Rows = await queryRecentLogs(env, { level: lvl, source: src, limit: Math.min(200, lim) });
            if (Array.isArray(d1Rows) && d1Rows.length > 0) {
              const merged = [...d1Rows, ...(renderLogsRes.offloaded ? (renderLogsRes.json?.logs || []) : [])];
              logs = q ? merged.filter(it => JSON.stringify(it).toLowerCase().includes(q)) : merged;
              logs = logs.slice(0, lim);
              backing = 'd1';
            }
          } catch {}
        }
        if (!logs.length) {
          logs = getFilteredDebugLogs({
            level: lvl,
            source: src,
            q,
            limit: lim,
            extraLogs: renderLogsRes.offloaded ? (renderLogsRes.json?.logs || []) : []
          });
        }
        return jsonResponse({ ok: true, backing, count: logs.length, renderAttached: Boolean(renderLogsRes.offloaded), logs });
      }
      if (request.method === 'DELETE' && path === '/v1/admin/logs') {
        const out = await runServerManagerAction(env, 'flush_logs');
        return jsonResponse(out);
      }
      if (request.method === 'POST' && path === '/v1/admin/logs/ingest') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const items = Array.isArray(body?.logs) ? body.logs : (body?.message ? [body] : []);
        for (const it of items.slice(0, 20)) {
          recordDebugLog({ ...it, source: it.source || 'render' }, env);
        }
        return jsonResponse({ ok: true, ingested: items.slice(0, 20).length });
      }
      if (request.method === 'POST' && path === '/v1/admin/sync/all') {
        const syncRes = await syncDynamicCatalog(env, ctx);
        const evoRes = await runServerEvolutionCycle(env);
        const persisted = await persistTelemetryAndLogsNow(env);
        const renderReload = getRenderBridgeStatus(env).configured
          ? await tryOffloadToRender({ env, ctx, path: '/internal/reload', method: 'POST', body: {}, timeoutMs: 5000 })
          : { offloaded: false, reason: 'not_configured' };
        recordDebugLog({
          source: 'sync',
          group: 'full-sync',
          ok: true,
          message: `Synced catalog (${(syncRes.sources || []).length} sources), evo v${evoRes.epoch}, render=${renderReload.offloaded ? 'reloaded' : renderReload.reason}`
        }, env);
        return jsonResponse({
          ok: true,
          syncedAt: new Date().toISOString(),
          catalog: { sources: syncRes.sources, changes: syncRes.changes },
          evolution: { epoch: evoRes.epoch, verified: evoRes.summary?.verifiedCount || 0 },
          persisted,
          render: renderReload
        });
      }
      if (request.method === 'GET' && path === '/v1/admin/watchdog') {
        return jsonResponse({ ok: true, watchdog: getWatchdogStateSnapshot() });
      }
      if (request.method === 'POST' && path === '/v1/admin/watchdog/run') {
        let body = {};
        try { body = await request.json(); } catch {}
        const res = await runWatchdogSelfHealCycle({
          env,
          ctx,
          trigger: body?.trigger || 'manual',
          withAi: body?.withAi !== false,
          withResearch: Boolean(body?.withResearch)
        });
        return jsonResponse(res);
      }
      if (request.method === 'POST' && path === '/v1/admin/watchdog/revive') {
        let body = {};
        try { body = await request.json(); } catch {}
        if (body?.rollback) {
          const rb = await rollbackEvolution(env);
          return jsonResponse({ ok: true, action: 'rollback', rollback: rb, watchdog: getWatchdogStateSnapshot() });
        }
        const subs = await forceReviveSubsystem(env, body?.subsystem || 'all');
        return jsonResponse({ ok: true, action: 'revived', subsystems: subs });
      }
      // PHASE 8: Cloudflare-resident backup — download source, deployable worker,
      // credentials and provider vault straight from the gateway.
      if (request.method === 'GET' && path === '/v1/admin/backup') {
        const manifest = await env.GATEWAY_KV?.get('backup:manifest', 'json');
        const files = {};
        if (manifest?.files) {
          for (const [k, v] of Object.entries(manifest.files)) files[k] = v;
        }
        return jsonResponse({
          ok: true,
          backup: {
            backedUpAt: manifest?.backedUpAt || null,
            totalFiles: manifest?.totalFiles || 0,
            workerBundle: manifest?.worker || null,
            hasCredentials: Boolean(manifest?.credentials),
            hasProviderVault: Boolean(manifest?.providerVault),
            files
          },
          download: {
            manifest: 'GET /v1/admin/backup/manifest',
            sourceFile: 'GET /v1/admin/backup/src/<path>',
            scriptFile: 'GET /v1/admin/backup/scripts/<path>',
            deployableWorker: 'GET /v1/admin/backup/worker',
            credentials: 'GET /v1/admin/backup/credentials',
            providerVault: 'GET /v1/admin/backup/providers',
            restoreScript: 'GET /v1/admin/backup/restore-script'
          }
        });
      }
      if (request.method === 'GET' && path === '/v1/admin/backup/manifest') {
        const manifest = await env.GATEWAY_KV?.get('backup:manifest', 'json');
        return jsonResponse(manifest || { ok: false, error: 'no backup found' }, manifest ? 200 : 404);
      }
      const backupFileMatch = path.match(/^\/v1\/admin\/backup\/(src|scripts)\/(.+)$/);
      if (backupFileMatch && request.method === 'GET') {
        const [, kind, file] = backupFileMatch;
        const key = `backup:${kind}/${file}`;
        const content = await env.GATEWAY_KV?.get(key, 'text');
        if (content === null || content === undefined) {
          return jsonResponse({ ok: false, error: `not found: ${key}` }, 404);
        }
        const manifest = await env.GATEWAY_KV?.get('backup:manifest', 'json');
        const meta = manifest?.files?.[`${kind}/${file}`] || {};
        return new Response(content, {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'X-Backup-Size': String(meta.size || content.length),
            'X-Backup-BackedUpAt': String(manifest?.backedUpAt || ''),
            ...CORS_HEADERS
          }
        });
      }
      if (request.method === 'GET' && path === '/v1/admin/backup/worker') {
        const content = await env.GATEWAY_KV?.get('backup:worker-bundle', 'text');
        if (!content) return jsonResponse({ ok: false, error: 'no worker bundle in backup' }, 404);
        return new Response(content, {
          status: 200,
          headers: {
            'Content-Type': 'application/javascript; charset=utf-8',
            'X-Backup-Note': 'Bundled deployable worker — PUT to /accounts/<id>/workers/scripts/ai-gateway as multipart form',
            ...CORS_HEADERS
          }
        });
      }
      if (request.method === 'GET' && path === '/v1/admin/backup/credentials') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin master token required' } }, 403);
        const content = await env.GATEWAY_KV?.get('backup:credentials', 'json');
        if (!content) return jsonResponse({ ok: false, error: 'no credentials in backup' }, 404);
        return jsonResponse({ ok: true, credentials: content });
      }
      if (request.method === 'GET' && path === '/v1/admin/backup/providers') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin master token required' } }, 403);
        const content = await env.GATEWAY_KV?.get('backup:provider-vault', 'json');
        if (!content) return jsonResponse({ ok: false, error: 'no provider vault in backup' }, 404);
        return jsonResponse({ ok: true, providers: content });
      }
      if (request.method === 'GET' && path === '/v1/admin/backup/restore-script') {
        // A self-contained restorer: fetch it from the gateway, run it, and your whole
        // local project + redeploy capability comes back on any machine.
        const origin = new URL(request.url).origin;
        const script = renderRestoreScript(origin, authCtx.isAdmin);
        return new Response(script, {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="restore-from-cloudflare.mjs"', ...CORS_HEADERS }
        });
      }
      if (request.method === 'GET' && path === '/v1/admin/mcps') {
        return jsonResponse({ ok: true, mcps: listRemoteMcps() });
      }
      if (request.method === 'GET' && path === '/v1/admin/mcps/capabilities') {
        return jsonResponse({ ok: true, ...getMcpCapabilityRegistry() });
      }
      if (request.method === 'POST' && path === '/v1/admin/mcps') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        try {
          const mcp = await saveRemoteMcp(env, body || {});
          return jsonResponse({ ok: true, mcp });
        } catch (err) {
          return jsonResponse({ error: { message: err.message } }, 400);
        }
      }
      const inspMcp = path.match(/^\/v1\/admin\/mcps\/([a-zA-Z0-9_-]+)\/inspect$/);
      if (request.method === 'POST' && inspMcp) {
        try {
          const mcp = await inspectRemoteMcpCapabilities(env, inspMcp[1]);
          beatSubsystem('mcp_hub', { ok: true, latencyMs: mcp.status?.lastLatencyMs ?? null });
          return jsonResponse({ ok: true, mcp });
        } catch (err) {
          beatSubsystem('mcp_hub', { ok: false, error: err.message });
          return jsonResponse({ error: { message: err.message } }, 400);
        }
      }
      const togMcp = path.match(/^\/v1\/admin\/mcps\/([a-zA-Z0-9_-]+)\/toggle$/);
      if (request.method === 'POST' && togMcp) {
        let body = {};
        try { body = await request.json(); } catch {}
        const cur = listRemoteMcps().find(m => m.id === togMcp[1]);
        if (!cur) return jsonResponse({ error: { message: 'Remote MCP not found' } }, 404);
        const nextEnabled = body?.enabled !== undefined ? Boolean(body.enabled) : !cur.enabled;
        const mcp = await toggleRemoteMcp(env, togMcp[1], nextEnabled);
        return jsonResponse({ ok: true, mcp });
      }
      const refMcp = path.match(/^\/v1\/admin\/mcps\/([a-zA-Z0-9_-]+)\/refresh$/);
      if (request.method === 'POST' && refMcp) {
        try {
          const mcp = await refreshMcpOAuthToken(env, refMcp[1]);
          return jsonResponse({ ok: true, mcp });
        } catch (err) {
          return jsonResponse({ error: { message: err.message } }, 400);
        }
      }
      const delMcp = path.match(/^\/v1\/admin\/mcps\/([a-zA-Z0-9_-]+)$/);
      if (request.method === 'DELETE' && delMcp) {
        const deleted = await deleteRemoteMcp(env, delMcp[1]);
        return jsonResponse({ ok: deleted }, deleted ? 200 : 404);
      }
    }

    if (request.method === 'GET' && path === '/v1/skills') {
      const includeDisabled = url.searchParams.get('all') === 'true';
      return jsonResponse({ ok: true, skills: listSkills({ includeDisabled }) });
    }
    if (request.method === 'POST' && path === '/v1/skills') {
      if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
      let body;
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      try {
        const skill = await saveSkill(env, body || {});
        return jsonResponse({ ok: true, skill });
      } catch (err) {
        return jsonResponse({ error: { message: err.message } }, 400);
      }
    }
    if (request.method === 'POST' && path === '/v1/skills/import') {
      if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
      let body;
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      try {
        const imported = await importSkillsBundle(env, body || {});
        return jsonResponse({ ok: true, imported });
      } catch (err) {
        return jsonResponse({ error: { message: err.message } }, 400);
      }
    }
    const togSk = path.match(/^\/v1\/skills\/([a-zA-Z0-9_-]+)\/toggle$/);
    if (request.method === 'POST' && togSk) {
      if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
      let body = {};
      try { body = await request.json(); } catch {}
      const cur = listSkills({ includeDisabled: true }).find(s => s.id === togSk[1]);
      if (!cur) return jsonResponse({ error: { message: 'Skill not found' } }, 404);
      const nextEnabled = body?.enabled !== undefined ? Boolean(body.enabled) : !cur.enabled;
      const skill = await toggleSkill(env, togSk[1], nextEnabled);
      return jsonResponse({ ok: true, skill });
    }
    const rbSk = path.match(/^\/v1\/skills\/([a-zA-Z0-9_-]+)\/rollback$/);
    if (request.method === 'POST' && rbSk) {
      if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
      let body = {};
      try { body = await request.json(); } catch {}
      try {
        const skill = await rollbackSkillVersion(env, rbSk[1], body?.version || null);
        return jsonResponse({ ok: true, skill });
      } catch (err) {
        return jsonResponse({ error: { message: err.message } }, 400);
      }
    }
    const expSk = path.match(/^\/v1\/skills\/([a-zA-Z0-9_-]+)\/export$/);
    if (request.method === 'GET' && expSk) {
      const sk = listSkills({ includeDisabled: true }).find(s => s.id === expSk[1]);
      if (!sk) return jsonResponse({ error: { message: 'Skill not found' } }, 404);
      const { versions, ...manifest } = sk;
      return jsonResponse({ ok: true, skill: manifest });
    }
    const delSk = path.match(/^\/v1\/skills\/([a-zA-Z0-9_-]+)$/);
    if (request.method === 'DELETE' && delSk) {
      if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
      const deleted = await deleteSkill(env, delSk[1]);
      return jsonResponse({ ok: deleted }, deleted ? 200 : 404);
    }

    // Smart Pipeline Management System
    if (path === '/v1/pipelines' || path.startsWith('/v1/pipelines/')) {
      if (!isEndpointEnabled('pipelines')) {
        return jsonResponse({ error: { message: 'Pipelines endpoint is disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      }
      if (request.method === 'GET' && path === '/v1/pipelines') {
        return jsonResponse({ ok: true, pipelines: listPipelines(), runs: listPipelineRuns(10) });
      }
      if (request.method === 'POST' && path === '/v1/pipelines') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        try {
          const pipeline = await savePipeline(env, body || {});
          return jsonResponse({ ok: true, pipeline });
        } catch (err) {
          return jsonResponse({ error: { message: err.message } }, 400);
        }
      }
      if (request.method === 'POST' && path === '/v1/pipelines/run') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const target = body?.pipeline || body?.pipelineId;
        if (!target) return jsonResponse({ error: { message: 'pipeline or pipelineId is required' } }, 400);
        const res = await runSmartPipeline({
          env,
          ctx,
          pipelineOrId: target,
          input: body.input ?? body.prompt ?? '',
          vars: body.vars || {},
          sessionKey: computeSessionKey(request, body, 'pipeline')
        });
    recordTelemetry(env, ctx, { group: 'pipeline', ok: res.ok, latencyMs: res.durationMs || 0 });
        return jsonResponse(res, res.ok ? 200 : (res.status || 503));
      }
      const pipeRunMatch = path.match(/^\/v1\/pipelines\/([a-zA-Z0-9_-]+)\/run$/);
      if (request.method === 'POST' && pipeRunMatch) {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const pipeDef = getPipeline(pipeRunMatch[1]);
        const rbCfg = getServerManagerConfig().renderBridge;
        const shouldOffload = body?.offload === 'render' || Boolean(body?.async)
          || (rbCfg?.offloadDeepPipelines !== false && (pipeDef?.steps?.length || 0) > 3);
        if (shouldOffload && body?.offload !== 'edge') {
          const off = await tryOffloadToRender({
            env,
            ctx,
            path: '/internal/pipelines/run',
            body: { pipelineId: pipeRunMatch[1], input: body?.input ?? body?.prompt ?? '', vars: body?.vars || {}, async: Boolean(body?.async) }
          });
          if (off.offloaded) {
            return jsonResponse({ ...off.json, offloadedTo: 'render' }, off.status, { 'X-Gateway-Executor': 'render' });
          }
        }
        const res = await runSmartPipeline({
          env,
          ctx,
          pipelineOrId: pipeRunMatch[1],
          input: body?.input ?? body?.prompt ?? '',
          vars: body?.vars || {},
          sessionKey: computeSessionKey(request, body, `pipe:${pipeRunMatch[1]}`)
        });
    recordTelemetry(env, ctx, { group: 'pipeline', ok: res.ok, latencyMs: res.durationMs || 0 });
        return jsonResponse(res, res.ok ? 200 : (res.status || 503));
      }
      const pipeIdMatch = path.match(/^\/v1\/pipelines\/([a-zA-Z0-9_-]+)$/);
      if (pipeIdMatch) {
        if (request.method === 'GET') {
          const p = getPipeline(pipeIdMatch[1]);
          return p ? jsonResponse({ ok: true, pipeline: p }) : jsonResponse({ error: { message: 'Pipeline not found' } }, 404);
        }
        if (request.method === 'DELETE') {
          if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
          const deleted = await deletePipeline(env, pipeIdMatch[1]);
          return jsonResponse({ ok: deleted }, deleted ? 200 : 404);
        }
      }
    }

    // Phase 3: SOUL Agentic DAG Execution Engine & Permission Framework
    if (path === '/v1/soul/policies') {
      if (request.method === 'GET') {
        return jsonResponse({ ok: true, policies: getSoulPolicyConfig() });
      }
      if (request.method === 'POST') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
        let body = {};
        try { body = await request.json(); } catch {}
        const policies = await saveSoulPolicyConfig(env, body);
        return jsonResponse({ ok: true, policies });
      }
    }
    if (request.method === 'GET' && path === '/v1/soul/runs') {
      const runs = await listSoulPlans(env, 25);
      const audit = await listSoulAuditEvents(env, 30);
      const pendingApprovals = runs.filter(r => r.status === 'awaiting_approval').length;
      return jsonResponse({ ok: true, runs, pendingApprovals, audit, d1Bound: Boolean(env?.SOUL_DB) });
    }
    if (request.method === 'POST' && (path === '/v1/soul/plan' || path === '/v1/soul/execute')) {
      if (isSubsystemIsolated('agent_tools')) {
        return jsonResponse({ error: { message: 'Agent subsystem temporarily isolated by Watchdog', code: 'subsystem_isolated' } }, 503);
      }
      let body = {};
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      try {
        const plan = await planSoulWorkflow({
          env,
          ctx,
          goal: body.goal || body.prompt,
          context: body.context || '',
          skillId: body.skill || body.skillId || null,
          useMcps: body.use_mcps ?? body.useMcps ?? null,
          explicitSteps: Array.isArray(body.steps) ? body.steps : null
        });
        const shouldExecute = path === '/v1/soul/execute' && body.executeNow !== false;
        const resultPlan = shouldExecute
          ? await runSoulPlanExecution({ env, ctx, planId: plan.id })
          : plan;
        beatSubsystem('agent_tools', { ok: resultPlan.status !== 'failed' });
        return jsonResponse({ ok: true, plan: resultPlan });
      } catch (err) {
        beatSubsystem('agent_tools', { ok: false, error: err?.message });
        return jsonResponse({ error: { message: err?.message || 'SOUL planning failed' } }, 400);
      }
    }
    const soulRunMatch = path.match(/^\/v1\/soul\/runs\/([a-zA-Z0-9_-]+)$/);
    if (request.method === 'GET' && soulRunMatch) {
      const plan = await getSoulPlan(env, soulRunMatch[1]);
      return plan ? jsonResponse({ ok: true, plan }) : jsonResponse({ error: { message: 'Plan not found' } }, 404);
    }
    const soulAppMatch = path.match(/^\/v1\/soul\/runs\/([a-zA-Z0-9_-]+)\/approve$/);
    if (request.method === 'POST' && soulAppMatch) {
      if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
      let body = {};
      try { body = await request.json(); } catch {}
      try {
        const plan = await decideSoulPlanApproval({
          env,
          ctx,
          planId: soulAppMatch[1],
          stepId: body.stepId || null,
          decision: body.decision === 'deny' ? 'deny' : 'approve',
          editedArgs: body.editedArgs || null
        });
        return jsonResponse({ ok: true, plan });
      } catch (err) {
        return jsonResponse({ error: { message: err?.message || 'Approval failed' } }, 400);
      }
    }
    const soulCanMatch = path.match(/^\/v1\/soul\/runs\/([a-zA-Z0-9_-]+)\/cancel$/);
    if (request.method === 'POST' && soulCanMatch) {
      const plan = await cancelSoulPlan({ env, planId: soulCanMatch[1] });
      return plan ? jsonResponse({ ok: true, plan }) : jsonResponse({ error: { message: 'Plan not found' } }, 404);
    }

    // R1: Plan Mode — canonical /v1/agent/plan surface over the SOUL engine.
    // Create (optionally with clarifying questions), inspect, decide, edit,
    // execute, cancel. Legacy /v1/soul/* routes unchanged.
    if (request.method === 'GET' && path === '/v1/agent/plan') {
      const runs = await listSoulPlans(env, 25);
      return jsonResponse({ ok: true, runs, pendingApprovals: runs.filter(r => r.status === 'awaiting_approval').length });
    }
    if (request.method === 'POST' && path === '/v1/agent/plan') {
      if (isSubsystemIsolated('agent_tools')) {
        return jsonResponse({ error: { message: 'Agent subsystem temporarily isolated by Watchdog', code: 'subsystem_isolated' } }, 503);
      }
      let body = {};
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      try {
        let contextText = String(body.context || '');
        let questions = [];
        if (body.clarify === true && !Array.isArray(body.steps)) {
          questions = await generatePlanClarifyingQuestions({ env, ctx, goal: body.goal || body.prompt, context: contextText });
          if (body.answers && typeof body.answers === 'object') {
            contextText = `${contextText}\nClarifying answers: ${JSON.stringify(body.answers).slice(0, 1500)}`.trim();
          }
        }
        const plan = await planSoulWorkflow({
          env,
          ctx,
          goal: body.goal || body.prompt,
          context: contextText,
          skillId: body.skill || body.skillId || null,
          useMcps: body.use_mcps ?? body.useMcps ?? null,
          explicitSteps: Array.isArray(body.steps) ? body.steps : null
        });
        const resultPlan = body.executeNow === true
          ? await runSoulPlanExecution({ env, ctx, planId: plan.id })
          : plan;
        beatSubsystem('agent_tools', { ok: resultPlan.status !== 'failed' });
        return jsonResponse({ ok: true, mode: 'plan', plan: resultPlan, questions });
      } catch (err) {
        beatSubsystem('agent_tools', { ok: false, error: err?.message });
        return jsonResponse({ error: { message: err?.message || 'Plan creation failed' } }, 400);
      }
    }
    const planActionMatch = path.match(/^\/v1\/agent\/plan\/([a-zA-Z0-9_-]+)(?:\/(execute|decide|edit|cancel))?$/);
    if (planActionMatch) {
      const planId = planActionMatch[1];
      const planAction = planActionMatch[2] || null;
      if (request.method === 'GET' && !planAction) {
        const plan = await getSoulPlan(env, planId);
        return plan ? jsonResponse({ ok: true, plan }) : jsonResponse({ error: { message: 'Plan not found' } }, 404);
      }
      if (request.method === 'POST' && planAction === 'execute') {
        if (isSubsystemIsolated('agent_tools')) {
          return jsonResponse({ error: { message: 'Agent subsystem temporarily isolated by Watchdog', code: 'subsystem_isolated' } }, 503);
        }
        try {
          const plan = await runSoulPlanExecution({ env, ctx, planId });
          beatSubsystem('agent_tools', { ok: plan.status !== 'failed' });
          return jsonResponse({ ok: true, plan });
        } catch (err) {
          return jsonResponse({ error: { message: err?.message || 'Plan execution failed' } }, 400);
        }
      }
      if (request.method === 'POST' && planAction === 'decide') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
        let body = {};
        try { body = await request.json(); } catch {}
        try {
          const plan = await decideSoulPlanApproval({
            env,
            ctx,
            planId,
            stepId: body.stepId || null,
            decision: body.decision === 'deny' ? 'deny' : 'approve',
            editedArgs: body.editedArgs || null
          });
          return jsonResponse({ ok: true, plan });
        } catch (err) {
          return jsonResponse({ error: { message: err?.message || 'Decision failed' } }, 400);
        }
      }
      if (request.method === 'POST' && planAction === 'edit') {
        if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
        let body = {};
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        if (!Array.isArray(body.steps) || !body.steps.length) {
          return jsonResponse({ error: { message: 'steps array is required to edit a plan' } }, 400);
        }
        try {
          const old = await getSoulPlan(env, planId);
          if (!old) return jsonResponse({ error: { message: 'Plan not found' } }, 404);
          if (old.status !== 'planned' && old.status !== 'awaiting_approval') {
            return jsonResponse({ error: { message: `Cannot edit a plan in status "${old.status}"`, code: 'plan_not_editable' } }, 409);
          }
          await cancelSoulPlan({ env, planId });
          const plan = await planSoulWorkflow({
            env,
            ctx,
            goal: old.goal,
            context: old.context || '',
            skillId: old.skillId || null,
            useMcps: old.useMcps ?? null,
            explicitSteps: body.steps
          });
          return jsonResponse({ ok: true, plan, supersedes: planId });
        } catch (err) {
          return jsonResponse({ error: { message: err?.message || 'Plan edit failed' } }, 400);
        }
      }
      if (request.method === 'POST' && planAction === 'cancel') {
        const plan = await cancelSoulPlan({ env, planId });
        return plan ? jsonResponse({ ok: true, plan }) : jsonResponse({ error: { message: 'Plan not found' } }, 404);
      }
    }

    // R2: Persistent memory files — markdown memory per scope, KV-backed.
    // Read: admin, owning token, or anyone for 'shared'. Write/delete:
    // admin or owning token only.
    const memMatch = path.match(/^\/v1\/memory\/([a-zA-Z0-9_:-]+)$/);
    if (memMatch) {
      const scope = normalizeMemoryScope(memMatch[1]);
      if (!scope) return jsonResponse({ error: { message: 'Invalid memory scope' } }, 400);
      const ownScope = String(authCtx?.id || '').toLowerCase();
      const canRead = Boolean(authCtx?.isAdmin) || scope === 'shared' || scope === ownScope;
      const canWrite = Boolean(authCtx?.isAdmin) || scope === ownScope;
      if (request.method === 'GET') {
        if (!canRead) return jsonResponse({ error: { message: 'Memory scope not readable by this token' } }, 403);
        const mem = await getMemory(env, scope);
        return jsonResponse({ ok: true, scope, content: mem?.content || '', updatedAt: mem?.updatedAt || null });
      }
      if (request.method === 'PUT') {
        if (!canWrite) return jsonResponse({ error: { message: 'Memory scope not writable by this token' } }, 403);
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        const check = validateMemoryContent(body?.content);
        if (!check.ok) return jsonResponse({ error: { message: check.error } }, 400);
        try {
          const rec = await setMemory(env, scope, body.content);
          return jsonResponse({ ok: true, scope, updatedAt: rec.updatedAt, chars: rec.content.length });
        } catch (err) {
          return jsonResponse({ error: { message: err?.message || 'Memory write failed' } }, 400);
        }
      }
      if (request.method === 'DELETE') {
        if (!canWrite) return jsonResponse({ error: { message: 'Memory scope not writable by this token' } }, 403);
        const deleted = await deleteMemory(env, scope);
        return jsonResponse({ ok: true, deleted });
      }
    }

    // R3: Agent profiles — named request-default bundles (admin-managed).
    if (path === '/v1/admin/profiles') {
      if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
      if (request.method === 'GET') {
        await hydrateSkillsAndMcpsFromKV(env);
        return jsonResponse({ ok: true, profiles: getProfilesSnapshot() });
      }
      if (request.method === 'POST') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        try {
          const profile = await saveProfile(env, body || {});
          return jsonResponse({ ok: true, profile });
        } catch (err) {
          return jsonResponse({ error: { message: err?.message || 'Profile save failed' } }, 400);
        }
      }
    }
    const profMatch = path.match(/^\/v1\/admin\/profiles\/([a-zA-Z0-9_-]+)$/);
    if (request.method === 'DELETE' && profMatch) {
      if (!authCtx.isAdmin) return jsonResponse({ error: { message: 'Admin token required' } }, 403);
      const deleted = await deleteProfile(env, profMatch[1]);
      return jsonResponse({ ok: deleted }, deleted ? 200 : 404);
    }

    // Phase 4 & 5: Local Bridge Relay & Device Capability Registry (Android Bluetooth / Desktop)
    if (request.method === 'GET' && path === '/v1/bridge/devices') {
      const devices = await listBridgeDevices(env);
      return jsonResponse({ ok: true, devices });
    }
    if (request.method === 'POST' && path === '/v1/bridge/register') {
      let body = {};
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      try {
        const mainDev = await registerBridgeDevice(env, body);
        const peripherals = [];
        for (const p of (Array.isArray(body?.peripherals) ? body.peripherals.slice(0, 30) : [])) {
          peripherals.push(await registerBridgeDevice(env, { ...p, bridgeId: mainDev.bridgeId || mainDev.id }));
        }
        return jsonResponse({ ok: true, device: mainDev, peripheralsCount: peripherals.length });
      } catch (err) {
        return jsonResponse({ error: { message: err?.message || 'Register failed' } }, 400);
      }
    }
    const delBrMatch = path.match(/^\/v1\/bridge\/devices\/([a-zA-Z0-9_:-]+)$/);
    if (request.method === 'DELETE' && delBrMatch) {
      await deleteBridgeDevice(env, delBrMatch[1]);
      return jsonResponse({ ok: true });
    }
    if (request.method === 'POST' && path === '/v1/bridge/command') {
      let body = {};
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      try {
        const cmd = await enqueueBridgeCommand(env, {
          bridgeId: body.bridgeId || null,
          deviceId: body.deviceId || body.alias,
          command: body.command,
          args: body.args || {},
          riskLevel: Number(body.riskLevel || 2)
        });
        return jsonResponse({ ok: true, command: cmd });
      } catch (err) {
        return jsonResponse({ error: { message: err?.message || 'Bridge command rejected' } }, 400);
      }
    }
    if (request.method === 'GET' && path === '/v1/bridge/poll') {
      const bridgeId = url.searchParams.get('bridgeId') || '';
      if (!bridgeId) return jsonResponse({ error: { message: 'bridgeId query param required' } }, 400);
      const commands = await pollBridgeCommands(env, bridgeId);
      return jsonResponse({ ok: true, commands });
    }
    if (request.method === 'POST' && path === '/v1/bridge/result') {
      let body = {};
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      try {
        const updated = await reportBridgeCommandResult(env, body.cmdId || body.id, {
          ok: body.ok !== false,
          evidence: body.evidence || null,
          error: body.error || null,
          deviceStateUpdate: body.deviceStateUpdate || null
        });
        return jsonResponse({ ok: true, command: updated });
      } catch (err) {
        return jsonResponse({ error: { message: err?.message || 'Result report failed' } }, 400);
      }
    }
    const brCmdMatch = path.match(/^\/v1\/bridge\/commands\/([a-zA-Z0-9_-]+)$/);
    if (request.method === 'GET' && brCmdMatch) {
      const cmd = await getBridgeCommand(env, brCmdMatch[1]);
      return cmd ? jsonResponse({ ok: true, command: cmd }) : jsonResponse({ error: { message: 'Command not found' } }, 404);
    }

    if (request.method === 'POST' && path === '/v1/agent/run') {
      if (!isEndpointEnabled('agent')) {
        return jsonResponse({ error: { message: 'Agent endpoint is disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      }
      let body;
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      let messages = Array.isArray(body?.messages)
        ? body.messages
        : (body?.prompt ? [{ role: 'user', content: String(body.prompt) }] : null);
      if (!messages?.length) {
        return jsonResponse({ error: { message: 'messages or prompt is required' } }, 400);
      }
      if (!body?.no_memory && request.headers.get('x-no-memory') !== 'true') {
        const memHit = await resolveMemoryForRequest(env, authCtx, body, null);
        if (memHit) messages = injectMemoryMessage(messages, memHit.scope, memHit.content).messages;
      }
      const grp = body.group || 'agent';
      if (authCtx.allowedGroups && !authCtx.allowedGroups.includes(grp)) {
        return jsonResponse({ error: { message: `Token not allowed for group: ${grp}` } }, 403);
      }
      const reqSteps = Number(body.max_steps ?? body.maxSteps ?? 5);
      const wantAsync = url.searchParams.get('async') === '1' || Boolean(body?.async);
      const rbCfg = getServerManagerConfig().renderBridge;
      const shouldOffloadAgent = body?.offload === 'render' || wantAsync
        || (rbCfg?.offloadDeepAgents !== false && reqSteps > 5);
      const sessionKey = computeSessionKey(request, body, grp);
      const skillId = body.skill || request.headers.get('x-gateway-skill') || null;
      const useMcps = body.use_mcps ?? body.useMcps ?? null;

      if (isSubsystemIsolated('agent_tools')) {
        return jsonResponse({ error: { message: 'Agent subsystem temporarily isolated by Watchdog heartbeat guard', code: 'subsystem_isolated' } }, 503);
      }

      if (wantAsync) {
        let offloadedTo = null;
        if (shouldOffloadAgent && body?.offload !== 'edge') {
          const off = await tryOffloadToRender({
            env,
            ctx,
            path: '/internal/agent/deep',
            body: { messages, group: grp, skill: skillId, maxSteps: reqSteps, async: true }
          });
          if (off.offloaded) {
            return jsonResponse({ ...off.json, offloadedTo: 'render' }, off.status, { 'X-Gateway-Executor': 'render' });
          }
          offloadedTo = 'edge-waitUntil';
        }
        const job = await createAgentJob(env, { kind: 'agent', group: grp, skillId, sessionKey, offloadedTo });
        const runBg = (async () => {
          await updateAgentJob(env, job.id, { status: 'running' });
          const agentT0 = Date.now();
          try {
            const res = await runGatewayAgentLoop({
              env, ctx, messages, group: grp, skillId, useMcps, maxSteps: reqSteps,
              sessionKey,
              checkpointSessionId: sessionKey || job.id,
              shouldCancel: () => isAgentJobCancelled(env, job.id),
              onStep: async ({ step, toolTrace, provider, model }) => {
                await updateAgentJob(env, job.id, {
                  stepLog: [{ step, toolCount: toolTrace.length, provider, model, at: new Date().toISOString() }, ...(job.stepLog || [])].slice(0, 20)
                });
              }
            });
            beatSubsystem('agent_tools', { ok: res.ok, latencyMs: Date.now() - agentT0, error: res.error });
            if (res.cancelled) {
              await updateAgentJob(env, job.id, { status: 'cancelled', result: res });
            } else if (!res.ok) {
              await updateAgentJob(env, job.id, { status: 'failed', error: res.error || 'Agent run failed', result: res });
            } else {
              await updateAgentJob(env, job.id, { status: 'completed', result: res });
            }
          } catch (err) {
            await updateAgentJob(env, job.id, { status: 'failed', error: err?.message || 'Background agent job error' });
          }
        })();
        if (ctx?.waitUntil) ctx.waitUntil(runBg);
        else await runBg;
        return jsonResponse({
          ok: true,
          jobId: job.id,
          status: job.status,
          checkpointSessionId: sessionKey || job.id,
          pollUrl: `/v1/agent/jobs/${job.id}`
        }, 202);
      }

      if (shouldOffloadAgent && body?.offload !== 'edge') {
        const off = await tryOffloadToRender({
          env,
          ctx,
          path: '/internal/agent/deep',
          body: {
            messages,
            group: grp,
            skill: skillId,
            maxSteps: reqSteps,
            async: false
          }
        });
        if (off.offloaded) {
          return jsonResponse({ ...off.json, offloadedTo: 'render' }, off.status, { 'X-Gateway-Executor': 'render' });
        }
      }
      const agentT0 = Date.now();
      const res = await runGatewayAgentLoop({
        env,
        ctx,
        messages,
        group: grp,
        skillId,
        useMcps,
        maxSteps: reqSteps,
        sessionKey,
        checkpointSessionId: sessionKey
      });
      beatSubsystem('agent_tools', { ok: res.ok, latencyMs: Date.now() - agentT0, error: res.error });
      if (!res.ok) {
        recordTelemetry(env, ctx, { group: 'agent_run', ok: false });
        return jsonResponse({ error: { message: res.error, toolTrace: res.toolTrace, attempts: res.attempts } }, res.status || 503);
      }
      recordTelemetry(env, ctx, { group: 'agent_run', ok: true, latencyMs: Date.now() - agentT0, usage: res.json?.usage });
      recordAuditLog({ group: 'agent_run', provider: res.provider, model: res.model, status: 200, ok: true });
      return jsonResponse({
        ok: true,
        group: res.group,
        provider: res.provider,
        model: res.model,
        skill: res.skill,
        steps: res.steps,
        checkpointSessionId: res.checkpointSessionId,
        toolTrace: res.toolTrace,
        reply: res.reply
      }, 200, {
        'X-Gateway-Provider': res.provider || '-',
        'X-Gateway-Model': res.model || '-',
        'X-Gateway-Agent-Steps': String(res.steps || 1)
      });
    }

    // R5: Async Agent Jobs & R6: Checkpoints / Rewind
    if (request.method === 'GET' && path === '/v1/agent/jobs') {
      const jobs = await listAgentJobs(env, Number(url.searchParams.get('limit') || 20));
      return jsonResponse({ ok: true, count: jobs.length, jobs });
    }
    const jobCancelMatch = path.match(/^\/v1\/agent\/jobs\/([a-zA-Z0-9_.-]+)\/cancel$/);
    if (request.method === 'POST' && jobCancelMatch) {
      const job = await cancelAgentJob(env, jobCancelMatch[1]);
      return job ? jsonResponse({ ok: true, job }) : jsonResponse({ error: { message: 'Job not found' } }, 404);
    }
    const jobGetMatch = path.match(/^\/v1\/agent\/jobs\/([a-zA-Z0-9_.-]+)$/);
    if (request.method === 'GET' && jobGetMatch) {
      const job = await getAgentJob(env, jobGetMatch[1]);
      return job ? jsonResponse({ ok: true, job }) : jsonResponse({ error: { message: 'Job not found' } }, 404);
    }
    const chkptMatch = path.match(/^\/v1\/agent\/sessions\/([^/]+)\/checkpoints$/);
    if (request.method === 'GET' && chkptMatch) {
      const sid = decodeURIComponent(chkptMatch[1]);
      const checkpoints = await getAgentCheckpoints(env, sid);
      return jsonResponse({ ok: true, sessionId: sid, count: checkpoints.length, checkpoints });
    }
    const rewindMatch = path.match(/^\/v1\/agent\/sessions\/([^/]+)\/rewind$/);
    if (request.method === 'POST' && rewindMatch) {
      const sid = decodeURIComponent(rewindMatch[1]);
      let body = {};
      try { body = await request.json(); } catch {}
      const snapped = await rewindAgentCheckpoints(env, sid, body?.stepIndex ?? body?.step);
      if (!snapped) return jsonResponse({ error: { message: 'No checkpoint found for session' } }, 404);
      if (!body?.resume) {
        return jsonResponse({ ok: true, rewoundToStep: snapped.step, checkpoint: snapped });
      }
      const nextMsgs = body?.prompt
        ? [...snapped.messages, { role: 'user', content: String(body.prompt) }]
        : snapped.messages;
      const resumed = await runGatewayAgentLoop({
        env,
        ctx,
        messages: nextMsgs,
        group: snapped.group || 'agent',
        skillId: snapped.skillId || null,
        maxSteps: Number(body?.maxSteps ?? 4),
        sessionKey: sid,
        checkpointSessionId: sid,
        initialToolTrace: snapped.toolTrace,
        startStep: snapped.step + 1
      });
      return jsonResponse({ ok: resumed.ok, rewoundToStep: snapped.step, resumed });
    }

    // R9: Subagent endpoint
    if (request.method === 'POST' && path === '/v1/agent/subagent') {
      let body;
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      try {
        const res = await runSubagentTask({
          env,
          ctx,
          task: body?.task || body?.prompt,
          mode: body?.mode || 'default',
          group: body?.group || 'agent',
          skill: body?.skill || null,
          useMcps: body?.useMcps ?? null,
          maxSteps: body?.maxSteps || 3,
          sessionKey: computeSessionKey(request, body, 'subagent')
        });
        return jsonResponse(res, res.ok ? 200 : (res.status || 503));
      } catch (err) {
        return jsonResponse({ error: { message: err?.message || 'Subagent error' } }, 400);
      }
    }

    // R4: Deep Research endpoint (sync or ?async=1)
    if (request.method === 'POST' && path === '/v1/research') {
      let body;
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      const question = String(body?.question || body?.prompt || '').trim();
      if (!question) return jsonResponse({ error: { message: 'question is required' } }, 400);
      const wantAsync = url.searchParams.get('async') === '1' || Boolean(body?.async);
      if (wantAsync) {
        const job = await createAgentJob(env, { kind: 'research', group: 'agent', sessionKey: `research:${Date.now()}` });
        const runBg = (async () => {
          await updateAgentJob(env, job.id, { status: 'running' });
          try {
            const res = await runDeepResearch({
              env, ctx, question,
              maxRounds: body?.maxRounds || 2,
              sourcesPerRound: body?.sourcesPerRound || 4,
              onProgress: async (p) => {
                await updateAgentJob(env, job.id, { stepLog: [{ ...p, at: new Date().toISOString() }, ...(job.stepLog || [])].slice(0, 20) });
              }
            });
            await updateAgentJob(env, job.id, { status: res.ok ? 'completed' : 'failed', result: res, error: res.error || null });
          } catch (err) {
            await updateAgentJob(env, job.id, { status: 'failed', error: err?.message || 'Research error' });
          }
        })();
        if (ctx?.waitUntil) ctx.waitUntil(runBg);
        else await runBg;
        return jsonResponse({ ok: true, jobId: job.id, status: 'queued', pollUrl: `/v1/agent/jobs/${job.id}` }, 202);
      }
      const res = await runDeepResearch({
        env, ctx, question,
        maxRounds: body?.maxRounds || 2,
        sourcesPerRound: body?.sourcesPerRound || 4
      });
      return jsonResponse(res, res.ok ? 200 : (res.status || 503));
    }

    // R10: Codebase context / repo-map outline endpoint
    if (request.method === 'POST' && path === '/v1/context/outline') {
      let body;
      try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
      const files = Array.isArray(body?.files) ? body.files : (body?.path && body?.content ? [{ path: body.path, content: body.content }] : []);
      if (!files.length) return jsonResponse({ error: { message: 'files array [{path, content}] is required' } }, 400);
      return jsonResponse(buildRepoMap(files, { maxChars: body?.maxChars || 12000 }));
    }

    // R7: Artifacts / Canvas snapshots + sandboxed preview
    if (path === '/v1/artifacts') {
      if (request.method === 'GET') {
        const items = await listArtifacts(env, Number(url.searchParams.get('limit') || 25));
        return jsonResponse({ ok: true, count: items.length, artifacts: items });
      }
      if (request.method === 'POST') {
        let body;
        try { body = await request.json(); } catch { return jsonResponse({ error: { message: 'Invalid JSON' } }, 400); }
        try {
          const art = await saveArtifact(env, body || {});
          return jsonResponse({ ok: true, artifact: art, viewerUrl: `/artifacts/${art.id}` }, 201);
        } catch (err) {
          return jsonResponse({ error: { message: err?.message || 'Artifact save failed' } }, 400);
        }
      }
    }
    const artApiMatch = path.match(/^\/v1\/artifacts\/([a-zA-Z0-9_.-]+)$/);
    if (artApiMatch) {
      if (request.method === 'GET') {
        const art = await getArtifact(env, artApiMatch[1]);
        return art ? jsonResponse({ ok: true, artifact: art, viewerUrl: `/artifacts/${art.id}` }) : jsonResponse({ error: { message: 'Artifact not found' } }, 404);
      }
      if (request.method === 'DELETE') {
        const deleted = await deleteArtifact(env, artApiMatch[1]);
        return jsonResponse({ ok: deleted }, deleted ? 200 : 404);
      }
    }
    const artViewMatch = path.match(/^\/artifacts\/([a-zA-Z0-9_.-]+)$/);
    if (request.method === 'GET' && artViewMatch) {
      const art = await getArtifact(env, artViewMatch[1]);
      if (!art) return jsonResponse({ error: { message: 'Artifact not found' } }, 404);
      return new Response(renderArtifactViewerHTML(art), {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self' data: blob:;"
        }
      });
    }

    // Group-specific routes: /v1/group/:group/chat/completions and /v1/group/:group/messages
    const groupMatch = path.match(/^\/v1\/group\/([a-z]+)\/(chat\/completions|messages)$/);
    if (request.method === 'POST' && groupMatch) {
      const [, groupName, endpoint] = groupMatch;
      if (!isEndpointEnabled(endpoint === 'chat/completions' ? 'chat' : 'anthropic')) {
        return jsonResponse({ error: { message: `Endpoint disabled by Server Manager`, code: 'endpoint_disabled' } }, 503);
      }
      if (!GROUPS[groupName] && groupName !== 'auto') {
        return jsonResponse({ error: { message: `Unknown group: ${groupName}` } }, 404);
      }
      if (authCtx.allowedGroups && groupName !== 'auto' && !authCtx.allowedGroups.includes(groupName)) {
        return jsonResponse({ error: { message: `Token not allowed for group: ${groupName}` } }, 403);
      }
      if (endpoint === 'chat/completions') return handleChat(request, env, ctx, groupName, authCtx);
      return handleAnthropicMessages(request, env, ctx, groupName);
    }

    if (request.method === 'POST' && (path === '/v1/chat/completions' || path === '/chat/completions')) {
      if (!isEndpointEnabled('chat')) return jsonResponse({ error: { message: 'Chat endpoint disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      return handleChat(request, env, ctx, null, authCtx);
    }

    if (request.method === 'POST' && (path === '/v1/messages' || path === '/messages')) {
      if (!isEndpointEnabled('anthropic')) return jsonResponse({ error: { message: 'Anthropic endpoint disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      return handleAnthropicMessages(request, env, ctx, null);
    }

    if (request.method === 'POST' && (path === '/v1/messages/count_tokens' || path === '/messages/count_tokens')) {
      if (!isEndpointEnabled('anthropic')) return jsonResponse({ error: { message: 'Anthropic endpoint disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      return handleAnthropicCountTokens(request);
    }

    if (request.method === 'POST' && (path === '/v1/responses' || path === '/responses')) {
      if (!isEndpointEnabled('responses')) return jsonResponse({ error: { message: 'Responses endpoint disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      return handleResponses(request, env, ctx);
    }

    if (request.method === 'POST' && (path === '/v1/images/generations' || path === '/v1/pics')) {
      if (!isEndpointEnabled('pics')) return jsonResponse({ error: { message: 'Image generation disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      if (authCtx.allowedGroups && !authCtx.allowedGroups.includes('pics')) {
        return jsonResponse({ error: { message: 'Token not allowed for pics' } }, 403);
      }
      return handleImages(request, env, ctx);
    }

    if (request.method === 'POST' && (path === '/v1/images/jobs' || path === '/v1/pics/jobs')) {
      if (!isEndpointEnabled('pics')) return jsonResponse({ error: { message: 'Image generation disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      if (authCtx.allowedGroups && !authCtx.allowedGroups.includes('pics')) {
        return jsonResponse({ error: { message: 'Token not allowed for pics' } }, 403);
      }
      return handleImageJobCreate(request, env);
    }

    if (request.method === 'POST' && path === '/v1/images/fetch-url') {
      if (!isEndpointEnabled('pics')) return jsonResponse({ error: { message: 'Image generation disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      if (authCtx.allowedGroups && !authCtx.allowedGroups.includes('pics')) {
        return jsonResponse({ error: { message: 'Token not allowed for pics' } }, 403);
      }
      return handleImageFetch(request);
    }

    if (request.method === 'GET' && path.startsWith('/v1/images/jobs/')) {
      if (!isEndpointEnabled('pics')) return jsonResponse({ error: { message: 'Image generation disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      if (authCtx.allowedGroups && !authCtx.allowedGroups.includes('pics')) {
        return jsonResponse({ error: { message: 'Token not allowed for pics' } }, 403);
      }
      return handleImageJobStatus(request, env, decodeURIComponent(path.slice('/v1/images/jobs/'.length)));
    }

    if (request.method === 'POST' && (path === '/v1/videos/generations' || path === '/v1/videos')) {
      if (!isEndpointEnabled('videos')) return jsonResponse({ error: { message: 'Video generation disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      if (authCtx.allowedGroups && !authCtx.allowedGroups.includes('video')) {
        return jsonResponse({ error: { message: 'Token not allowed for video' } }, 403);
      }
      return handleVideos(request, env);
    }

    if (request.method === 'POST' && (path === '/v1/embeddings' || path === '/embeddings')) {
      if (!isEndpointEnabled('embeddings')) return jsonResponse({ error: { message: 'Embeddings disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      return handleEmbeddings(request, env, ctx);
    }

    if (request.method === 'POST' && path === '/v1/audio/transcriptions') {
      if (!isEndpointEnabled('audio')) return jsonResponse({ error: { message: 'Audio endpoint disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      return handleAudioTranscriptions(request, env, ctx);
    }

    if (request.method === 'POST' && path === '/v1/audio/speech') {
      if (!isEndpointEnabled('audio')) return jsonResponse({ error: { message: 'Audio endpoint disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      return handleTTS(request, env, ctx);
    }

    if (request.method === 'POST' && path === '/v1/structured') {
      if (!isEndpointEnabled('structured')) return jsonResponse({ error: { message: 'Structured JSON disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      return handleStructured(request, env, ctx);
    }

    if (request.method === 'POST' && path === '/v1/vision/ocr') {
      if (!isEndpointEnabled('vision')) return jsonResponse({ error: { message: 'Vision OCR disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      return handleVisionOCR(request, env, ctx);
    }

    if (request.method === 'POST' && path === '/mcp') {
      if (!isEndpointEnabled('mcp')) return jsonResponse({ error: { message: 'MCP endpoint disabled by Server Manager', code: 'endpoint_disabled' } }, 503);
      if (isSubsystemIsolated('mcp_hub')) return jsonResponse({ error: { message: 'MCP subsystem temporarily isolated by Watchdog heartbeat guard', code: 'subsystem_isolated' } }, 503);
      const mcpRoute = opts => (opts.payload?.race ? routeParallelRace(opts) : routeChatCompletion(opts));
      const mcpOut = await handleMCPRequest(request, env, ctx, authCtx, mcpRoute);
      beatSubsystem('mcp_hub', { ok: !mcpOut?.error, error: mcpOut?.error?.message || null });
      if (mcpOut?.notification) {
        return new Response(null, { status: 202, headers: CORS_HEADERS });
      }
      return jsonResponse(mcpOut, 200);
    }

    return jsonResponse({ error: { message: `Route not found: ${request.method} ${path}` } }, 404);
    } catch (err) {
      const msg = String(err?.message || err || 'internal error').slice(0, 300);
      return jsonResponse({
        error: { message: `Gateway internal error: ${msg}`, type: 'gateway_internal_error', code: 'internal_error' }
      }, 500);
    }
  },

  async scheduled(_event, env, ctx) {
    setQuotaWaitUntilCtx(ctx);
    await Promise.all([
      hydrateFromKV(env),
      hydrateAlertsFromKV(env),
      hydrateQuotaFromKV(env),
      hydrateSkillsAndMcpsFromKV(env),
      hydratePipelinesFromKV(env)
    ]);
    const logCronErr = (step, err) => {
      console.error(JSON.stringify({ event: 'cron_error', step, error: err?.message || String(err) }));
    };
    ctx.waitUntil((async () => {
      // 1. Keep Render companion warm only when Render Bridge is configured & enabled
      const mgr = getServerManagerConfig();
      const rbStatus = getRenderBridgeStatus(env);
      if (rbStatus.configured && rbStatus.enabled && mgr.renderBridge?.keepWarm !== false) {
        const ping = await pingRenderHealth({ env }).catch(err => ({ ok: false, error: err?.message || String(err) }));
        beatSubsystem('render_bridge', { ok: Boolean(ping?.ok), latencyMs: ping?.latencyMs ?? null, error: ping?.error || null });
        if (!ping?.ok) console.warn(JSON.stringify({ event: 'render_ping_failed', error: ping?.error || 'unreachable' }));
      } else {
        beatSubsystem('render_bridge', { ok: true });
      }
      // 2. Throttle heavy external syncs: full scan every 6h, catalog sync hourly (not 144x/day)
      const nowUtc = new Date();
      const isResearchWindow = nowUtc.getUTCHours() % 6 === 0 && nowUtc.getUTCMinutes() < 12;
      const isHourlySync = nowUtc.getUTCMinutes() < 10;
      if (isResearchWindow) {
        await scanFreeProviders(env, ctx, { probeKeys: true }).catch(err => logCronErr('scanFreeProviders', err));
      } else if (isHourlySync) {
        await syncDynamicCatalog(env, ctx).catch(err => logCronErr('syncDynamicCatalog', err));
      }
      // Stop running LLM-based self-heal + cache flushes every 10m in fresh cron isolates
      await runWatchdogSelfHealCycle({
        env,
        ctx,
        trigger: isResearchWindow ? 'cron_research' : 'cron_heartbeat',
        withAi: isResearchWindow,
        withResearch: isResearchWindow
      }).catch(err => logCronErr('watchdog', err));
      // Canary Healer: probe parked models to un-park refilled buckets early.
      // Scale probe count with backlog so mass-parked groups recover fast.
      const activeCdCount = getQuotaCooldowns().length;
      const cronMaxProbes = activeCdCount > 5 ? 8 : 3;
      await runQuotaCanaryHealer(env, { maxProbes: cronMaxProbes }).catch(err => logCronErr('canaryHealer', err));
      // 3. Execute due durable KV cron schedules
      const due = getDueSchedules(nowUtc);
      for (const sched of due.slice(0, 5)) {
        await executeScheduleItem({ env, ctx, sched }).catch(err => logCronErr(`schedule:${sched?.id}`, err));
      }
      // 4. Maintenance bots & D1 log pruning on hourly cadence
      if (isHourlySync) {
        await runMaintenanceBots(env, ctx, { trigger: 'cron' }).catch(err => logCronErr('maintenanceBots', err));
        await pruneOldLogs(env, 2000).catch(err => logCronErr('pruneOldLogs', err));
      }
      await persistTelemetryAndLogsNow(env).catch(err => logCronErr('persistLogs', err));
    })());
    // PHASE 2: Check exhaustion alerts and send Telegram notifications
    const alerts = checkExhaustionAlerts();
    if (alerts.length > 0) {
      for (const alert of alerts) {
        if (alert.type === 'quota_exhaustion' && alert.prediction) {
          const p = sendQuotaExhaustionAlert(alert.provider, alert.slotIndex, alert.prediction).catch(() => {});
          if (ctx?.waitUntil) ctx.waitUntil(p);
        } else if (alert.type === 'provider_degradation' && alert.health) {
          const p = sendProviderHealthAlert(alert.provider, alert.health).catch(() => {});
          if (ctx?.waitUntil) ctx.waitUntil(p);
        }
      }
    }
  }
};
