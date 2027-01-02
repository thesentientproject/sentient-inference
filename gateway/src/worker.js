/**
 * Sentient Inference — clean routing gateway Worker.
 * OpenAI / Anthropic / Gemini protocol adapters, free/paid catalog,
 * credential groups with stacked-key failover, minimal admin API and Command Center.
 */
import {
  applyHeaders,
  collectRuntimeSecrets,
  constantTimeEqual,
  corsHeaders,
  errorResponse,
  extractBearerToken,
  isAdminAuthorized,
  jsonResponse,
  readJson
} from './core/http.js';
import { emptyState, getD1OffloadHooks, getStore, registerD1OffloadHooks, saveKeyOverrides, saveState } from './core/state.js';
import { PERSONA_MAX_CHARS, PERSONA_TEMPLATES, buildRuntimeContextBlock, getRuntimeConfig, isValidTimezone, mergeModelOverride, resolveContextConfig, resolvePersonaConfig, sanitizePersonaText, shouldAutoSearch } from './core/config.js';
import { buildCatalogEntries, getCatalogView, listVisibleModels, routeChat } from './core/router.js';
import { classifyProviderModels, discoverProvider } from './core/catalog.js';
import { anthropicToOpenAIRequest } from './core/adapters.js';
import { AGENT_TOOL_NAMES } from './core/agent-tools.js';
import { agentSse, runAgentLoop } from './core/agent.js';
import { approveAgentRun, cancelAgentRun, getAgentRunEvents, getAgentRunStatus, runAgentRuntime } from './core/agent-runtime.js';
import {
  deleteCronJob,
  deleteMemory,
  listCronJobs,
  listMemories,
  resolveAgentLimits,
  runCronJobById,
  runDueCronJobs,
  saveMemory,
  searchMemories,
  upsertCronJob
} from './core/agent-harness.js';
import {
  claimDevicePairing,
  initDevicePairing,
  listDevicesForWorkspace,
  resolveAuthContext,
  revokeDeviceAndTokens,
  roleAtLeast,
  sanitizeWorkspaceId
} from './core/devices.js';
import {
  createWorkspace,
  hasD1,
  insertGatewayLog,
  listArtifacts,
  listWorkspaces,
  pruneArtifacts,
  runRetentionSweep
} from './store/d1.js';
import { buildEgressView, parseProxyUrl, resolveEgressSettings } from './core/egress-policy.js';
import { buildChannelsView, handleChannelMessage, verifyWecomGetHandshake } from './core/channels.js';
import { SEARCH_PROVIDER_REGISTRY, buildSearchConfigView, formatSearchResultsUntrusted, runSearchWithFailover, resolveSearchConfig } from './core/websearch.js';
import {
  compatEstimatePayloadTokens,
  compatResponsesToOpenAIRequest,
  compatOpenAIToResponsesJson,
  compatOpenAIStreamToResponsesStream,
  compatCompletionsToOpenAIRequest,
  compatOpenAIToCompletionsJson,
  compatOpenAIStreamToCompletionsStream,
  compatListGeminiModels,
  compatGeminiToOpenAIRequest,
  compatOpenAIToGeminiJson,
  compatOpenAIStreamToGeminiStream,
  compatListOllamaTags,
  compatOllamaToOpenAIRequest,
  compatOpenAIToOllamaJson,
  compatOpenAIStreamToOllamaStream
} from './core/compat.js';
import { checkForUpdate } from './core/update-check.js';
import { availableKeys, getGroupRuntime, groupQuotaRemaining, keySummary, resetRuntimeState } from './core/keys.js';
import { clearGroupKeys, isLocalMode, saveEnvSecret, saveGroupKeys, clearEnvSecret } from './core/keystore.js';
import { hydrateSkillsAndMcpsFromKV, listSkills, saveSkill, toggleSkill, rollbackSkillVersion, importSkillsBundle, deleteSkill, listRemoteMcps, saveRemoteMcp, toggleRemoteMcp, deleteRemoteMcp, inspectRemoteMcpCapabilities, refreshMcpOAuthToken } from './skills.js';
import { renderCommandCenterHTML } from './command-center-html.js';
import { OPENAPI_SPEC } from './openapi-json.js';

const VERSION = '3.0.0';

const updateCache = new Map();

function baseHeaders(extra = {}) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extra
  };
}

function htmlResponse(request, env) {
  const html = renderCommandCenterHTML();
  return new Response(html, {
    status: 200,
    headers: baseHeaders({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    })
  });
}

function wantsHtml(request) {
  const accept = request.headers.get('accept') || '';
  return accept.includes('text/html') || accept.includes('application/xhtml+xml');
}

function normalizePath(pathname) {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed || '/';
}

function unauthorized() {
  const res = errorResponse(401, 'Unauthorized', 'unauthorized');
  res.headers.set('WWW-Authenticate', 'Bearer realm="sentient-inference"');
  return res;
}

function ensureD1OffloadHooks(env) {
  if (!hasD1(env) || getD1OffloadHooks()) return;
  registerD1OffloadHooks({
    async onLog(e, item) {
      return insertGatewayLog(e, item);
    },
    async onStateSaved(e, stateObj) {
      return insertGatewayLog(e, {
        id: `state_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        level: 'info',
        source: 'state',
        message: 'Gateway state snapshot saved',
        detail: stateObj?.updatedAt || null
      });
    },
    async onKeysSaved(e) {
      return insertGatewayLog(e, {
        id: `keys_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        level: 'info',
        source: 'keystore',
        message: 'Gateway key overrides updated'
      });
    },
    async onStateCleared(e) {
      return insertGatewayLog(e, {
        id: `clear_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        level: 'warn',
        source: 'state',
        message: 'Gateway persistent state cleared'
      });
    }
  });
}

function forbidden(message = 'Insufficient role', code = 'insufficient_role') {
  return errorResponse(403, message, code);
}

async function checkAgentAuth(request, env, store, { minRole = 'agent_restricted' } = {}) {
  const config = getRuntimeConfig(env, store);
  const ctx = await resolveAuthContext(request, env, store, { paidTokenOverride: config.routing.paidToken || '' });
  if (!ctx.authorized) return { ...ctx, response: ctx.status === 401 ? unauthorized() : errorResponse(ctx.status || 403, ctx.error || 'Forbidden', ctx.code || 'forbidden') };
  if (!roleAtLeast(ctx.role, minRole)) {
    return { ...ctx, authorized: false, status: 403, code: 'insufficient_role', response: forbidden(`Role "${ctx.role}" cannot perform this action (requires "${minRole}")`) };
  }
  return ctx;
}

function publicHealth(env) {
  return {
    ok: true,
    name: 'Sentient Inference',
    version: VERSION,
    mode: isLocalMode(env) ? 'local' : 'cloudflare',
    time: new Date().toISOString()
  };
}

function providerView(provider, env, store, now) {
  return {
    id: provider.id,
    label: provider.label,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    baseUrlTemplate: provider.baseUrlTemplate || provider.baseUrl,
    baseUrlEnv: provider.baseUrlEnv,
    extraEnvs: provider.extraEnvs || [],
    missingConfig: provider.missingConfig || [],
    statusNote: provider.statusNote || null,
    ipBoundFree: Boolean(provider.ipBoundFree),
    ipBoundNotice: provider.ipBoundNotice || null,
    timeoutMs: provider.timeoutMs,
    enabled: provider.enabled,
    custom: provider.custom,
    local: Boolean(provider.local),
    headerNames: Object.keys(provider.headers || {}),
    groups: provider.groups.map(group => {
      const runtime = getGroupRuntime(store, group, now);
      const remaining = groupQuotaRemaining(group, store, now);
      return {
        id: group.id,
        providerId: group.providerId,
        name: group.name,
        env: group.env,
        keyless: group.keyless,
        keySource: group.keySource,
        allowedTiers: group.allowedTiers,
        quotaLimit: group.quotaLimit,
        quotaUsed: runtime.used,
        quotaRemaining: remaining === Infinity ? null : remaining,
        rpmLimit: group.rpmLimit,
        tpmLimit: group.tpmLimit,
        keyCount: group.keys.length,
        availableKeys: availableKeys(group, store, now).length
      };
    })
  };
}

const KEY_META_FETCH_PROVIDERS = new Set(['github', 'openrouter', 'huggingface']);

async function keyFingerprint(secret) {
  const bytes = new TextEncoder().encode(String(secret || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < 12; i++) hex += arr[i].toString(16).padStart(2, '0');
  return `kf_${hex}`;
}

async function fetchProviderKeyMetadata(providerId, secret, fetchImpl = fetch) {
  const pid = String(providerId || '').toLowerCase();
  const headers = { Authorization: `Bearer ${secret}`, Accept: 'application/json' };
  const fetchedAt = new Date().toISOString();

  if (pid === 'github') {
    const res = await fetchImpl('https://api.github.com/user', {
      headers: { ...headers, 'User-Agent': 'sentient-inference' }
    });
    if (!res.ok) return { ok: false, supported: true, error: `HTTP ${res.status}`, fetchedAt };
    const j = await res.json().catch(() => ({}));
    return {
      ok: true,
      supported: true,
      account: j.login || j.name || null,
      email: j.email || null,
      detail: j.name && j.login && j.name !== j.login ? j.name : null,
      metaNote: j.email ? null : 'Email not exposed (private or missing user:email scope)',
      fetchedAt
    };
  }

  if (pid === 'huggingface') {
    const res = await fetchImpl('https://huggingface.co/api/whoami-v2', { headers });
    if (!res.ok) return { ok: false, supported: true, error: `HTTP ${res.status}`, fetchedAt };
    const j = await res.json().catch(() => ({}));
    return {
      ok: true,
      supported: true,
      account: j.name || j.fullname || null,
      email: j.email || null,
      detail: j.fullname && j.name && j.fullname !== j.name ? j.fullname : null,
      metaNote: j.email ? null : 'Email not exposed by token scope',
      fetchedAt
    };
  }

  if (pid === 'openrouter') {
    const res = await fetchImpl('https://openrouter.ai/api/v1/auth/key', { headers });
    if (!res.ok) return { ok: false, supported: true, error: `HTTP ${res.status}`, fetchedAt };
    const j = await res.json().catch(() => ({}));
    const d = j.data || j;
    const parts = [];
    if (d.is_free_tier === true) parts.push('free tier');
    if (typeof d.usage === 'number') parts.push(`used $${d.usage.toFixed(4)}`);
    if (typeof d.limit === 'number') parts.push(`limit $${d.limit.toFixed(2)}`);
    return {
      ok: true,
      supported: true,
      account: d.label || null,
      email: null,
      detail: parts.join(' · ') || null,
      metaNote: 'Email not exposed by OpenRouter API',
      fetchedAt
    };
  }

  return {
    ok: false,
    supported: false,
    account: null,
    email: null,
    detail: null,
    metaNote: 'Email/account metadata not exposed by provider API',
    fetchedAt
  };
}

async function keyGroupsView(env, store, config) {
  const metaMap = store.state.keyMeta || {};
  const out = [];
  for (const provider of config.providers) {
    const supportsFetch = KEY_META_FETCH_PROVIDERS.has(String(provider.id || '').toLowerCase());
    for (const group of provider.groups) {
      const keys = [];
      for (const key of group.keys) {
        const base = keySummary(store.state, key);
        const fingerprint = await keyFingerprint(key.secret);
        const meta = metaMap[fingerprint] || {};
        keys.push({
          ...base,
          fingerprint,
          label: meta.label || '',
          email: meta.email || null,
          account: meta.account || null,
          detail: meta.detail || null,
          metaNote: meta.metaNote || null,
          fetchedAt: meta.fetchedAt || null,
          supportsFetch
        });
      }
      out.push({
        provider: provider.id,
        providerLabel: provider.label,
        group: group.name,
        id: group.id,
        env: group.env,
        keyless: group.keyless,
        keySource: group.keySource,
        allowedTiers: group.allowedTiers,
        extraEnvs: provider.extraEnvs || [],
        missingConfig: provider.missingConfig || [],
        statusNote: provider.statusNote || null,
        ipBoundFree: Boolean(provider.ipBoundFree),
        ipBoundNotice: provider.ipBoundNotice || null,
        supportsFetch,
        keys
      });
    }
  }
  return out;
}

function routingView(config) {
  return {
    aliases: config.routing.aliases,
    providerOrder: config.routing.providerOrder,
    enablePaid: config.routing.enablePaid,
    autoFallback: config.routing.autoFallback,
    qualifyModelIds: config.routing.qualifyModelIds,
    paidTokenSet: Boolean(config.routing.paidToken),
    probeTtlMs: config.routing.probeTtlMs
  };
}

function overviewView(env, url, store) {
  const config = getRuntimeConfig(env, store);
  const { entries } = buildCatalogEntries(env, store, { config });
  const keyStates = { active: 0, cooldown: 0, exhausted: 0, total: 0 };
  let groupCount = 0;
  for (const provider of config.providers) {
    for (const group of provider.groups) {
      groupCount++;
      for (const key of group.keys) {
        const summary = keySummary(store.state, key);
        keyStates.total++;
        keyStates[summary.state] = (keyStates[summary.state] || 0) + 1;
      }
    }
  }
  const visible = entries.filter(e => e.visible);
  return {
    ok: true,
    version: VERSION,
    mode: isLocalMode(env) ? 'local' : 'cloudflare',
    baseUrl: url.origin,
    tokenConfigured: Boolean(env.GATEWAY_TOKEN),
    providers: {
      total: config.providers.length,
      enabled: config.providers.filter(p => p.enabled).length,
      custom: config.providers.filter(p => p.custom).length
    },
    groups: groupCount,
    models: {
      total: entries.length,
      free: entries.filter(e => e.tier === 'free').length,
      paid: entries.filter(e => e.tier === 'paid').length,
      unknown: entries.filter(e => e.tier === 'unknown').length,
      visible: visible.length,
      visibleFree: visible.filter(e => e.tier === 'free').length,
      visiblePaid: visible.filter(e => e.tier === 'paid').length
    },
    keyStates,
    routing: routingView(config),
    updatedAt: store.state.updatedAt
  };
}

function statusView(env, store) {
  const config = getRuntimeConfig(env, store);
  const { entries } = buildCatalogEntries(env, store, { config });
  const visible = entries.filter(e => e.visible);
  let keyTotal = 0;
  const states = { active: 0, cooldown: 0, exhausted: 0 };
  for (const provider of config.providers) {
    for (const group of provider.groups) {
      for (const key of group.keys) {
        keyTotal++;
        states[keySummary(store.state, key).state]++;
      }
    }
  }
  return {
    ok: true,
    version: VERSION,
    mode: isLocalMode(env) ? 'local' : 'cloudflare',
    providers: config.providers.length,
    groups: config.providers.reduce((sum, p) => sum + p.groups.length, 0),
    models: {
      free: visible.filter(e => e.tier === 'free').length,
      paid: visible.filter(e => e.tier === 'paid').length,
      hidden: entries.length - visible.length
    },
    keys: { total: keyTotal, ...states },
    routing: {
      enablePaid: config.routing.enablePaid,
      autoFallback: config.routing.autoFallback,
      providerOrder: config.routing.providerOrder
    },
    updatedAt: store.state.updatedAt
  };
}

const LOCAL_MODEL_PRESETS = [
  { id: 'ollama_local', label: 'Ollama (Local)', protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', keyless: true, docsUrl: 'https://github.com/ollama/ollama/blob/main/docs/openai.md', notes: 'Local Ollama daemon (default port 11434).' },
  { id: 'lmstudio', label: 'LM Studio', protocol: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', keyless: true, docsUrl: 'https://lmstudio.ai/docs/app/api/endpoints/openai', notes: 'LM Studio Local Server (default port 1234).' },
  { id: 'llamacpp', label: 'llama.cpp Server', protocol: 'openai', baseUrl: 'http://127.0.0.1:8080/v1', keyless: true, docsUrl: 'https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md', notes: 'llama-server OpenAI-compatible HTTP endpoint.' },
  { id: 'vllm', label: 'vLLM', protocol: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', keyless: true, docsUrl: 'https://docs.vllm.ai/en/latest/serving/openai_compatible_server.html', notes: 'Self-hosted vLLM server (optional API key via --api-key).' },
  { id: 'localai', label: 'LocalAI', protocol: 'openai', baseUrl: 'http://127.0.0.1:8080/v1', keyless: true, docsUrl: 'https://localai.io/docs/getting-started/quickstart/', notes: 'Drop-in self-hosted OpenAI replacement.' },
  { id: 'jan', label: 'Jan', protocol: 'openai', baseUrl: 'http://127.0.0.1:1337/v1', keyless: true, docsUrl: 'https://jan.ai/docs/api-server', notes: 'Jan desktop local API server (default port 1337).' },
  { id: 'koboldcpp', label: 'KoboldCpp', protocol: 'openai', baseUrl: 'http://127.0.0.1:5001/v1', keyless: true, docsUrl: 'https://github.com/LostRuins/koboldcpp/wiki', notes: 'KoboldCpp OpenAI-compatible endpoint (default port 5001).' },
  { id: 'sglang', label: 'SGLang', protocol: 'openai', baseUrl: 'http://127.0.0.1:30000/v1', keyless: true, docsUrl: 'https://docs.sglang.ai/', notes: 'Self-hosted SGLang runtime (default port 30000).' },
  { id: 'remote_tunnel', label: 'Remote / Tunnel GPU (HTTPS)', protocol: 'openai', baseUrl: 'https://', keyless: false, docsUrl: 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/', notes: 'Expose a local runner via HTTPS Cloudflare Tunnel or Tailscale Funnel for Cloudflare Workers access.' }
];

function buildLocalModelsView(env, store, config, now) {
  const localProviders = config.providers
    .filter(p => p.local)
    .map(p => providerView(p, env, store, now));
  return {
    ok: true,
    mode: isLocalMode(env) ? 'local' : 'cloudflare',
    allowInsecureCustom: String(env.ALLOW_INSECURE_CUSTOM || '').trim() === '1',
    localhostAllowed: isLocalMode(env) || String(env.ALLOW_INSECURE_CUSTOM || '').trim() === '1',
    presets: LOCAL_MODEL_PRESETS,
    configured: localProviders
  };
}

function validateBaseUrl(raw, env) {
  let parsed;
  try {
    parsed = new URL(String(raw || ''));
  } catch {
    return { error: 'baseUrl must be a valid URL' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { error: 'baseUrl must use http or https' };
  const insecureAllowed = String(env.ALLOW_INSECURE_CUSTOM || '').trim() === '1';
  if (parsed.protocol === 'http:' && !isLocalMode(env) && !insecureAllowed) {
    return { error: 'Cloud custom endpoints require https:// unless ALLOW_INSECURE_CUSTOM=1', code: 'insecure_custom_url' };
  }
  return { upstreamBase: parsed.toString().replace(/\/+$/, '') };
}

async function handleAdmin(request, env, store, url, path, method) {
  const config = getRuntimeConfig(env, store);
  const now = Date.now();
  const segs = path.split('/').map(s => {
    try { return decodeURIComponent(s); } catch { return s; }
  });

  if (method === 'GET' && path === '/v1/admin/overview') {
    return jsonResponse(overviewView(env, url, store));
  }

  if (method === 'GET' && path === '/v1/admin/providers') {
    return jsonResponse({
      ok: true,
      providers: config.providers.map(p => providerView(p, env, store, now))
    });
  }

  if (method === 'DELETE' && segs[1] === 'v1' && segs[2] === 'admin' && segs[3] === 'providers' && segs[4]) {
    const id = segs[4];
    if (!store.state.customProviders?.[id]) {
      return errorResponse(404, `Custom/local provider not found: ${id}`, 'provider_not_found');
    }
    delete store.state.customProviders[id];
    if (store.state.catalog?.[id]) delete store.state.catalog[id];
    if (store.state.overrides?.providers?.[id]) delete store.state.overrides.providers[id];
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, deleted: id });
  }

  if (method === 'GET' && path === '/v1/admin/local-models') {
    return jsonResponse(buildLocalModelsView(env, store, config, now));
  }

  if (method === 'POST' && path === '/v1/admin/local-models/discover') {
    const body = await readJson(request) || {};
    const pid = String(body.provider || body.id || '').trim();
    if (!pid) return errorResponse(400, 'provider id is required', 'missing_provider');
    const provider = config.providerById.get(pid);
    if (!provider) return errorResponse(404, `Provider not found: ${pid}`, 'provider_not_found');
    const checked = validateBaseUrl(provider.baseUrl, env);
    if (checked.error) return errorResponse(400, checked.error, checked.code || 'invalid_base_url');
    const res = await discoverProvider(provider, env, store, { fetchImpl: fetch });
    if (res.ok) await saveState(env, { immediate: true });
    return jsonResponse(res, res.ok ? 200 : 502);
  }

  if (method === 'PUT' && path === '/v1/admin/providers') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const items = Array.isArray(body.providers)
      ? body.providers
      : (Array.isArray(body) ? body : [body.provider || body]);
    if (!items.length) return errorResponse(400, 'No providers supplied', 'bad_request');
    for (const item of items) {
      if (!item || typeof item !== 'object') return errorResponse(400, 'Invalid provider entry', 'bad_request');
      const id = String(item.id || '').trim();
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id)) return errorResponse(400, 'Provider id must match [a-zA-Z0-9_-]', 'invalid_provider_id');
      const seed = config.providerById.get(id);
      const isCustom = !seed || seed.custom;
      const protocol = item.protocol !== undefined ? String(item.protocol) : (seed?.protocol || 'openai');
      if (!['openai', 'anthropic', 'gemini'].includes(protocol)) {
        return errorResponse(400, 'Protocol must be openai, anthropic or gemini', 'invalid_protocol');
      }
      if (item.baseUrl !== undefined) {
        const checked = validateBaseUrl(item.baseUrl, env);
        if (checked.error) return errorResponse(400, checked.error, checked.code || 'invalid_base_url');
      }
      const headers = item.headers && typeof item.headers === 'object' && !Array.isArray(item.headers)
        ? Object.fromEntries(Object.entries(item.headers).map(([k, v]) => [String(k), String(v)]))
        : undefined;
      const timeoutMs = item.timeoutMs !== undefined ? Math.max(1000, Number(item.timeoutMs) || 60000) : undefined;
      if (isCustom) {
        const existingCustom = store.state.customProviders[id] || {};
        const baseUrl = item.baseUrl !== undefined ? String(item.baseUrl).trim() : existingCustom.baseUrl;
        if (!baseUrl) return errorResponse(400, 'baseUrl is required for a custom provider', 'missing_base_url');
        const isLocal = item.local !== undefined ? Boolean(item.local) : Boolean(existingCustom.local);
        const wantsKeyless = item.keyless !== undefined ? Boolean(item.keyless) : false;
        const groups = Array.isArray(item.groups) && item.groups.length
          ? item.groups.map(group => {
              if (!group || typeof group !== 'object') return null;
              const name = String(group.name || (isLocal ? 'local' : 'free')).trim();
              const isGrpKeyless = Boolean(group.keyless) || group.env === null;
              const envName = isGrpKeyless ? null : (group.env ? String(group.env).trim() : null);
              if (envName !== null && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) return null;
              const allowedTiers = ['free', 'paid', 'both'].includes(group.allowedTiers) ? group.allowedTiers : 'free';
              return { name, env: envName, allowedTiers, ...(isGrpKeyless ? { keyless: true } : {}) };
            }).filter(Boolean)
          : (wantsKeyless
            ? [{ name: isLocal ? 'local' : 'free', env: null, allowedTiers: 'free', keyless: true }]
            : (Array.isArray(existingCustom.groups) && existingCustom.groups.length
              ? existingCustom.groups
              : [{
                  name: isLocal ? 'local' : 'free',
                  env: isLocal ? null : `${id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_KEYS`,
                  allowedTiers: 'free',
                  ...(isLocal ? { keyless: true } : {})
                }]));
        const mergedHeaders = headers ? { ...(existingCustom.headers || {}), ...headers } : (existingCustom.headers || {});
        const rawModels = item.models !== undefined
          ? item.models
          : (item.catalog?.models !== undefined ? item.catalog.models : existingCustom.catalog?.models);
        const catalogModels = Array.isArray(rawModels)
          ? rawModels.map(model => {
              if (typeof model === 'string') return { id: model, tier: isLocal ? 'free' : 'unknown', classification: { source: 'tag', checkedAt: isLocal ? new Date().toISOString() : null, evidence: isLocal ? 'local self-hosted model' : 'custom config' }, enabled: true };
              if (!model || typeof model !== 'object' || !model.id) return null;
              const tier = ['free', 'paid'].includes(model.tier) ? model.tier : (isLocal ? 'free' : 'unknown');
              return {
                id: String(model.id),
                tier,
                classification: {
                  source: model.classification?.source || 'tag',
                  checkedAt: model.classification?.checkedAt || (isLocal ? new Date().toISOString() : null),
                  evidence: model.classification?.evidence || (isLocal ? 'local self-hosted model' : 'custom config')
                },
                context: model.context ?? null,
                capabilities: { ...(model.capabilities || {}) },
                limits: { ...(model.limits || {}) },
                price: model.price ?? null,
                enabled: model.enabled !== false
              };
            }).filter(Boolean)
          : [];
        store.state.customProviders[id] = {
          ...existingCustom,
          id,
          label: item.label !== undefined ? String(item.label) : (existingCustom.label || id),
          protocol,
          baseUrl,
          baseUrlEnv: null,
          timeoutMs: timeoutMs ?? existingCustom.timeoutMs ?? 60000,
          enabled: item.enabled !== undefined ? Boolean(item.enabled) : (existingCustom.enabled !== false),
          headers: mergedHeaders,
          groups,
          catalog: { models: catalogModels },
          custom: true,
          local: isLocal
        };
      } else {
        const override = { ...(store.state.overrides.providers[id] || {}) };
        if (item.label !== undefined) override.label = String(item.label);
        if (item.protocol !== undefined) override.protocol = protocol;
        if (item.baseUrl !== undefined) override.baseUrl = String(item.baseUrl);
        if (item.timeoutMs !== undefined) override.timeoutMs = timeoutMs;
        if (item.enabled !== undefined) override.enabled = Boolean(item.enabled);
        if (headers) override.headers = { ...(override.headers || {}), ...headers };
        store.state.overrides.providers[id] = override;
      }
    }
    await saveState(env, { immediate: true });
    const updated = getRuntimeConfig(env, store);
    return jsonResponse({
      ok: true,
      providers: updated.providers
        .filter(p => items.some(item => item && String(item.id) === p.id))
        .map(p => providerView(p, env, store, Date.now()))
    });
  }

  if (method === 'GET' && path === '/v1/admin/groups') {
    return jsonResponse({
      ok: true,
      groups: config.providers.flatMap(provider => provider.groups.map(group => {
        const runtime = getGroupRuntime(store, group, now);
        const remaining = groupQuotaRemaining(group, store, now);
        const { keys, headers, ...safe } = group;
        return {
          ...safe,
          provider: provider.id,
          providerLabel: provider.label,
          quotaUsed: runtime.used,
          quotaRemaining: remaining === Infinity ? null : remaining,
          resetAt: runtime.resetAt,
          lastError: runtime.lastError,
          keyCount: keys.length,
          availableKeys: availableKeys(group, store, now).length
        };
      }))
    });
  }

  if (method === 'PUT' && path === '/v1/admin/groups') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const providerId = String(body.provider || '').trim();
    let groupName = String(body.group || '').trim();
    if (!providerId && body.id && String(body.id).includes('/')) {
      const idx = String(body.id).indexOf('/');
      const pid = String(body.id).slice(0, idx);
      groupName = String(body.id).slice(idx + 1);
      body.provider = pid;
    }
    const pid = String(body.provider || providerId || '').trim();
    const provider = config.providerById.get(pid);
    const group = provider?.groups.find(g => g.name === groupName);
    if (!provider || !group) return errorResponse(404, 'Group not found', 'group_not_found');
    const id = `${provider.id}/${group.name}`;
    const override = { ...(store.state.overrides.groups[id] || {}) };
    if (body.env !== undefined) {
      const envName = String(body.env || '').trim();
      if (envName && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) return errorResponse(400, 'Invalid env var name', 'invalid_env');
      override.env = envName || null;
    }
    if (body.allowedTiers !== undefined) {
      if (!['free', 'paid', 'both'].includes(body.allowedTiers)) return errorResponse(400, 'allowedTiers must be free, paid or both', 'invalid_allowed_tiers');
      override.allowedTiers = body.allowedTiers;
    }
    for (const field of ['quotaLimit', 'rpmLimit', 'tpmLimit']) {
      if (body[field] === undefined) continue;
      if (body[field] === null || body[field] === '') override[field] = null;
      else {
        const num = Number(body[field]);
        if (!Number.isFinite(num) || num < 0) return errorResponse(400, `${field} must be a positive number or null`, 'invalid_limit');
        override[field] = num;
      }
    }
    store.state.overrides.groups[id] = override;
    await saveState(env, { immediate: true });
    const fresh = getRuntimeConfig(env, store);
    const fp = fresh.providerById.get(pid);
    const fg = fp?.groups.find(g => g.name === groupName);
    return jsonResponse({
      ok: true,
      group: { ...providerView(fp, env, store, Date.now()).groups.find(g => g.name === groupName), keys: undefined, env: fg?.env, allowedTiers: fg?.allowedTiers, quotaLimit: fg?.quotaLimit, rpmLimit: fg?.rpmLimit, tpmLimit: fg?.tpmLimit }
    });
  }

  if (method === 'GET' && path === '/v1/admin/keys') {
    return jsonResponse({
      ok: true,
      mode: isLocalMode(env) ? 'local' : 'cloudflare',
      groups: await keyGroupsView(env, store, config)
    });
  }

  if (method === 'PUT' && path === '/v1/admin/keys/meta') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const fp = String(body.fingerprint || '').trim();
    if (!/^kf_[0-9a-f]{24}$/.test(fp)) {
      return errorResponse(400, 'Invalid key fingerprint', 'invalid_fingerprint');
    }
    const label = String(body.label ?? '').trim().slice(0, 120);
    if (!store.state.keyMeta) store.state.keyMeta = {};
    const prev = store.state.keyMeta[fp] || {};
    store.state.keyMeta[fp] = { ...prev, label, updatedAt: new Date().toISOString() };
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, fingerprint: fp, meta: store.state.keyMeta[fp] });
  }

  if (method === 'POST' && path === '/v1/admin/keys/fetch-info') {
    const body = await readJson(request) || {};
    const filterProvider = body.provider ? String(body.provider).trim().toLowerCase() : null;
    const filterGroup = body.group ? String(body.group).trim() : null;
    const filterFp = body.fingerprint ? String(body.fingerprint).trim() : null;
    if (filterProvider && !config.providers.some(p => p.id.toLowerCase() === filterProvider)) {
      return errorResponse(400, `Unknown provider: ${filterProvider}`, 'invalid_provider');
    }
    if (!store.state.keyMeta) store.state.keyMeta = {};

    const results = [];
    for (const provider of config.providers) {
      if (filterProvider && provider.id.toLowerCase() !== filterProvider) continue;
      if (!filterProvider && !KEY_META_FETCH_PROVIDERS.has(provider.id.toLowerCase())) continue;
      for (const group of provider.groups) {
        if (filterGroup && group.name !== filterGroup) continue;
        for (const key of group.keys) {
          const fp = await keyFingerprint(key.secret);
          if (filterFp && fp !== filterFp) continue;
          let info;
          try {
            info = await fetchProviderKeyMetadata(provider.id, key.secret, fetch);
          } catch (err) {
            info = { ok: false, supported: KEY_META_FETCH_PROVIDERS.has(provider.id.toLowerCase()), error: err?.message || String(err), fetchedAt: new Date().toISOString() };
          }
          const prev = store.state.keyMeta[fp] || {};
          if (info.ok) {
            store.state.keyMeta[fp] = {
              ...prev,
              account: info.account ?? prev.account ?? null,
              email: info.email ?? prev.email ?? null,
              detail: info.detail ?? null,
              metaNote: info.metaNote ?? null,
              fetchedAt: info.fetchedAt
            };
          } else if (info.metaNote && !prev.email && !prev.account) {
            store.state.keyMeta[fp] = { ...prev, metaNote: info.metaNote, fetchedAt: info.fetchedAt };
          }
          results.push({
            provider: provider.id,
            group: group.name,
            fingerprint: fp,
            masked: keySummary(store.state, key).masked,
            ...info
          });
        }
      }
    }
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, results, groups: await keyGroupsView(env, store, config) });
  }

  if (method === 'PUT' && path === '/v1/admin/keys') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    let group = null;
    if (body.provider && body.group) {
      group = config.providerById.get(String(body.provider))?.groups.find(g => g.name === String(body.group));
    } else if (body.env) {
      for (const provider of config.providers) {
        group = provider.groups.find(g => g.env === String(body.env));
        if (group) break;
      }
    }
    if (!group) return errorResponse(404, 'Credential group not found', 'group_not_found');
    if (!group.env) return errorResponse(400, 'Keyless group has no env var to store keys', 'keyless_group');
    let keys = body.keys;
    if (keys === undefined) keys = body.keyList;
    if (keys === undefined) keys = '';
    try {
      const saved = await saveGroupKeys(env, store, { envName: group.env, keys });
      return jsonResponse({ ok: true, ...saved });
    } catch (err) {
      return errorResponse(400, err.message || 'Invalid keys', 'invalid_keys');
    }
  }

  if (method === 'PUT' && path === '/v1/admin/providers/env') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const pid = String(body.provider || body.id || '').trim();
    const envName = String(body.env || '').trim();
    const value = String(body.value ?? '').trim();
    const provider = config.providerById.get(pid);
    if (!provider) return errorResponse(404, `Provider not found: ${pid}`, 'provider_not_found');
    const declared = (provider.extraEnvs || []).find(e => e.env === envName);
    if (!declared) {
      return errorResponse(400, `Env var ${envName || '(empty)'} is not declared for provider ${pid}`, 'invalid_provider_env');
    }
    try {
      const saved = await saveEnvSecret(env, store, envName, value);
      const nextCfg = getRuntimeConfig(env, store);
      const updated = nextCfg.providerById.get(pid);
      return jsonResponse({ ok: true, ...saved, provider: providerView(updated, env, store, Date.now()) });
    } catch (err) {
      return errorResponse(400, err.message || 'Invalid value', 'invalid_value');
    }
  }

  if (method === 'DELETE' && segs[1] === 'v1' && segs[2] === 'admin' && segs[3] === 'keys' && segs.length === 7) {
    const provider = config.providerById.get(segs[4]);
    const group = provider?.groups.find(g => g.name === segs[5]);
    if (!group) return errorResponse(404, 'Credential group not found', 'group_not_found');
    if (!group.env) return errorResponse(400, 'Keyless group has no keys to delete', 'keyless_group');
    const targetFp = (url.searchParams.get('fingerprint') || '').trim();
    const rawIdx = segs[6];
    const parsedIdx = /^\d+$/.test(rawIdx) ? Number(rawIdx) : -1;
    const remaining = [];
    let removed = null;
    for (let i = 0; i < group.keys.length; i++) {
      const k = group.keys[i];
      const fp = await keyFingerprint(k.secret);
      const matches = targetFp ? fp === targetFp : i === parsedIdx;
      if (!removed && matches) {
        removed = { index: i, fingerprint: fp, masked: keySummary(store.state, k).masked };
        if (store.state.keyMeta?.[fp]) delete store.state.keyMeta[fp];
      } else {
        remaining.push(k.secret);
      }
    }
    if (!removed) return errorResponse(404, 'Key not found in credential group', 'key_not_found');
    const saved = await saveGroupKeys(env, store, { envName: group.env, keys: remaining });
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, removed, remainingCount: remaining.length, ...saved });
  }

  if (method === 'DELETE' && segs[1] === 'v1' && segs[2] === 'admin' && segs[3] === 'keys' && segs.length === 6) {
    const provider = config.providerById.get(segs[4]);
    const group = provider?.groups.find(g => g.name === segs[5]);
    if (!group) return errorResponse(404, 'Credential group not found', 'group_not_found');
    if (!group.env) return errorResponse(400, 'Keyless group has no env var to clear', 'keyless_group');
    const cleared = await clearGroupKeys(env, store, { envName: group.env });
    return jsonResponse({ ok: true, ...cleared });
  }

  if (method === 'GET' && path === '/v1/admin/catalog') {
    const tier = url.searchParams.get('tier');
    return jsonResponse({ ok: true, models: getCatalogView(env, store, { tier: tier === 'free' || tier === 'paid' ? tier : null }) });
  }

  if (method === 'PUT' && segs[1] === 'v1' && segs[2] === 'admin' && segs[3] === 'catalog' && segs.length >= 6) {
    const providerId = segs[4];
    const modelId = segs.slice(5).join('/');
    const provider = config.providerById.get(providerId);
    if (!provider) return errorResponse(404, 'Provider not found', 'provider_not_found');
    if (!provider.models.some(m => m.id === modelId)) return errorResponse(404, 'Model not found', 'model_not_found');
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const patch = {};
    if (body.tier !== undefined) {
      if (!['free', 'paid'].includes(body.tier)) return errorResponse(400, 'tier must be free or paid', 'invalid_tier');
      patch.tier = body.tier;
      patch.classification = { source: 'manual', checkedAt: new Date().toISOString(), evidence: 'manual override' };
    }
    if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
    if (body.context !== undefined) patch.context = body.context === null ? null : Number(body.context);
    if (body.capabilities && typeof body.capabilities === 'object') patch.capabilities = body.capabilities;
    if (body.price !== undefined) patch.price = body.price;
    mergeModelOverride(store, providerId, modelId, patch);
    await saveState(env, { immediate: true });
    const entry = getCatalogView(env, store).find(e => e.provider === providerId && e.id === modelId);
    return jsonResponse({ ok: true, model: entry });
  }

  if (method === 'POST' && path === '/v1/admin/discover') {
    const body = await readJson(request) || {};
    const targets = config.providers.filter(p => p.enabled && (!body.provider || p.id === String(body.provider)));
    const results = [];
    for (const provider of targets) results.push(await discoverProvider(provider, env, store));
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, results });
  }

  if (method === 'POST' && path === '/v1/admin/classify') {
    const body = await readJson(request) || {};
    const targets = config.providers.filter(p => p.enabled && (!body.provider || p.id === String(body.provider)));
    const results = [];
    for (const provider of targets) {
      const providerResults = await classifyProviderModels(provider, env, store, {
        force: Boolean(body.force),
        ttlMs: config.routing.probeTtlMs
      });
      results.push(...providerResults);
    }
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, results });
  }

  if (method === 'GET' && path === '/v1/admin/routing') {
    return jsonResponse({ ok: true, routing: routingView(config), providers: config.providers.map(p => p.id) });
  }

  if (method === 'PUT' && path === '/v1/admin/routing') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const override = { ...(store.state.overrides.routing || {}) };
    if (body.aliases !== undefined) {
      if (!body.aliases || typeof body.aliases !== 'object' || Array.isArray(body.aliases)) {
        return errorResponse(400, 'aliases must be an object', 'invalid_aliases');
      }
      const aliases = {};
      for (const [name, value] of Object.entries(body.aliases)) {
        const key = String(name).trim();
        if (!key) continue;
        if (value === null || value === undefined || value === '') continue;
        if (typeof value === 'string') aliases[key] = value;
        else if (value && typeof value === 'object' && (value.tier === 'free' || value.tier === 'paid' || typeof value.model === 'string')) {
          aliases[key] = {
            ...(typeof value.model === 'string' && value.model ? { model: value.model } : {}),
            ...(value.tier === 'free' || value.tier === 'paid' ? { tier: value.tier } : {})
          };
        } else {
          return errorResponse(400, `Invalid alias for ${key}`, 'invalid_alias');
        }
      }
      override.aliases = aliases;
    }
    if (body.providerOrder !== undefined) {
      if (!Array.isArray(body.providerOrder)) return errorResponse(400, 'providerOrder must be an array', 'invalid_provider_order');
      override.providerOrder = body.providerOrder.map(id => String(id).trim()).filter(Boolean);
    }
    if (body.enablePaid !== undefined) override.enablePaid = Boolean(body.enablePaid);
    if (body.autoFallback !== undefined) override.autoFallback = Boolean(body.autoFallback);
    if (body.qualifyModelIds !== undefined) override.qualifyModelIds = Boolean(body.qualifyModelIds);
    if (body.probeTtlMs !== undefined) {
      const num = Number(body.probeTtlMs);
      if (!Number.isFinite(num) || num < 1000) return errorResponse(400, 'probeTtlMs must be >= 1000', 'invalid_probe_ttl');
      override.probeTtlMs = num;
    }
    store.state.overrides.routing = override;
    if (body.paidToken !== undefined) {
      try {
        if (body.paidToken === null || body.paidToken === '') await clearEnvSecret(env, store, 'PAID_TOKEN');
        else await saveEnvSecret(env, store, 'PAID_TOKEN', String(body.paidToken));
      } catch (err) {
        return errorResponse(400, err.message || 'Invalid paidToken', 'invalid_paid_token');
      }
    }
    await saveState(env, { immediate: true });
    const fresh = getRuntimeConfig(env, store);
    return jsonResponse({ ok: true, routing: routingView(fresh) });
  }

  if (method === 'GET' && path === '/v1/admin/quota') {
    const groups = [];
    for (const provider of config.providers) {
      for (const group of provider.groups) {
        const runtime = getGroupRuntime(store, group, now);
        const remaining = groupQuotaRemaining(group, store, now);
        groups.push({
          provider: provider.id,
          providerLabel: provider.label,
          group: group.name,
          id: group.id,
          env: group.env,
          allowedTiers: group.allowedTiers,
          quotaLimit: group.quotaLimit,
          quotaUsed: runtime.used,
          quotaRemaining: remaining === Infinity ? null : remaining,
          resetAt: runtime.resetAt,
          rpmLimit: group.rpmLimit,
          tpmLimit: group.tpmLimit,
          rpm: runtime.rpm,
          tpm: runtime.tpm,
          lastError: runtime.lastError,
          keys: group.keys.map(key => keySummary(store.state, key))
        });
      }
    }
    const hiddenModels = getCatalogView(env, store)
      .filter(m => !m.visible)
      .map(m => ({ provider: m.provider, id: m.id, tier: m.tier, hiddenReason: m.hiddenReason }));
    return jsonResponse({ ok: true, groups, hiddenModels, updatedAt: store.state.updatedAt });
  }

  if (method === 'POST' && path === '/v1/admin/reset-state') {
    const changed = resetRuntimeState(store.state, {});
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, changed });
  }

  if (method === 'POST' && path === '/v1/admin/reset-overrides') {
    store.state.overrides = emptyState().overrides;
    store.state.catalog = {};
    store.state.customProviders = {};
    store.keyOverrides = {};
    await saveKeyOverrides(env);
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true });
  }

  if (method === 'GET' && path === '/v1/admin/settings') {
    return jsonResponse({
      ok: true,
      settings: {
        mode: isLocalMode(env) ? 'local' : 'cloudflare',
        version: VERSION,
        baseUrl: url.origin,
        tokenConfigured: Boolean(env.GATEWAY_TOKEN),
        probeTtlMs: config.routing.probeTtlMs,
        allowInsecureCustom: String(env.ALLOW_INSECURE_CUSTOM || '') === '1',
        allowedOrigins: String(env.ALLOWED_ORIGINS || ''),
        paidModelsConfigured: config.providers.some(p => p.models.some(m => m.tier === 'paid')),
        defaultWorkspaceId: sanitizeWorkspaceId(env.AGENT_DEFAULT_WORKSPACE_ID || env.DEFAULT_WORKSPACE_ID || 'default', 'default'),
        retentionDays: Math.max(1, Number(env.RETENTION_DAYS) || 30),
        agentMutations: String(env.AGENT_MUTATIONS || 'disabled')
      }
    });
  }

  if (method === 'POST' && path === '/v1/admin/retention/sweep') {
    const body = await readJson(request) || {};
    const sweep = await runRetentionSweep(env, {
      workspaceId: body.workspace_id || body.workspaceId || null,
      retentionDays: Number(body.retention_days ?? body.retentionDays ?? env.RETENTION_DAYS) || 30,
      artifactRetentionDays: Number(body.artifact_retention_days ?? body.artifactRetentionDays) || 7,
      maxArtifactsPerWorkspace: Number(body.max_artifacts_per_workspace ?? body.maxArtifactsPerWorkspace) || 500,
      vacuum: Boolean(body.vacuum)
    });
    return jsonResponse(sweep, sweep.ok ? 200 : 503);
  }

  if (method === 'GET' && path === '/v1/admin/artifacts') {
    const wsId = sanitizeWorkspaceId(url.searchParams.get('workspace_id') || env.AGENT_DEFAULT_WORKSPACE_ID || env.DEFAULT_WORKSPACE_ID || 'default', null);
    if (!wsId) return errorResponse(400, 'Invalid workspace_id', 'invalid_workspace_id');
    const includePinned = url.searchParams.get('include_pinned') !== '0';
    const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 200));
    const artifacts = await listArtifacts(env, wsId, { includePinned, limit });
    return jsonResponse({ ok: true, workspace_id: wsId, artifacts });
  }

  if (method === 'POST' && path === '/v1/admin/artifacts/prune') {
    const body = await readJson(request) || {};
    const pruned = await pruneArtifacts(env, {
      workspaceId: body.workspace_id || body.workspaceId || null,
      retentionDays: Number(body.retention_days ?? body.retentionDays) || 7,
      maxItemsPerWorkspace: Number(body.max_items_per_workspace ?? body.maxItemsPerWorkspace) || 500
    });
    return jsonResponse(pruned, pruned.ok ? 200 : 503);
  }

  if (method === 'GET' && path === '/v1/admin/egress') {
    return jsonResponse({ ok: true, ...buildEgressView(env, store) });
  }

  if (method === 'PUT' && path === '/v1/admin/egress') {
    const supported = isLocalMode(env) || typeof env?.__EGRESS_FETCH === 'function';
    if (!supported) {
      return errorResponse(
        400,
        'Custom outbound egress proxies are not supported on Cloudflare Workers. Use the self-hosted Node, Docker, or Termux runtime.',
        'egress_unsupported_on_workers'
      );
    }
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const prev = resolveEgressSettings(env, store);
    let nextProxyUrl = prev.proxyUrl;
    if (body.proxyUrl !== undefined && body.proxyUrl !== '__KEEP__') {
      const candidate = String(body.proxyUrl ?? '').trim();
      const parsed = parseProxyUrl(candidate);
      if (!parsed.ok) return errorResponse(400, parsed.error, parsed.code);
      nextProxyUrl = candidate;
    }
    const nextEnabled = body.enabled !== undefined ? Boolean(body.enabled) : prev.enabled;
    if (nextEnabled && !nextProxyUrl) {
      return errorResponse(400, 'Enter a valid proxy URL before enabling custom outbound egress', 'missing_proxy_url');
    }
    const nextBypassLocal = body.bypassLocal !== undefined ? Boolean(body.bypassLocal) : prev.bypassLocal;
    const nextProviders = body.providers !== undefined
      ? (Array.isArray(body.providers) ? body.providers : String(body.providers || '').split(','))
          .map(p => String(p || '').trim())
          .filter(Boolean)
      : prev.providers;
    store.state.overrides.egress = {
      enabled: nextEnabled,
      proxyUrl: nextProxyUrl,
      bypassLocal: nextBypassLocal,
      providers: [...new Set(nextProviders)]
    };
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, ...buildEgressView(env, store) });
  }

  if (method === 'POST' && path === '/v1/admin/egress/test') {
    if (typeof env?.__EGRESS_PROBE !== 'function') {
      return errorResponse(
        400,
        'Proxy connectivity testing is only available on the self-hosted Node, Docker, or Termux runtime.',
        'egress_unsupported_on_workers'
      );
    }
    const body = await readJson(request) || {};
    const prev = resolveEgressSettings(env, store);
    const candidate = (body.proxyUrl !== undefined && body.proxyUrl !== '' && body.proxyUrl !== '__KEEP__')
      ? String(body.proxyUrl).trim()
      : prev.proxyUrl;
    const parsed = parseProxyUrl(candidate);
    if (!parsed.ok || parsed.empty) {
      return errorResponse(400, parsed.error || 'Enter a proxy URL to test', parsed.code || 'missing_proxy_url');
    }
    const result = await env.__EGRESS_PROBE(candidate, { timeoutMs: Math.min(15_000, Math.max(1000, Number(body.timeoutMs) || 5000)) });
    return jsonResponse(result, result.ok ? 200 : 502);
  }

  // Web Search & Extraction configuration + live failover test
  if (method === 'GET' && path === '/v1/admin/search') {
    return jsonResponse({ ok: true, search: buildSearchConfigView(env, store) });
  }

  if (method === 'PUT' && path === '/v1/admin/search') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const prev = store.state.overrides.search || {};
    const next = { ...prev };
    const knownSearchIds = new Set(SEARCH_PROVIDER_REGISTRY.map(p => p.id));
    if (body.enabled !== undefined) next.enabled = Boolean(body.enabled);
    if (Array.isArray(body.priority)) {
      const cleaned = [...new Set(body.priority.map(s => String(s || '').trim().toLowerCase()).filter(Boolean))];
      const bad = cleaned.find(id => !knownSearchIds.has(id));
      if (bad) return errorResponse(400, `Unknown search provider: ${bad}`, 'invalid_search_provider');
      next.priority = cleaned;
    }
    if (Array.isArray(body.disabledProviders)) {
      const cleaned = [...new Set(body.disabledProviders.map(s => String(s || '').trim().toLowerCase()).filter(Boolean))];
      const bad = cleaned.find(id => !knownSearchIds.has(id));
      if (bad) return errorResponse(400, `Unknown search provider: ${bad}`, 'invalid_search_provider');
      next.disabledProviders = cleaned;
    }
    if (body.fetchExtractor !== undefined) {
      if (!['native', 'firecrawl', 'jina'].includes(body.fetchExtractor)) {
        return errorResponse(400, 'fetchExtractor must be native, firecrawl, or jina', 'invalid_extractor');
      }
      next.fetchExtractor = body.fetchExtractor;
    }
    if (body.searxngUrl !== undefined) {
      const u = String(body.searxngUrl || '').trim();
      if (u && !/^https?:\/\//i.test(u)) return errorResponse(400, 'searxngUrl must start with http:// or https://', 'invalid_url');
      if (u && !isLocalMode(env) && /^http:\/\//i.test(u)) return errorResponse(400, 'Cloud mode requires https:// for SearXNG', 'https_required');
      next.searxngUrl = u;
    }
    if (body.keys && typeof body.keys === 'object') {
      const nextKeys = { ...(prev.keys || {}) };
      for (const [pid, val] of Object.entries(body.keys)) {
        if (val === undefined || val === '__KEEP__') continue;
        const clean = String(val || '').trim();
        if (!clean) delete nextKeys[pid];
        else nextKeys[pid] = clean;
      }
      next.keys = nextKeys;
    }
    store.state.overrides.search = next;
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, search: buildSearchConfigView(env, store) });
  }

  if (method === 'POST' && path === '/v1/admin/search/test') {
    const body = await readJson(request) || {};
    const query = String(body.query || 'Sentient Inference').trim();
    const provider = body.provider ? String(body.provider).trim().toLowerCase() : null;
    if (provider && !SEARCH_PROVIDER_REGISTRY.some(p => p.id === provider)) {
      return errorResponse(400, `Unknown search provider: ${provider}`, 'invalid_search_provider');
    }
    const res = await runSearchWithFailover(query, {
      env,
      store,
      provider,
      maxResults: Math.min(10, Math.max(1, Number(body.maxResults) || 3)),
      fetchImpl: fetch
    });
    return jsonResponse(res, res.ok ? 200 : 502);
  }

  // Messenger / Social Channels configuration
  if (method === 'GET' && path === '/v1/admin/channels') {
    return jsonResponse({ ok: true, channels: buildChannelsView(env, store, url.origin) });
  }

  // Companion Persona / SOUL.md configuration
  if (method === 'GET' && path === '/v1/admin/persona') {
    return jsonResponse({ ok: true, persona: resolvePersonaConfig(store), templates: PERSONA_TEMPLATES, maxChars: PERSONA_MAX_CHARS });
  }

  if (method === 'PUT' && path === '/v1/admin/persona') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const prev = store.state.overrides.persona || {};
    const validIds = new Set(PERSONA_TEMPLATES.map(t => t.id));
    const next = { ...prev };
    if (body.enabled !== undefined) next.enabled = Boolean(body.enabled);
    if (body.templateId !== undefined) {
      const tid = String(body.templateId).trim();
      if (!validIds.has(tid)) return errorResponse(400, `Invalid persona templateId: ${tid}`, 'invalid_persona_template');
      next.templateId = tid;
    }
    if (body.name !== undefined) next.name = sanitizePersonaText(body.name, 60) || 'Sentient';
    if (body.customPrompt !== undefined) next.customPrompt = sanitizePersonaText(body.customPrompt, PERSONA_MAX_CHARS);
    if (body.applyToChannels !== undefined) next.applyToChannels = Boolean(body.applyToChannels);
    if (body.applyToAssistant !== undefined) next.applyToAssistant = Boolean(body.applyToAssistant);
    store.state.overrides.persona = next;
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, persona: resolvePersonaConfig(store), templates: PERSONA_TEMPLATES, maxChars: PERSONA_MAX_CHARS });
  }

  // Runtime Context (Date/Time/Language), Anti-Hallucination & Auto Free Web-Search Grounding
  if (method === 'GET' && path === '/v1/admin/context') {
    return jsonResponse({ ok: true, context: resolveContextConfig(store) });
  }

  // Persistent agent memories (workspace-scoped, secret-redacted)
  if (method === 'GET' && path === '/v1/admin/memories') {
    const ws = url.searchParams.get('workspace') || 'default';
    const q = (url.searchParams.get('q') || '').trim();
    const limit = Number(url.searchParams.get('limit')) || 50;
    const memories = q
      ? await searchMemories(env, store, ws, q, { limit })
      : await listMemories(env, store, ws, { limit });
    return jsonResponse({ ok: true, workspace: ws, count: memories.length, memories });
  }

  if (method === 'POST' && path === '/v1/admin/memories') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const ws = String(body.workspace || body.workspaceId || 'default');
    try {
      const saved = await saveMemory(env, store, ws, {
        text: body.text,
        tags: body.tags,
        source: 'admin'
      }, collectRuntimeSecrets(env, store));
      return jsonResponse({ ok: true, ...saved }, saved.deduplicated ? 200 : 201);
    } catch (err) {
      return errorResponse(400, err?.message || 'Failed to save memory', 'invalid_memory');
    }
  }

  const memDeleteMatch = /^\/v1\/admin\/memories\/([^/]+)$/.exec(path);
  if (method === 'DELETE' && memDeleteMatch) {
    const ws = url.searchParams.get('workspace') || 'default';
    const id = decodeURIComponent(memDeleteMatch[1]);
    const deleted = await deleteMemory(env, store, ws, id);
    if (!deleted) return errorResponse(404, `Memory not found: ${id}`, 'memory_not_found');
    return jsonResponse({ ok: true, deleted: true, id, workspace: ws });
  }

  // Agent harness limits inspection (cloud vs LOCAL_MODE=1)
  if (method === 'GET' && path === '/v1/admin/agent/limits') {
    return jsonResponse({ ok: true, limits: resolveAgentLimits(env, {}) });
  }

  // Cron / scheduled agent jobs
  if (method === 'GET' && path === '/v1/admin/cron') {
    const jobs = await listCronJobs(env, store);
    return jsonResponse({ ok: true, count: jobs.length, jobs });
  }

  if (method === 'POST' && path === '/v1/admin/cron') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    try {
      const job = await upsertCronJob(env, store, body, Date.now());
      return jsonResponse({ ok: true, job }, 201);
    } catch (err) {
      return errorResponse(400, err?.message || 'Invalid cron job', 'invalid_cron_job');
    }
  }

  const cronDeleteMatch = /^\/v1\/admin\/cron\/([^/]+)$/.exec(path);
  if (method === 'DELETE' && cronDeleteMatch) {
    const id = decodeURIComponent(cronDeleteMatch[1]);
    const deleted = await deleteCronJob(env, store, id);
    if (!deleted) return errorResponse(404, `Cron job not found: ${id}`, 'cron_not_found');
    return jsonResponse({ ok: true, deleted: true, id });
  }

  const cronRunMatch = /^\/v1\/admin\/cron\/([^/]+)\/run$/.exec(path);
  if (method === 'POST' && cronRunMatch) {
    const id = decodeURIComponent(cronRunMatch[1]);
    const res = await runCronJobById(env, store, id, {
      nowMs: Date.now(),
      runtimeSecrets: collectRuntimeSecrets(env, store),
      runner: async (job) => {
        const out = await runAgentRuntime({
          env,
          store,
          body: { model: job.model || 'auto', messages: [{ role: 'user', content: job.prompt }] },
          clientFormat: 'openai',
          fetchImpl: fetch,
          readOnly: job.readOnly !== false,
          workspaceId: job.workspaceId || 'default',
          isAdminCaller: false
        });
        if (!out.ok) return { ok: false, error: `HTTP ${out.status}` };
        const data = await out.json().catch(() => null);
        return { ok: true, summary: String(data?.choices?.[0]?.message?.content || '').slice(0, 600) };
      }
    });
    if (res.notFound) return errorResponse(404, res.error, 'cron_not_found');
    return jsonResponse(res, res.ok ? 200 : 502);
  }

  if (method === 'PUT' && path === '/v1/admin/context') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const prev = store.state.overrides.context || {};
    const next = { ...prev };
    for (const k of ['injectContextChat', 'injectContextChannels', 'injectContextAssistant', 'autoSearchChat', 'autoSearchAssistant', 'strictGrounding', 'structuredReply']) {
      if (body[k] !== undefined) next[k] = Boolean(body[k]);
    }
    if (body.defaultTimezone !== undefined) {
      const tz = String(body.defaultTimezone || '').trim() || 'UTC';
      if (!isValidTimezone(tz)) return errorResponse(400, `Invalid IANA timezone: ${tz}`, 'invalid_timezone');
      next.defaultTimezone = tz;
    }
    if (body.defaultLanguage !== undefined) {
      next.defaultLanguage = String(body.defaultLanguage || '').trim().slice(0, 24);
    }
    store.state.overrides.context = next;
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, context: resolveContextConfig(store) });
  }

  if (method === 'PUT' && path === '/v1/admin/channels') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || !body.id) {
      return errorResponse(400, 'Channel id is required', 'invalid_channel');
    }
    const id = String(body.id).trim().toLowerCase();
    if (!store.state.overrides.channels) store.state.overrides.channels = {};
    const prev = store.state.overrides.channels[id] || {};
    store.state.overrides.channels[id] = {
      ...prev,
      ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
      ...(body.defaultModel !== undefined ? { defaultModel: String(body.defaultModel || '').trim().slice(0, 120) } : {})
    };
    await saveState(env, { immediate: true });
    return jsonResponse({ ok: true, channels: buildChannelsView(env, store, url.origin) });
  }

  // Grounded Command Center Configuration Assistant (no secrets injected!)
  if (method === 'POST' && path === '/v1/admin/assistant') {
    const body = await readJson(request);
    if (!body || !Array.isArray(body.messages) || !body.messages.length) {
      return errorResponse(400, 'messages array is required', 'missing_messages');
    }
    const ov = overviewView(env, url, store);
    const searchView = buildSearchConfigView(env, store);
    const chView = buildChannelsView(env, store, url.origin);
    const sysPrompt = [
      'You are the Sentient Inference Command Center Assistant. Write clear, accurate, enterprise-grade technical documentation.',
      'STRICT ACCURACY RULES:',
      '- NEVER invent UI buttons, keyboard shortcuts (no Cmd+L), drag-and-drop weights, "Failover Mode" dropdowns, unimplemented tabs, or wrong HTTP methods (there is NO POST /v1/admin/search).',
      '- NEVER use emojis or unrequested Kubernetes/Helm boilerplate. Use standard ASCII hyphens (-).',
      '- NEVER ask for, print, or invent raw API keys or secrets. Include Authorization: Bearer <GATEWAY_TOKEN> on every /v1/admin/* curl example.',
      '- Keep answers direct and zero-fluff (OpenClaw/OpenCode agent style): lead with the answer, use crisp Markdown tables or short `### Source <domain>` sections for multi-source comparisons, numbered steps and copy-paste shell blocks for setup, and finish factual/multi-step replies with a compact `Summary:` (2-4 bullets) and a verified `Sources:` line when sources apply.',
      'EXACT UI TABS & REAL CONTROLS:',
      '1. Home: This ChatGPT-style assistant and quick-jump hub.',
      '2. Overview: Live provider, group, model, and key health metrics.',
      '3. Providers & Groups: LLM inference providers (51 seeded + Add Custom Endpoint) AND Local Models & Self-Hosted Runners (one-click presets for Ollama, LM Studio, llama.cpp, vLLM, LocalAI, Jan, KoboldCpp, SGLang, or HTTPS Tunnel GPU with auto-discovery).',
      '4. API Keys: All Configured Keys table, search bar, SHA-256 custom label/email tags, and Fetch Account Info (supported only on GitHub, OpenRouter, Hugging Face).',
      '5. Model Catalog: Search/filter models, Discover Models, Classify Untagged, manual free/paid override, enable toggle.',
      '6. Search & Channels: WEB SEARCH providers (Exa `EXA_API_KEY`, Firecrawl `FIRECRAWL_API_KEY`, Tavily `TAVILY_API_KEY`, Brave `BRAVE_API_KEY`, Serper `SERPER_API_KEY`, SearXNG `SEARXNG_URL`, Jina Reader `JINA_API_KEY`, DuckDuckGo keyless, Wikipedia keyless) with per-provider enable toggle, API key / URL input, web_fetch extractor selector (native/firecrawl/jina), and Test Failover button. Plus ALL 11 MESSENGER CHANNELS (including the Signal self-hosted note — Messenger Channels live ONLY here, never in Settings & Control) with webhook URL copy, env var status pills, and enable toggles.',
      '7. Routing Policy: Enable Paid Models, Auto-Fallback, PAID_TOKEN, comma-separated Provider Priority Order, Aliases JSON, Probe TTL.',
      '8. Quota & Health: Per-group RPM/TPM/cooldowns and Hidden Models list.',
      '9. Settings & Control: Live Routing toggles, Storage & Maintenance (Run Retention Sweep, Prune Artifacts, Reset Cooldowns, Factory Reset Overrides), Outbound Egress & Proxy Control (self-hosted Node/Docker/Termux only; Cloudflare Workers manages egress), Device Pairing (Ed25519 QR challenge + 1-tap Revoke), and Runtime Diagnostics.',
      'HARD PLATFORM RULES:',
      '- When explaining web search setup, ALWAYS name the exact env vars (`EXA_API_KEY`, `FIRECRAWL_API_KEY`, `TAVILY_API_KEY`, `BRAVE_API_KEY`, `SERPER_API_KEY`, `SEARXNG_URL`, `JINA_API_KEY`).',
      '- On Cloudflare Workers, SEARXNG_URL and custom provider base URLs require https:// (http:// only works locally or with ALLOW_INSECURE_CUSTOM=1).',
      '- Web search failover runs automatically in default priority order: exa -> firecrawl -> tavily -> brave -> serper -> searxng -> duckduckgo -> wikipedia (skipping disabled or unconfigured providers).',
      '- Signal requires a local signal-cli daemon (self-hosted Node/Docker only, not Cloudflare Workers). Custom HTTP/SOCKS5 proxies and local Cloudflare WARP (socks5://127.0.0.1:40000) are self-hosted only (not Cloudflare Workers).',
      '- Native channel webhook signatures verified per latest official docs: Slack v0:{timestamp}:{rawBody} HMAC-SHA256 + url_verification, Discord Ed25519 (DISCORD_PUBLIC_KEY, type 1 PING / type 4 reply), Twilio X-Twilio-Signature HMAC-SHA1 (TWILIO_AUTH_TOKEN, form-urlencoded TwiML XML or JSON bodySHA256), Teams Authorization: HMAC (TEAMS_SECURITY_TOKEN, Base64-decoded HMAC-SHA256, type:"message" reply), LINE x-line-signature Base64 HMAC-SHA256, WhatsApp X-Hub-Signature-256 + Graph API v27.0 (WHATSAPP_GRAPH_VERSION override), WeChat Work (WeCom) native GET echostr + POST XML AES-256-CBC (32-byte PKCS#7) + SHA-1 msg_signature, KakaoTalk ?token= URL secret or x-channel-secret custom header.',
      '- Automated IP rotation for quota evasion is NOT supported; use key stacking and multi-provider failover.',
      '- Unattended channels run read-only for safety.',
      `LIVE GATEWAY STATE: mode=${ov.mode}, version=${ov.version}, baseUrl=${ov.baseUrl}, providers=${ov.providers.enabled}/${ov.providers.total}, visibleModels=${ov.models.visible} (${ov.models.visibleFree} free, ${ov.models.visiblePaid} paid), activeKeys=${ov.keyStates.active}/${ov.keyStates.total}, paidEnabled=${ov.routing.enablePaid}, autoFallback=${ov.routing.autoFallback}.`,
      `WEB SEARCH STATUS: ${searchView.providers.map(p => `${p.id}(${p.enabled ? 'on' : 'off'},${p.configured ? 'ready' : 'needs ' + (p.keyEnv || 'none')})`).join(', ')}; extractor=${searchView.fetchExtractor}.`,
      `CHANNEL STATUS: ${chView.map(c => {
        if (!c.supportedOnWorkers) return `${c.id}(self-hosted only; requires local signal-cli bridged to /v1/channels/webhook)`;
        const envs = [c.secretEnv, c.tokenEnv, ...(c.extraEnv || [])].filter(Boolean).join(', ');
        return `${c.id}(${c.ready ? 'ready' : 'not configured'}, path=${c.webhookPath}, envs=[${envs}])`;
      }).join('; ')}.`,
      `REAL ENDPOINTS: POST /v1/chat/completions, POST /v1/completions, POST /v1/responses (supports previous_response_id), POST /v1/embeddings, POST /v1/messages, POST /v1/messages/count_tokens, GET /v1/models, GET /v1beta/models, POST /v1beta/models/{model}:generateContent, POST /v1beta/models/{model}:streamGenerateContent?alt=sse, POST /v1beta/models/{model}:countTokens, GET /api/version, GET /api/tags, POST /api/chat, POST /api/generate, POST /v1/agent, POST /v1/agent/approve, GET /v1/agent/runs/{id}/events (SSE Last-Event-ID), POST /v1/agent/runs/{id}/cancel, POST /v1/devices/pair/init, POST /v1/devices/pair/claim, POST /v1/devices/{id}/revoke, GET /v1/channels/whatsapp, GET /v1/channels/wechat, POST /v1/channels/{channel}, GET/PUT /v1/admin/providers, DELETE /v1/admin/providers/{id}, GET /v1/admin/local-models, POST /v1/admin/local-models/discover, GET/PUT /v1/admin/search, POST /v1/admin/search/test (body: {"query":"...","provider":"exa","maxResults":3}), GET/PUT /v1/admin/channels, GET/PUT /v1/admin/egress, POST /v1/admin/retention/sweep.`
    ].join('\n');
    const cleanMsgs = body.messages
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-16)
      .map(m => ({ role: m.role, content: m.content.slice(0, 6000) }));
    const requestedModel = String(body.model || 'auto').trim() || 'auto';
    const maxTokens = Math.min(4096, Math.max(256, Number(body.max_tokens) || 2048));
    const activePersona = resolvePersonaConfig(store);
    const ctxCfg = resolveContextConfig(store);
    const lastUserMsg = [...cleanMsgs].reverse().find(m => m.role === 'user')?.content || '';
    let searchBlock = '';
    if (ctxCfg.autoSearchAssistant && shouldAutoSearch(lastUserMsg)) {
      const sRes = await runSearchWithFailover(lastUserMsg, { env, store, maxResults: 4, fetchImpl: fetch }).catch(() => null);
      if (sRes?.ok) searchBlock = formatSearchResultsUntrusted(sRes);
    }
    const sysSections = [sysPrompt];
    if (ctxCfg.injectContextAssistant || searchBlock) {
      sysSections.push(buildRuntimeContextBlock({ cfg: ctxCfg, request, now: Date.now(), searchBlock }));
    }
    if (activePersona.enabled && activePersona.applyToAssistant && activePersona.effectivePrompt) {
      sysSections.push(`COMPANION PERSONA (${activePersona.name}) — apply this voice and style while keeping all technical facts strictly grounded:\n${activePersona.effectivePrompt}`);
    }
    const assistantMessages = [{ role: 'system', content: sysSections.join('\n\n') }, ...cleanMsgs];
    const callRoute = (model) => routeChat({
      env,
      store,
      body: { model, messages: assistantMessages, max_tokens: maxTokens, temperature: 0.2 },
      clientFormat: 'openai',
      presentedToken: extractBearerToken(request),
      fetchImpl: fetch,
      now: Date.now()
    });

    const isGoodReply = (json) => {
      const choice = json?.choices?.[0];
      const text = String(choice?.message?.content || '').trim();
      return Boolean(text) && choice?.finish_reason !== 'length';
    };

    const { entries } = buildCatalogEntries(env, store, { now: Date.now() });
    const fastFreeCandidates = entries.filter(e =>
      e.visible &&
      e.tier === 'free' &&
      !/embed|tts|whisper|guard|moderation|audio|image|flux|sdxl|transcribe|rerank|vision|nemotron|r1|thinking|reasoning|gpt-oss|allam-2-7b|openrouter\/free|kilo-auto\/free/i.test(e.model.id)
    );
    // Prefer fast reliable non-reasoning chat models with active keys first.
    const preferredOrder = ['groq', 'gemini', 'mistral', 'cohere', 'openrouter'];
    fastFreeCandidates.sort((a, b) => {
      const ak = a.groups.reduce((sum, g) => sum + (g.availableKeys || 0), 0) > 0 ? 0 : 1;
      const bk = b.groups.reduce((sum, g) => sum + (g.availableKeys || 0), 0) > 0 ? 0 : 1;
      if (ak !== bk) return ak - bk;
      const ai = preferredOrder.indexOf(a.providerId.toLowerCase());
      const bi = preferredOrder.indexOf(b.providerId.toLowerCase());
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });

    if (requestedModel !== 'auto') {
      return callRoute(requestedModel);
    }

    const tryList = [
      ...fastFreeCandidates.slice(0, 3).map(e => `${e.providerId}/${e.model.id}`),
      'auto'
    ];
    let nonEmptyFallback = null;
    let emptyFallback = null;
    for (const candidateModel of tryList) {
      const res = await callRoute(candidateModel);
      if (!res.ok) continue;
      const json = await res.clone().json().catch(() => null);
      if (isGoodReply(json)) return res;
      if (String(json?.choices?.[0]?.message?.content || '').trim()) {
        if (!nonEmptyFallback) nonEmptyFallback = res;
      } else if (!emptyFallback) {
        emptyFallback = res;
      }
    }
    return nonEmptyFallback || emptyFallback || callRoute('auto');
  }

  return errorResponse(404, 'Unknown admin endpoint', 'not_found');
}

async function handleRequest(request, env, url, path, method) {
  if (path === '/' && method === 'GET') {
    if (wantsHtml(request)) return htmlResponse(request, env);
    return jsonResponse(publicHealth(env));
  }

  // ---- Skills registry ----
  if (path.startsWith('/v1/skills') && !isAdminAuthorized(request, env)) return unauthorized();
  if (method === 'GET' && path === '/v1/skills') {
    return jsonResponse({ ok: true, skills: listSkills() });
  }
  if (method === 'POST' && path === '/v1/skills') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    try {
      const saved = await saveSkill(env, body);
      return jsonResponse({ ok: true, skill: saved }, 201);
    } catch (err) {
      return errorResponse(400, err.message || 'Invalid skill', 'invalid_skill');
    }
  }
  if (method === 'GET' && path.startsWith('/v1/skills/') && path.split('/').length === 4) {
    const id = path.split('/')[3];
    const skill = getSkill(id);
    if (!skill) return errorResponse(404, 'Skill not found', 'skill_not_found');
    return jsonResponse({ ok: true, skill });
  }
  if (method === 'DELETE' && path.startsWith('/v1/skills/') && path.split('/').length === 4) {
    const id = path.split('/')[3];
    const deleted = await deleteSkill(env, id);
    if (!deleted) return errorResponse(404, 'Skill not found', 'skill_not_found');
    return jsonResponse({ ok: true });
  }
  if (method === 'POST' && path.startsWith('/v1/skills/') && path.endsWith('/toggle')) {
    const id = path.split('/')[3];
    const body = await readJson(request) || {};
    const toggled = await toggleSkill(env, id, Boolean(body.enabled));
    if (!toggled) return errorResponse(404, 'Skill not found', 'skill_not_found');
    return jsonResponse({ ok: true, skill: toggled });
  }
  if (method === 'POST' && path.startsWith('/v1/skills/') && path.endsWith('/rollback')) {
    const id = path.split('/')[3];
    const body = await readJson(request) || {};
    try {
      const rolled = await rollbackSkillVersion(env, id, body.version || null);
      return jsonResponse({ ok: true, skill: rolled });
    } catch (err) {
      return errorResponse(400, err.message || 'Rollback failed', 'rollback_failed');
    }
  }
  if (method === 'POST' && path === '/v1/skills/import') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    try {
      const imported = await importSkillsBundle(env, body);
      return jsonResponse({ ok: true, imported }, 201);
    } catch (err) {
      return errorResponse(400, err.message || 'Import failed', 'import_failed');
    }
  }

  // ---- Remote MCP registry ----
  if (method === 'GET' && path === '/v1/admin/mcps') {
    return jsonResponse({ ok: true, mcps: listRemoteMcps() });
  }
  if (method === 'POST' && path === '/v1/admin/mcps') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    try {
      const saved = await saveRemoteMcp(env, body);
      return jsonResponse({ ok: true, mcp: saved }, 201);
    } catch (err) {
      return errorResponse(400, err.message || 'Invalid MCP', 'invalid_mcp');
    }
  }
  if (method === 'GET' && path.startsWith('/v1/admin/mcps/') && path.split('/').length === 5) {
    const id = path.split('/')[4];
    const all = listRemoteMcps();
    const mcp = all.find(m => m.id === id);
    if (!mcp) return errorResponse(404, 'MCP not found', 'mcp_not_found');
    return jsonResponse({ ok: true, mcp });
  }
  if (method === 'DELETE' && path.startsWith('/v1/admin/mcps/') && path.split('/').length === 5) {
    const id = path.split('/')[4];
    const deleted = await deleteRemoteMcp(env, id);
    if (!deleted) return errorResponse(404, 'MCP not found', 'mcp_not_found');
    return jsonResponse({ ok: true });
  }
  if (method === 'POST' && path.startsWith('/v1/admin/mcps/') && path.endsWith('/inspect')) {
    const id = path.split('/')[4];
    try {
      const inspected = await inspectRemoteMcpCapabilities(env, id);
      return jsonResponse({ ok: true, mcp: inspected });
    } catch (err) {
      return errorResponse(400, err.message || 'Inspect failed', 'inspect_failed');
    }
  }
  if (method === 'POST' && path.startsWith('/v1/admin/mcps/') && path.endsWith('/toggle')) {
    const id = path.split('/')[4];
    const body = await readJson(request) || {};
    const toggled = await toggleRemoteMcp(env, id, Boolean(body.enabled));
    if (!toggled) return errorResponse(404, 'MCP not found', 'mcp_not_found');
    return jsonResponse({ ok: true, mcp: toggled });
  }
  if (method === 'POST' && path.startsWith('/v1/admin/mcps/') && path.endsWith('/refresh')) {
    const id = path.split('/')[4];
    try {
      const refreshed = await refreshMcpOAuthToken(env, id);
      return jsonResponse({ ok: true, mcp: refreshed });
    } catch (err) {
      return errorResponse(400, err.message || 'Refresh failed', 'refresh_failed');
    }
  }

  if (path === '/app' && method === 'GET') return htmlResponse(request, env);
  if (path === '/manifest.webmanifest' && method === 'GET') {
    return new Response(JSON.stringify({
      name: 'Sentient Command Center',
      short_name: 'Sentient',
      description: 'Edge-native multi-provider AI inference gateway & control hub.',
      start_url: '/app',
      scope: '/',
      display: 'standalone',
      orientation: 'any',
      background_color: '#050811',
      theme_color: '#070b16',
      categories: ['developer', 'productivity', 'utilities']
    }, null, 2), {
      status: 200,
      headers: baseHeaders({ 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' })
    });
  }
  if (path === '/openapi.json' && method === 'GET') return jsonResponse(OPENAPI_SPEC);
  if (path === '/health' && method === 'GET') return jsonResponse(publicHealth(env));
  if (path === '/api/version' && method === 'GET') return jsonResponse({ version: '0.5.7' });

  if (path === '/auth/token' && method === 'POST') {
    const body = await readJson(request) || {};
    if (!env.GATEWAY_TOKEN || !constantTimeEqual(String(body.token || ''), env.GATEWAY_TOKEN)) {
      return unauthorized();
    }
    return jsonResponse({ ok: true, token_type: 'bearer', role: 'admin' });
  }
  if (path === '/auth/logout' && method === 'POST') return jsonResponse({ ok: true });

  const store = await getStore(env);

  if (path === '/auth/me' && method === 'GET') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
    if (!auth.authorized) return auth.response;
    return jsonResponse({
      ok: true,
      mode: isLocalMode(env) ? 'local' : 'cloudflare',
      role: auth.source === 'master' ? 'admin' : auth.role,
      rbac_role: auth.role,
      workspace_id: auth.workspaceId,
      device_id: auth.deviceId || null,
      allowed_groups: auth.allowedGroups || null,
      source: auth.source
    });
  }

  // Public single-use pairing claim (verified by challenge code hash + optional Ed25519 signature)
  if (method === 'POST' && path === '/v1/devices/pair/claim') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const result = await claimDevicePairing({ env, body, nowMs: Date.now() });
    if (!result.ok) {
      return errorResponse(result.status || 400, result.error?.message || result.error || 'Pairing claim failed', result.code || 'pairing_claim_failed');
    }
    return jsonResponse(result, result.status || 201);
  }

  // Device pairing initiation, listing & 1-tap revocation (admin/owner)
  if (method === 'POST' && path === '/v1/devices/pair/init') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'admin' });
    if (!auth.authorized) return auth.response;
    const body = await readJson(request) || {};
    const result = await initDevicePairing({ env, body, actor: auth, nowMs: Date.now() });
    if (!result.ok) {
      return errorResponse(result.status || 400, result.error?.message || result.error || 'Pairing init failed', result.code || 'pairing_init_failed');
    }
    return jsonResponse({ ok: true, ...result.challenge }, result.status || 201);
  }

  if (method === 'GET' && path === '/v1/devices') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'admin' });
    if (!auth.authorized) return auth.response;
    const qWs = url.searchParams.get('workspace_id');
    if (qWs && auth.source === 'device' && qWs !== auth.workspaceId) {
      return forbidden('Device token cannot list another workspace', 'workspace_forbidden');
    }
    const wsId = sanitizeWorkspaceId(qWs || auth.workspaceId || 'default', null);
    if (!wsId) return errorResponse(400, 'Invalid workspace_id', 'invalid_workspace_id');
    const includeRevoked = url.searchParams.get('include_revoked') === '1';
    const devices = await listDevicesForWorkspace({ env, workspaceId: wsId, includeRevoked });
    return jsonResponse({ ok: true, workspace_id: wsId, devices });
  }

  if (method === 'POST' && path.startsWith('/v1/devices/') && path.endsWith('/revoke') && path.split('/').length === 5) {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'admin' });
    if (!auth.authorized) return auth.response;
    let deviceId;
    try { deviceId = decodeURIComponent(path.split('/')[3]); } catch { return errorResponse(400, 'Invalid device id', 'invalid_device_id'); }
    const body = await readJson(request) || {};
    const requestedWs = body.workspace_id || body.workspaceId || url.searchParams.get('workspace_id') || auth.workspaceId;
    if (auth.source === 'device' && requestedWs !== auth.workspaceId) {
      return forbidden('Device token cannot revoke devices in another workspace', 'workspace_forbidden');
    }
    const rev = await revokeDeviceAndTokens({ env, workspaceId: requestedWs, deviceId, nowMs: Date.now() });
    if (!rev.ok) {
      return errorResponse(rev.status || 400, rev.error?.message || rev.error || 'Revoke failed', rev.code || 'revoke_failed');
    }
    return jsonResponse(rev);
  }

  // Workspaces (isolation metadata)
  if (method === 'GET' && path === '/v1/workspaces') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
    if (!auth.authorized) return auth.response;
    if (auth.source === 'device') {
      const all = await listWorkspaces(env, { limit: 200 });
      const own = all.filter(w => w.id === auth.workspaceId);
      return jsonResponse({ ok: true, workspaces: own });
    }
    const workspaces = await listWorkspaces(env, { limit: 200 });
    return jsonResponse({ ok: true, workspaces });
  }

  if (method === 'POST' && path === '/v1/workspaces') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'admin' });
    if (!auth.authorized) return auth.response;
    const body = await readJson(request) || {};
    const wsId = sanitizeWorkspaceId(body.id, null);
    if (!wsId || !body.name) return errorResponse(400, 'Valid id and name are required', 'invalid_workspace');
    const created = await createWorkspace(env, {
      id: wsId,
      name: String(body.name).slice(0, 120),
      ownerUserId: String(body.owner_user_id || auth.userId || 'owner'),
      defaultStackId: body.default_stack_id || null,
      retentionDays: body.retention_days ?? 30
    });
    if (!created.ok) return errorResponse(created.status || 503, created.error?.message || 'Workspace creation failed', created.code || 'workspace_create_failed');
    return jsonResponse(created, 201);
  }

  if (path === '/v1/admin' || path.startsWith('/v1/admin/')) {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'admin' });
    if (!auth.authorized) return auth.response;
    return handleAdmin(request, env, store, url, path, method);
  }

  if (path === '/v1/status' && method === 'GET') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
    if (!auth.authorized) return auth.response;
    return jsonResponse(statusView(env, store));
  }

  if (path === '/v1/persona' && method === 'GET') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
    if (!auth.authorized) return auth.response;
    return jsonResponse({ ok: true, persona: resolvePersonaConfig(store), templates: PERSONA_TEMPLATES });
  }

  if (path.startsWith('/v1/models') && method === 'GET') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
    if (!auth.authorized) return auth.response;
    if (path === '/v1/models') {
      const tier = url.searchParams.get('tier');
      if (tier && tier !== 'free' && tier !== 'paid') return errorResponse(400, 'tier must be free or paid', 'invalid_tier');
      const fmt = (url.searchParams.get('format') || '').toLowerCase();
      const qualify = fmt === 'qualified' ? true : (fmt === 'bare' ? false : null);
      return jsonResponse(listVisibleModels(env, store, { tier: tier || null, qualify }));
    }
    let modelId;
    try { modelId = decodeURIComponent(path.slice('/v1/models/'.length)); } catch { return errorResponse(400, 'Invalid model id', 'invalid_model_id'); }
    if (modelId === 'auto' || modelId === 'free' || modelId === 'paid') {
      const visibleList = listVisibleModels(env, store, { tier: modelId === 'auto' ? null : modelId }).data;
      if (!visibleList.length) return errorResponse(503, `No servable models available for ${modelId}`, 'model_unavailable');
      const autoEntry = visibleList.find(m => m.id === 'auto');
      if (modelId === 'auto' && autoEntry) return jsonResponse(autoEntry);
      return jsonResponse({
        id: modelId,
        object: 'model',
        created: 0,
        owned_by: 'sentient-gateway',
        tier: modelId,
        context_length: visibleList.reduce((mx, m) => Math.max(mx, Number(m.context_length || 0)), 0) || 128000,
        max_output_tokens: 8192
      });
    }
    const { entries } = buildCatalogEntries(env, store);
    const matches = entries.filter(e => e.model.id === modelId || `${e.providerId}/${e.model.id}` === modelId);
    if (!matches.length) return errorResponse(404, `Model not found: ${modelId}`, 'model_not_found');
    const visible = matches.filter(e => e.visible);
    if (!visible.length) {
      return errorResponse(503, `Model ${modelId} is not currently servable`, 'model_unavailable', {
        reasons: matches.map(e => `${e.providerId}: ${e.hiddenReason}`)
      });
    }
    const winner = visible.find(e => e.tier === 'free') || visible[0];
    return jsonResponse({
      id: winner.model.id,
      object: 'model',
      created: 0,
      owned_by: winner.providerId,
      tier: winner.tier,
      context_length: winner.model.context || undefined,
      capabilities: winner.model.capabilities || {},
      classification: winner.model.classification,
      providers: matches.filter(e => e.visible).map(e => ({ provider: e.providerId, id: e.model.id, tier: e.tier }))
    });
  }

  if (method === 'POST' && (path === '/v1/chat/completions' || path === '/v1/messages')) {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
    if (!auth.authorized) return auth.response;
    const paidHeader = (request.headers.get('x-paid-token') || '').trim();
    const presentedToken = paidHeader || extractBearerToken(request);
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');

    const toolNames = Array.isArray(body.tools)
      ? body.tools.map(tool => tool?.function?.name || tool?.name).filter(Boolean)
      : [];
    const wantsAgent = path === '/v1/agent' || body.agent === true || toolNames.some(name => AGENT_TOOL_NAMES.has(name));

    if (path === '/v1/messages') {
      const canonical = anthropicToOpenAIRequest(body);
      if (body.tier !== undefined) canonical.tier = body.tier;
      if (wantsAgent) {
        const result = await runAgentLoop({ env, store, body: canonical, clientFormat: 'anthropic', fetchImpl: fetch, now: Date.now() });
        if (body.stream && result.ok) return agentSse(result.data, 'anthropic');
        return result;
      }
      return routeChat({ env, store, body: canonical, clientFormat: 'anthropic', presentedToken, allowedGroups: auth.allowedGroups });
    }

    if (wantsAgent) {
      const result = await runAgentLoop({ env, store, body, clientFormat: 'openai', fetchImpl: fetch, now: Date.now() });
      if (body.stream && result.ok) return agentSse(result.data, 'openai');
      return result;
    }
    let chatBody = body;
    let groundedSource = '';
    const hasCallerTools = Array.isArray(body.tools) && body.tools.length > 0;
    const ctxCfg = resolveContextConfig(store);
    if (!hasCallerTools && (ctxCfg.injectContextChat || ctxCfg.autoSearchChat) && Array.isArray(body.messages)) {
      let searchBlock = '';
      if (ctxCfg.autoSearchChat) {
        const lastUser = [...body.messages].reverse().find(m => m?.role === 'user' && typeof m?.content === 'string')?.content || '';
        if (shouldAutoSearch(lastUser)) {
          const sRes = await runSearchWithFailover(lastUser, { env, store, maxResults: 4, fetchImpl: fetch }).catch(() => null);
          if (sRes?.ok) {
            searchBlock = formatSearchResultsUntrusted(sRes);
            groundedSource = sRes.source || 'search';
          }
        }
      }
      if (ctxCfg.injectContextChat || searchBlock) {
        const block = buildRuntimeContextBlock({ cfg: ctxCfg, request, now: Date.now(), searchBlock });
        chatBody = { ...body, messages: [{ role: 'system', content: block }, ...body.messages] };
      }
    }
    const chatRes = await routeChat({ env, store, body: chatBody, clientFormat: 'openai', presentedToken, allowedGroups: auth.allowedGroups });
    if (groundedSource) return applyHeaders(chatRes, { 'X-Sentient-Grounded': groundedSource });
    return chatRes;
  }

  // Anthropic Token Count API (Claude Code / Anthropic SDKs)
  if (method === 'POST' && path === '/v1/messages/count_tokens') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
    if (!auth.authorized) return auth.response;
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    return jsonResponse({ input_tokens: compatEstimatePayloadTokens(body) });
  }

  // OpenAI Responses API (Codex CLI / OpenAI Agents SDK / modern SDKs)
  // Supports stateful previous_response_id when KV/memoryKv is available.
  if (method === 'POST' && path === '/v1/responses') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
    if (!auth.authorized) return auth.response;
    const paidHeader = (request.headers.get('x-paid-token') || '').trim();
    const presentedToken = paidHeader || extractBearerToken(request);
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const oaiBody = compatResponsesToOpenAIRequest(body);
    const respKv = env?.GATEWAY_KV || store?.memoryKv || null;
    if (body.previous_response_id && respKv?.get) {
      try {
        const priorRaw = await respKv.get(`compat:resp:${String(body.previous_response_id).slice(0, 80)}`);
        if (priorRaw) {
          const prior = JSON.parse(priorRaw);
          if (Array.isArray(prior?.messages) && prior.messages.length) {
            oaiBody.messages = [...prior.messages, ...oaiBody.messages].slice(-30);
          }
        }
      } catch {}
    }
    const res = await routeChat({ env, store, body: oaiBody, clientFormat: 'openai', presentedToken, allowedGroups: auth.allowedGroups });
    if (!res.ok) return res;
    if (oaiBody.stream) return compatOpenAIStreamToResponsesStream(res, oaiBody.model);
    const json = await res.json().catch(() => ({}));
    const outPayload = compatOpenAIToResponsesJson(json, oaiBody.model);
    if (respKv?.put && outPayload?.id) {
      const assistantText = json?.choices?.[0]?.message?.content;
      const savedMsgs = [
        ...(Array.isArray(oaiBody.messages) ? oaiBody.messages : []),
        ...(typeof assistantText === 'string' ? [{ role: 'assistant', content: assistantText }] : [])
      ].slice(-30);
      try {
        const serialized = JSON.stringify({ model: oaiBody.model, messages: savedMsgs });
        if (serialized.length <= 65536) {
          await respKv.put(`compat:resp:${outPayload.id}`, serialized, { expirationTtl: 86400 });
        }
      } catch {}
    }
    const respHeaders = new Headers();
    for (const h of ['x-sentient-provider', 'x-sentient-model', 'x-sentient-tier', 'x-sentient-swapped-from']) {
      const v = res.headers.get(h);
      if (v) respHeaders.set(h, v);
    }
    return jsonResponse(outPayload, 200, Object.fromEntries(respHeaders.entries()));
  }

  // OpenAI-compatible Embeddings proxy (/v1/embeddings)
  // Forwards to an explicit provider/model or the first configured embeddings-capable provider.
  if (method === 'POST' && path === '/v1/embeddings') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
    if (!auth.authorized) return auth.response;
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || body.input === undefined) {
      return errorResponse(400, 'Body must include "input" string or array', 'bad_request');
    }
    const config = getRuntimeConfig(env, store);
    const rawModel = String(body.model || '').trim();
    let explicitProv = null;
    let modelName = rawModel;
    if (rawModel.includes('/')) {
      const idx = rawModel.indexOf('/');
      const prefix = rawModel.slice(0, idx);
      if (config.providers.some(p => p.id === prefix)) {
        explicitProv = prefix;
        modelName = rawModel.slice(idx + 1);
      }
    }
    const EMBED_DEFAULTS = [
      { id: 'cloudflare', model: '@cf/baai/bge-base-en-v1.5' },
      { id: 'openrouter', model: 'openai/text-embedding-3-small' },
      { id: 'nvidia', model: 'nvidia/nv-embedqa-e5-v5' },
      { id: 'mistral', model: 'mistral-embed' },
      { id: 'together', model: 'BAAI/bge-base-en-v1.5' },
      { id: 'siliconflow', model: 'BAAI/bge-m3' },
      { id: 'huggingface', model: 'sentence-transformers/all-MiniLM-L6-v2' }
    ];
    const candidates = explicitProv
      ? [{ id: explicitProv, model: modelName }]
      : EMBED_DEFAULTS.map(d => ({ id: d.id, model: rawModel && rawModel !== 'auto' ? rawModel : d.model }));
    for (const cand of candidates) {
      const prov = config.providers.find(p => p.id === cand.id && p.enabled !== false && (!p.missingConfig || p.missingConfig.length === 0));
      if (!prov || prov.protocol !== 'openai') continue;
      const grp = prov.groups.find(g => g.keys && g.keys.length > 0 && (!auth.allowedGroups || auth.allowedGroups.includes(g.name)));
      if (!grp && !prov.keyless) continue;
      const key = grp?.keys?.[0]?.secret || null;
      const base = String(prov.baseUrl || '').replace(/\/+$/, '');
      if (!base) continue;
      const upRes = await fetch(`${base}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(key ? { Authorization: `Bearer ${key}` } : {}),
          ...(prov.headers || {})
        },
        body: JSON.stringify({
          model: cand.model,
          input: body.input,
          ...(body.encoding_format ? { encoding_format: body.encoding_format } : {}),
          ...(body.dimensions ? { dimensions: body.dimensions } : {})
        })
      }).catch(() => null);
      if (upRes && upRes.ok) {
        const j = await upRes.json().catch(() => null);
        if (j) return jsonResponse(j, 200, { 'x-sentient-provider': prov.id, 'x-sentient-model': cand.model });
      }
      if (explicitProv && upRes) {
        return new Response(upRes.body, { status: upRes.status, headers: { 'Content-Type': upRes.headers.get('content-type') || 'application/json' } });
      }
    }
    return errorResponse(501, 'No configured embeddings-capable provider succeeded. Configure CLOUDFLARE_ACCOUNT_ID+CLOUDFLARE_KEYS, OPENROUTER_KEYS, MISTRAL_KEYS, NVIDIA_KEYS, TOGETHER_KEYS, SILICONFLOW_KEYS, or HUGGINGFACE_KEYS.', 'embeddings_unavailable');
  }

  // OpenAI Legacy Text Completions (Continue / Tabby / IDE autocomplete clients)
  if (method === 'POST' && path === '/v1/completions') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
    if (!auth.authorized) return auth.response;
    const paidHeader = (request.headers.get('x-paid-token') || '').trim();
    const presentedToken = paidHeader || extractBearerToken(request);
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const oaiBody = compatCompletionsToOpenAIRequest(body);
    const res = await routeChat({ env, store, body: oaiBody, clientFormat: 'openai', presentedToken, allowedGroups: auth.allowedGroups });
    if (!res.ok) return res;
    if (oaiBody.stream) return compatOpenAIStreamToCompletionsStream(res, oaiBody.model);
    const json = await res.json().catch(() => ({}));
    const respHeaders = new Headers();
    for (const h of ['x-sentient-provider', 'x-sentient-model', 'x-sentient-tier', 'x-sentient-swapped-from']) {
      const v = res.headers.get(h);
      if (v) respHeaders.set(h, v);
    }
    return jsonResponse(compatOpenAIToCompletionsJson(json, oaiBody.model), 200, Object.fromEntries(respHeaders.entries()));
  }

  // Google Gemini v1beta REST API (Gemini CLI / Google GenAI SDKs)
  if (method === 'GET' && path === '/v1beta/models') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
    if (!auth.authorized) return auth.response;
    return jsonResponse(compatListGeminiModels(listVisibleModels(env, store)));
  }

  if (path.startsWith('/v1beta/models/')) {
    const rest = path.slice('/v1beta/models/'.length);
    const colonIdx = rest.lastIndexOf(':');
    if (method === 'GET' && colonIdx === -1) {
      const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
      if (!auth.authorized) return auth.response;
      let modelId;
      try { modelId = decodeURIComponent(rest); } catch { return errorResponse(400, 'Invalid model id', 'invalid_model_id'); }
      const list = compatListGeminiModels(listVisibleModels(env, store)).models;
      const found = list.find(m => m.baseModelId === modelId || m.name === `models/${modelId}`);
      if (!found) return errorResponse(404, `Model not found: ${modelId}`, 'model_not_found');
      return jsonResponse(found);
    }
    if (method === 'POST' && colonIdx !== -1) {
      let modelId;
      try { modelId = decodeURIComponent(rest.slice(0, colonIdx)); } catch { return errorResponse(400, 'Invalid model id', 'invalid_model_id'); }
      const gemAction = rest.slice(colonIdx + 1);
      if (gemAction === 'countTokens') {
        const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
        if (!auth.authorized) return auth.response;
        const body = await readJson(request);
        if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
        return jsonResponse({ totalTokens: compatEstimatePayloadTokens(body) });
      }
      if (gemAction === 'generateContent' || gemAction === 'streamGenerateContent') {
        const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
        if (!auth.authorized) return auth.response;
        const paidHeader = (request.headers.get('x-paid-token') || '').trim();
        const presentedToken = paidHeader || extractBearerToken(request);
        const body = await readJson(request);
        if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
        const isStream = gemAction === 'streamGenerateContent';
        const oaiBody = compatGeminiToOpenAIRequest(body, modelId || 'auto');
        oaiBody.stream = isStream;
        const res = await routeChat({ env, store, body: oaiBody, clientFormat: 'openai', presentedToken, allowedGroups: auth.allowedGroups });
        if (!res.ok) return res;
        if (isStream) {
          const altSse = (url.searchParams.get('alt') || '').toLowerCase() === 'sse';
          return compatOpenAIStreamToGeminiStream(res, altSse);
        }
        const json = await res.json().catch(() => ({}));
        const respHeaders = new Headers();
        for (const h of ['x-sentient-provider', 'x-sentient-model', 'x-sentient-tier', 'x-sentient-swapped-from']) {
          const v = res.headers.get(h);
          if (v) respHeaders.set(h, v);
        }
        return jsonResponse(compatOpenAIToGeminiJson(json), 200, Object.fromEntries(respHeaders.entries()));
      }
      return errorResponse(404, `Unknown Gemini action: ${gemAction}`, 'not_found');
    }
  }

  // Ollama Native REST API (Continue / Zed / JetBrains AI / OpenWebUI / VS Code Copilot BYOK)
  if (method === 'GET' && path === '/api/tags') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
    if (!auth.authorized) return auth.response;
    return jsonResponse(compatListOllamaTags(listVisibleModels(env, store)));
  }

  if (method === 'POST' && (path === '/api/chat' || path === '/api/generate')) {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
    if (!auth.authorized) return auth.response;
    const paidHeader = (request.headers.get('x-paid-token') || '').trim();
    const presentedToken = paidHeader || extractBearerToken(request);
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const isGenerate = path === '/api/generate';
    const startedAtMs = Date.now();
    const oaiBody = compatOllamaToOpenAIRequest(body, isGenerate);
    const res = await routeChat({ env, store, body: oaiBody, clientFormat: 'openai', presentedToken, allowedGroups: auth.allowedGroups });
    if (!res.ok) return res;
    if (oaiBody.stream) return compatOpenAIStreamToOllamaStream(res, oaiBody.model, isGenerate, startedAtMs);
    const json = await res.json().catch(() => ({}));
    const respHeaders = new Headers();
    for (const h of ['x-sentient-provider', 'x-sentient-model', 'x-sentient-tier', 'x-sentient-swapped-from']) {
      const v = res.headers.get(h);
      if (v) respHeaders.set(h, v);
    }
    return jsonResponse(compatOpenAIToOllamaJson(json, oaiBody.model, isGenerate, startedAtMs), 200, Object.fromEntries(respHeaders.entries()));
  }

  if (method === 'GET' && path === '/v1/channels/whatsapp') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    const expected = String(env.WHATSAPP_VERIFY_TOKEN || '');
    if (mode === 'subscribe' && expected && constantTimeEqual(token, expected)) {
      return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    return unauthorized();
  }

  if (method === 'GET' && path === '/v1/channels/wechat') {
    const out = await verifyWecomGetHandshake({ searchParams: url.searchParams, env });
    return new Response(out.rawBody, { status: out.status, headers: { 'Content-Type': out.contentType } });
  }

  if (method === 'POST' && path.startsWith('/v1/channels/')) {
    const channel = decodeURIComponent(path.slice('/v1/channels/'.length));
    const raw = await request.text();
    const ct = (request.headers.get('content-type') || '').toLowerCase();
    let body;
    let formParams = null;
    if (ct.includes('application/x-www-form-urlencoded')) {
      formParams = Object.fromEntries(new URLSearchParams(raw).entries());
      body = formParams;
    } else if (ct.includes('xml') || (channel === 'wechat' && raw.trim().startsWith('<'))) {
      body = { rawXml: raw };
    } else {
      try { body = JSON.parse(raw); } catch { return errorResponse(400, 'Invalid JSON body', 'bad_request'); }
    }
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid request body', 'bad_request');
    const result = await handleChannelMessage({
      channel,
      payload: body,
      headers: request.headers,
      rawBody: raw,
      requestUrl: url.toString(),
      formParams,
      searchParams: url.searchParams,
      env,
      store,
      fetchImpl: fetch,
      now: Date.now()
    });
    if (result.rawBody !== undefined) {
      return new Response(result.rawBody, { status: result.status, headers: { 'Content-Type': result.contentType || 'text/plain; charset=utf-8' } });
    }
    return jsonResponse(result.body, result.status);
  }

  if (method === 'POST' && path === '/v1/agent') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
    if (!auth.authorized) return auth.response;
    if (auth.role === 'viewer') return forbidden('Viewer role cannot start agent runs');
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const bodyWs = body.workspace_id || body.workspaceId;
    if (auth.source === 'device' && bodyWs && bodyWs !== auth.workspaceId) {
      return forbidden('Device token cannot access another workspace', 'workspace_forbidden');
    }
    const result = await runAgentRuntime({
      env,
      store,
      body,
      clientFormat: 'openai',
      fetchImpl: fetch,
      now: Date.now(),
      workspaceId: auth.workspaceId,
      readOnly: auth.role === 'agent_restricted' ? true : undefined,
      isAdminCaller: auth.isAdminCaller,
      signal: request.signal,
      deadlineAt: Number(env.AGENT_RUN_TIMEOUT_MS) ? Date.now() + Number(env.AGENT_RUN_TIMEOUT_MS) : null
    });
    if (body.stream && result.ok) return agentSse(result.data, 'openai');
    return result;
  }

  if (method === 'POST' && path === '/v1/agent/approve') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'member' });
    if (!auth.authorized) return auth.response;
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const bodyWs = body.workspace_id || body.workspaceId;
    if (auth.source === 'device' && bodyWs && bodyWs !== auth.workspaceId) {
      return forbidden('Device token cannot approve runs in another workspace', 'workspace_forbidden');
    }
    return approveAgentRun({
      env,
      store,
      body,
      fetchImpl: fetch,
      now: Date.now(),
      workspaceId: auth.workspaceId,
      decidedByDevice: auth.deviceId || null,
      isAdminCaller: auth.isAdminCaller,
      signal: request.signal
    });
  }

  if (method === 'GET' && path.startsWith('/v1/agent/runs/') && path.endsWith('/events') && path.split('/').length === 6) {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
    if (!auth.authorized) return auth.response;
    let runId;
    try { runId = decodeURIComponent(path.split('/')[4]); } catch { return errorResponse(400, 'Invalid run id', 'invalid_run_id'); }
    const lastEventHeader = request.headers.get('last-event-id');
    const afterSeqParam = url.searchParams.get('after_seq') ?? url.searchParams.get('last_event_seq');
    const rawSeq = lastEventHeader !== null && lastEventHeader !== '' ? lastEventHeader : afterSeqParam;
    const lastEventSeq = rawSeq !== null && rawSeq !== undefined && rawSeq !== '' ? Number(rawSeq) : 0;
    const accept = request.headers.get('accept') || '';
    const stream = url.searchParams.get('stream') === '1' || accept.includes('text/event-stream');
    const limit = Number(url.searchParams.get('limit')) || 200;
    return getAgentRunEvents({
      env,
      store,
      runId,
      workspaceId: auth.workspaceId,
      lastEventSeq: Number.isFinite(lastEventSeq) ? lastEventSeq : 0,
      limit,
      stream
    });
  }

  if (method === 'POST' && path.startsWith('/v1/agent/runs/') && path.endsWith('/cancel') && path.split('/').length === 6) {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'member' });
    if (!auth.authorized) return auth.response;
    let runId;
    try { runId = decodeURIComponent(path.split('/')[4]); } catch { return errorResponse(400, 'Invalid run id', 'invalid_run_id'); }
    const body = await readJson(request) || {};
    return cancelAgentRun({
      env,
      store,
      runId,
      workspaceId: auth.workspaceId,
      clientMutationId: body.client_mutation_id || body.clientMutationId || null,
      decidedByDevice: auth.deviceId || null,
      now: Date.now()
    });
  }

  if (method === 'GET' && path.startsWith('/v1/agent/runs/') && path.split('/').length === 5) {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'viewer' });
    if (!auth.authorized) return auth.response;
    let runId;
    try { runId = decodeURIComponent(path.slice('/v1/agent/runs/'.length)); } catch { return errorResponse(400, 'Invalid run id', 'invalid_run_id'); }
    return getAgentRunStatus({ env, store, runId, workspaceId: auth.workspaceId, now: Date.now() });
  }

  if (method === 'POST' && path === '/v1/agent/run') {
    // Compatibility alias for the web/Android client shape during migration.
    // Delegates to /v1/agent and maps the canonical response to the web shape.
    const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
    if (!auth.authorized) return auth.response;
    if (auth.role === 'viewer') return forbidden('Viewer role cannot start agent runs');
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');

    const canonicalBody = {
      ...body,
      model: body.model || 'pollinations_text/openai-fast',
      messages: body.messages || [],
      skill: body.skill,
      use_mcps: body.use_mcps,
      max_steps: body.max_steps,
      stream: false
    };
    const result = await runAgentRuntime({
      env,
      store,
      body: canonicalBody,
      clientFormat: 'openai',
      fetchImpl: fetch,
      now: Date.now(),
      workspaceId: auth.workspaceId,
      readOnly: auth.role === 'agent_restricted' ? true : undefined,
      isAdminCaller: auth.isAdminCaller,
      signal: request.signal,
      deadlineAt: Number(env.AGENT_RUN_TIMEOUT_MS) ? Date.now() + Number(env.AGENT_RUN_TIMEOUT_MS) : null
    });
    if (!result.ok) return result;
    const data = await result.json();
    const toolTrace = (data.gateway_tool_events || []).map((ev, i) => ({
      tool: ev.tool || '',
      durationMs: ev.durationMs,
      ok: ev.ok
    }));
    return jsonResponse({
      reply: data.choices?.[0]?.message?.content || '',
      provider: data.gateway_provider || result.headers.get('X-Sentient-Provider') || '',
      model: data.gateway_model || result.headers.get('X-Sentient-Model') || '',
      steps: data.gateway_steps || 0,
      toolTrace
    }, 200, { 'X-Sentient-Agent': 'true' });
  }

  // Bounded read-only subagent endpoint (depth 1)
  if (method === 'POST' && path === '/v1/agent/subagent') {
    const auth = await checkAgentAuth(request, env, store, { minRole: 'agent_restricted' });
    if (!auth.authorized) return auth.response;
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
    const task = String(body.task || '').trim();
    const messages = Array.isArray(body.messages) && body.messages.length
      ? body.messages
      : (task ? [{ role: 'user', content: task }] : []);
    if (!messages.length) return errorResponse(400, 'task or messages is required', 'missing_task');
    return runAgentRuntime({
      env,
      store,
      body: {
        model: body.model || 'auto',
        messages,
        max_steps: body.max_steps,
        memory: body.memory === true
      },
      clientFormat: 'openai',
      fetchImpl: fetch,
      now: Date.now(),
      workspaceId: auth.workspaceId,
      readOnly: true,
      isAdminCaller: false,
      signal: request.signal,
      depth: 1
    });
  }

  if (method === 'GET' && path === '/v1/update/check') {
    const query = new URL(request.url).searchParams;
    const repo = String(env.UPDATE_REPO || '');
    if (!repo) return errorResponse(503, 'Update check is not configured', 'update_check_unconfigured');
    try {
      const status = await checkForUpdate({
        repo,
        currentVersion: query.get('current') || '0.0.0',
        platform: query.get('platform') || '',
        arch: query.get('arch') || 'any',
        token: env.UPDATE_TOKEN,
        fetchImpl: fetch,
        now: Date.now(),
        cache: updateCache,
        cacheTtlMs: Number(env.UPDATE_CACHE_TTL_MS) || 60000
      });
      return jsonResponse({
        currentVersion: status.currentVersion,
        latestVersion: status.latestVersion,
        updateAvailable: status.updateAvailable,
        required: Boolean(status.required),
        reason: status.reason,
        platform: status.platform,
        arch: status.arch,
        url: status.url,
        sha256: status.sha256,
        notes: status.notes,
        releasedAt: status.releasedAt
      }, 200);
    } catch (err) {
      return errorResponse(502, err.message || 'Update check failed', 'update_check_failed');
    }
  }

  return errorResponse(404, 'Not found', 'not_found');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = normalizePath(url.pathname);
    const method = request.method.toUpperCase();
    const isAdmin = path.startsWith('/v1/admin');
    const cors = corsHeaders(request, env, { admin: isAdmin });
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...baseHeaders(), ...cors } });
    }
    env.GATEWAY_VERSION = env.GATEWAY_VERSION || VERSION;
    ensureD1OffloadHooks(env);
    if (env.GATEWAY_KV) await hydrateSkillsAndMcpsFromKV(env);
    try {
      const response = await handleRequest(request, env, url, path, method);
      return applyHeaders(response, { ...baseHeaders(), ...cors });
    } catch (err) {
      console.error('[worker] unhandled error:', err?.message || String(err));
      return applyHeaders(errorResponse(500, 'Internal gateway error', 'internal_error'), { ...baseHeaders(), ...cors });
    }
  },
  async scheduled(_event, env, ctx) {
    const task = (async () => {
      await runRetentionSweep(env, {
        retentionDays: Number(env?.RETENTION_DAYS) || 30,
        artifactRetentionDays: Number(env?.ARTIFACT_RETENTION_DAYS) || 7,
        maxArtifactsPerWorkspace: Number(env?.MAX_ARTIFACTS_PER_WORKSPACE) || 500
      }).catch(err => {
        console.error('[worker] scheduled retention sweep failed:', err?.message || String(err));
      });
      try {
        const store = await getStore(env);
        await runDueCronJobs(env, store, {
          nowMs: Date.now(),
          runtimeSecrets: collectRuntimeSecrets(env, store),
          runner: async (job) => {
            const out = await runAgentRuntime({
              env,
              store,
              body: { model: job.model || 'auto', messages: [{ role: 'user', content: job.prompt }] },
              clientFormat: 'openai',
              fetchImpl: fetch,
              readOnly: job.readOnly !== false,
              workspaceId: job.workspaceId || 'default',
              isAdminCaller: false
            });
            if (!out.ok) return { ok: false, error: `HTTP ${out.status}` };
            const data = await out.json().catch(() => null);
            return { ok: true, summary: String(data?.choices?.[0]?.message?.content || '').slice(0, 600) };
          }
        });
      } catch (err) {
        console.error('[worker] scheduled cron tick failed:', err?.message || String(err));
      }
    })();
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
    else await task;
  }
};
