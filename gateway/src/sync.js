import { GROUPS, FREE_ONLY_PRINCIPLE, NON_CHAT_MODEL_RE, getAllProvidersMeta, isFreeOnlyBlockedCandidate } from './config.js';
import {
  getDynamicCatalog,
  setDynamicCatalog,
  parseKeysForProvider,
  clearExpiredDeadModelsForProvider,
  getCustomProvidersSnapshot,
  setProviderSubscriptionStatus,
  setFreeScanReport,
  isProviderVisibleAsFree,
  getServerManagerConfig
} from './state.js';
import { emitAlert } from './alerts.js';

const CACHE_URL = 'https://ai-gateway.internal/catalog-v1.json';

const NON_CHAT_PATTERN = NON_CHAT_MODEL_RE;
const IMAGE_PATTERN = /flux|image|imagen|sana|phoenix|lucid|nano-banana|sdxl/i;
const VIDEO_PATTERN = /veo|sora|video|omni/i;

const CODING_PATTERN = /coder|code|codestral|deepseek|qwen3|devstral|starcoder|customtools|glm-5|gpt-6/i;
const AGENT_PATTERN = /max|ultra|pro|120b|70b|405b|hydrogen|kimi|reasoning|gpt-oss-120b|glm-5|command-a-plus/i;
const FAST_TEXT_PATTERN = /flash|lite|mini|instant|8b|7b|3b|20b|lightning|r7b|allam|1\.7b|4b/i;

function isZeroPrice(val) {
  if (val === undefined || val === null || val === '') return true;
  if (typeof val === 'number') return val === 0;
  const s = String(val).trim().toLowerCase();
  if (s === 'free' || s === '0' || s === '0.0' || s === '0.00' || s === '$0') return true;
  const n = Number(s.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n <= 0 : false;
}

function isFreeCatalogEntry(provider, entry) {
  const id = typeof entry === 'string' ? entry : (entry?.id || entry?.name || entry?.model || '');
  if (!id) return false;
  if (isFreeOnlyBlockedCandidate(provider, id)) return false;
  if (entry && typeof entry === 'object') {
    if (entry.is_free === false || entry.free === false) return false;
    const p = entry.pricing || entry.price;
    if (p && typeof p === 'object') {
      if (p.prompt !== undefined && !isZeroPrice(p.prompt)) return false;
      if (p.completion !== undefined && !isZeroPrice(p.completion)) return false;
      if (p.input !== undefined && !isZeroPrice(p.input)) return false;
      if (p.output !== undefined && !isZeroPrice(p.output)) return false;
    } else if (typeof p === 'string' && p.trim() && !/free|\$0\b/i.test(p)) {
      if (/\$\s*[1-9]|\$\s*0\.[0-9]*[1-9]/.test(p)) return false;
    }
  }
  return true;
}

async function safeJsonFetch(url, headers = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'ai-gateway-worker', ...headers },
      signal: controller.signal
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function classifyModelGroups(provider, modelId) {
  const groups = [];
  if (IMAGE_PATTERN.test(modelId) || provider.endsWith('_image')) {
    return ['pics'];
  }
  if (VIDEO_PATTERN.test(modelId) && provider.endsWith('_video')) {
    return ['video'];
  }
  if (NON_CHAT_PATTERN.test(modelId)) return [];

  if (CODING_PATTERN.test(modelId)) groups.push('coding');
  if (AGENT_PATTERN.test(modelId)) groups.push('agent');
  if (FAST_TEXT_PATTERN.test(modelId)) groups.push('text');
  if (!groups.length || /:free$|flash|27b|31b|26b|command-a|luna|gpt-4o-mini/i.test(modelId)) {
    groups.push('assistant');
  }
  return [...new Set(groups)];
}

function mapBaseUrlToProvider(baseUrl = '') {
  const u = String(baseUrl).toLowerCase();
  if (u.includes('api.groq.com')) return 'groq';
  if (u.includes('openrouter.ai')) return 'openrouter';
  if (u.includes('integrate.api.nvidia.com')) return 'nvidia';
  if (u.includes('generativelanguage.googleapis.com')) return 'gemini';
  if (u.includes('api.mistral.ai')) return 'mistral';
  if (u.includes('api.cohere.com')) return 'cohere';
  if (u.includes('api.xkiro.com')) return 'xkiro';
  if (u.includes('freemodel.in')) return 'freemodel';
  if (u.includes('models.github.ai')) return 'github';
  if (u.includes('cloudflare.com') && u.includes('/ai/')) return 'workers_ai';
  return null;
}

function extractMnfstFreeModels(mnfstJson) {
  const map = {};
  for (const p of mnfstJson?.providers || []) {
    const prov = mapBaseUrlToProvider(p.baseUrl);
    if (!prov) continue;
    const ids = (p.models || []).map(m => m.id || m.name).filter(Boolean);
    if (ids.length) map[prov] = [...new Set([...(map[prov] || []), ...ids])];
  }
  return map;
}

function extractFreeLlmModels(freeLlmJson) {
  const map = {};
  for (const p of freeLlmJson?.providers || []) {
    const prov = mapBaseUrlToProvider(p.base_url);
    if (!prov) continue;
    const ids = (p.models || [])
      .map(m => (typeof m === 'string' ? m : (m.id || m.model_id || m.name)))
      .filter(Boolean);
    if (ids.length) map[prov] = [...new Set([...(map[prov] || []), ...ids])];
  }
  return map;
}

export async function syncDynamicCatalog(env, ctx = null) {
  const prev = getDynamicCatalog();
  const sources = [];
  const liveProviderModels = {};

  const keyFor = prov => parseKeysForProvider(env, prov)[0] || null;
  const groqKey = keyFor('groq');
  const xkKey = keyFor('xkiro');
  const nvKey = keyFor('nvidia');
  const misKey = keyFor('mistral');
  const gemKey = keyFor('gemini');
  const fmKey = keyFor('freemodel');
  const cohKey = keyFor('cohere');
  const ghKey = keyFor('github');
  const seaKey = keyFor('sealion');

  const [
    orRes, xkRes, groqRes, nvRes, misRes, gemRes, fmRes, cohRes, ghRes, seaRes,
    polTxtRes, polImgRes, mnfstRes, freeLlmRes
  ] = await Promise.all([
    safeJsonFetch('https://openrouter.ai/api/v1/models'),
    xkKey ? safeJsonFetch('https://api.xkiro.com/v1/models', { Authorization: `Bearer ${xkKey}` }) : null,
    groqKey ? safeJsonFetch('https://api.groq.com/openai/v1/models', { Authorization: `Bearer ${groqKey}` }) : null,
    nvKey ? safeJsonFetch('https://integrate.api.nvidia.com/v1/models', { Authorization: `Bearer ${nvKey}` }) : null,
    misKey ? safeJsonFetch('https://api.mistral.ai/v1/models', { Authorization: `Bearer ${misKey}` }) : null,
    gemKey ? safeJsonFetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(gemKey)}`) : null,
    fmKey ? safeJsonFetch('https://freemodel.in/v1/models', { Authorization: `Bearer ${fmKey}` }) : null,
    cohKey ? safeJsonFetch('https://api.cohere.com/v1/models', { Authorization: `Bearer ${cohKey}` }) : null,
    ghKey ? safeJsonFetch('https://models.github.ai/catalog/models', {
      Authorization: `Bearer ${ghKey}`,
      Accept: 'application/vnd.github+json'
    }) : null,
    seaKey ? safeJsonFetch('https://api.sea-lion.ai/v1/models', { Authorization: `Bearer ${seaKey}` }) : null,
    safeJsonFetch('https://text.pollinations.ai/models'),
    safeJsonFetch('https://image.pollinations.ai/models'),
    safeJsonFetch('https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/data.json'),
    safeJsonFetch('https://raw.githubusercontent.com/nejib1/Free-LLM/main/data/providers.json')
  ]);

  const discovered = {
    openrouter: [],
    xkiro: [],
    github: []
  };

  if (Array.isArray(orRes?.data)) {
    const freeIds = orRes.data
      .filter(m => isFreeCatalogEntry('openrouter', m))
      .map(m => m.id)
      .filter(id => id && (id.endsWith(':free') || id === 'openrouter/free'));
    discovered.openrouter = freeIds;
    liveProviderModels.openrouter = freeIds;
    sources.push('openrouter');
  }

  if (Array.isArray(xkRes?.data)) {
    const freeIds = xkRes.data.map(m => m.id).filter(id => id && id.endsWith(':free'));
    discovered.xkiro = freeIds;
    liveProviderModels.xkiro = freeIds;
    sources.push('xkiro');
  }

  if (Array.isArray(groqRes?.data)) {
    liveProviderModels.groq = groqRes.data.map(m => m.id).filter(id => id && !NON_CHAT_PATTERN.test(id));
    sources.push('groq');
  }

  if (Array.isArray(nvRes?.data)) {
    liveProviderModels.nvidia = nvRes.data.map(m => m.id).filter(id => id && !NON_CHAT_PATTERN.test(id));
    sources.push('nvidia');
  }

  if (Array.isArray(misRes?.data)) {
    liveProviderModels.mistral = misRes.data.map(m => m.id).filter(id => id && !NON_CHAT_PATTERN.test(id));
    sources.push('mistral');
  }

  if (Array.isArray(gemRes?.models)) {
    const gemItems = gemRes.models
      .map(m => ({
        id: String(m?.name || '').replace('models/', ''),
        methods: Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : null
      }))
      .filter(x => x.id);
    liveProviderModels.gemini = gemItems
      .filter(x => !IMAGE_PATTERN.test(x.id) && !VIDEO_PATTERN.test(x.id) && !NON_CHAT_PATTERN.test(x.id) && (!x.methods || x.methods.includes('generateContent')))
      .map(x => x.id);
    liveProviderModels.gemini_image = gemItems.filter(x => IMAGE_PATTERN.test(x.id)).map(x => x.id);
    sources.push('gemini');
  }

  if (Array.isArray(fmRes?.data)) {
    liveProviderModels.freemodel = fmRes.data.map(m => m.id).filter(Boolean);
    sources.push('freemodel');
  }

  if (Array.isArray(cohRes?.models)) {
    liveProviderModels.cohere = cohRes.models.map(m => m.name).filter(id => id && !NON_CHAT_PATTERN.test(id));
    sources.push('cohere');
  }

  if (Array.isArray(seaRes?.data)) {
    liveProviderModels.sealion = seaRes.data.map(m => m.id).filter(id => id && !NON_CHAT_PATTERN.test(id));
    sources.push('sealion');
  }

  // FreeLLMAPI integrations: OVH keyless + keyed free-tier providers (strictly filtered for $0/free only)
  const freellmProvs = [
    'ovh', 'siliconflow', 'ollama', 'modelscope', 'zhipu', 'reka', 'typhoon',
    'iteracompute', 'llm7', 'llmkiwi', 'freeinference', 'routeway', 'bazaarlink',
    'orcarouter', 'unorouter', 'navy', 'nara', 'ainative', 'aion', 'longcat',
    'logfare', 'simplellm', 'airforce', 'requesty', 'opencode', 'kilo'
  ];
  const allMetaForSync = getAllProvidersMeta();
  await Promise.all(freellmProvs.map(async pid => {
    const meta = allMetaForSync[pid];
    if (!meta?.baseUrl) return;
    const keys = parseKeysForProvider(env, pid);
    if (!meta.keyless && !keys.length) return;
    const k = keys[0];
    const hdrs = { ...(meta.extraHeaders || {}) };
    if (k && k !== 'keyless') hdrs.Authorization = `Bearer ${k}`;
    const mj = await safeJsonFetch(`${meta.baseUrl}/models`, hdrs, 6000);
    const list = Array.isArray(mj?.data) ? mj.data : (Array.isArray(mj?.models) ? mj.models : (Array.isArray(mj) ? mj : []));
    const ids = list
      .filter(m => isFreeCatalogEntry(pid, m))
      .map(m => (typeof m === 'string' ? m : (m.id || m.name || m.model)))
      .filter(id => id && !IMAGE_PATTERN.test(id) && !VIDEO_PATTERN.test(id) && !NON_CHAT_PATTERN.test(id));
    if (ids.length) {
      liveProviderModels[pid] = [...new Set(ids)].slice(0, 60);
      sources.push(pid);
    }
  }));

  // Scan custom KV-registered free providers for live models
  const customProvs = getCustomProvidersSnapshot();
  await Promise.all(Object.values(customProvs).map(async cp => {
    const ck = keyFor(cp.id);
    if (!ck || !cp.baseUrl) return;
    if (cp.protocol === 'gemini') {
      const gj = await safeJsonFetch(`${cp.baseUrl}/models?key=${encodeURIComponent(ck)}`, {}, 6000);
      if (Array.isArray(gj?.models)) {
        liveProviderModels[cp.id] = gj.models.map(m => m.name.replace('models/', '')).filter(id => id && !NON_CHAT_PATTERN.test(id));
        sources.push(cp.id);
      }
    } else {
      const mj = await safeJsonFetch(`${cp.baseUrl}/models`, { Authorization: `Bearer ${ck}` }, 6000);
      const list = Array.isArray(mj?.data) ? mj.data : (Array.isArray(mj) ? mj : []);
      const ids = list.map(m => m.id || m.name).filter(id => id && !NON_CHAT_PATTERN.test(id));
      if (ids.length) {
        liveProviderModels[cp.id] = ids;
        sources.push(cp.id);
      } else if (cp.defaultModel) {
        liveProviderModels[cp.id] = [cp.defaultModel];
        sources.push(cp.id);
      }
    }
  }));

  const ghList = Array.isArray(ghRes) ? ghRes : (Array.isArray(ghRes?.models) ? ghRes.models : null);
  if (ghList) {
    const ghIds = ghList.map(m => m.id || m.name).filter(Boolean).slice(0, 40);
    discovered.github = ghIds;
    liveProviderModels.github = ghIds;
    sources.push('github');
  }

  if (Array.isArray(polTxtRes)) {
    liveProviderModels.pollinations_text = polTxtRes.map(m => m.name).filter(Boolean);
    sources.push('pollinations_text');
  }

  if (Array.isArray(polImgRes)) {
    liveProviderModels.pollinations_image = polImgRes.filter(x => typeof x === 'string');
    sources.push('pollinations_image');
  }

  // Merge community-verified free-tier trackers (mnfst + Free-LLM)
  const trackerModels = {};
  if (mnfstRes?.providers) {
    sources.push('mnfst/awesome-free-llm-apis');
    const mMap = extractMnfstFreeModels(mnfstRes);
    for (const [p, ids] of Object.entries(mMap)) {
      trackerModels[p] = [...new Set([...(trackerModels[p] || []), ...ids])];
    }
  }
  if (freeLlmRes?.providers) {
    sources.push('nejib1/Free-LLM');
    const fMap = extractFreeLlmModels(freeLlmRes);
    for (const [p, ids] of Object.entries(fMap)) {
      trackerModels[p] = [...new Set([...(trackerModels[p] || []), ...ids])];
    }
  }

  // Clear resurrected dead models if they reappear in live catalogs
  for (const [prov, ids] of Object.entries(liveProviderModels)) {
    clearExpiredDeadModelsForProvider(prov, ids);
  }

  // Build auto-classified replacement & expansion lists per group
  const discoveredByGroup = {
    assistant: [],
    agent: [],
    coding: [],
    text: [],
    pics: []
  };

  const addCandidate = (group, provider, model) => {
    if (!discoveredByGroup[group]) return;
    if (isFreeOnlyBlockedCandidate(provider, model)) return;
    if (!isProviderVisibleAsFree(env, provider)) return;
    if (discoveredByGroup[group].some(c => c.provider === provider && c.model === model)) return;
    discoveredByGroup[group].push({ provider, model });
  };

  // Prioritize providers where all listed models are free or filtered to free
  const autoProviders = [
    'xkiro', 'openrouter', 'groq', 'freemodel', 'ovh', 'sealion', 'opencode',
    'routeway', 'siliconflow', 'ollama', 'llm7', 'pollinations_image',
    ...Object.keys(customProvs)
  ];
  for (const prov of autoProviders) {
    for (const id of liveProviderModels[prov] || []) {
      for (const g of classifyModelGroups(prov, id)) {
        addCandidate(g, prov, id);
      }
    }
  }

  // For multi-tier providers (gemini, nvidia, cohere, mistral), only auto-promote models
  // verified BOTH in community free-tier trackers AND present in the provider's live /models!
  for (const prov of ['gemini', 'nvidia', 'cohere', 'mistral']) {
    const liveSet = new Set(liveProviderModels[prov] || []);
    const freeTracked = trackerModels[prov] || [];
    for (const id of freeTracked) {
      if (liveSet.size === 0 || liveSet.has(id)) {
        for (const g of classifyModelGroups(prov, id)) {
          addCandidate(g, prov, id);
        }
      }
    }
  }

  // Compute diff (pruned static models + newly discovered live models)
  const pruned = [];
  for (const [groupId, group] of Object.entries(GROUPS)) {
    for (const c of group.candidates) {
      const liveList = liveProviderModels[c.provider];
      if (Array.isArray(liveList) && liveList.length > 0 && !liveList.includes(c.model)) {
        pruned.push(`${groupId}:${c.provider}:${c.model}`);
      }
    }
  }

  const prevSet = new Set([
    ...(prev.discoveredFreeModels?.openrouter || []).map(m => `openrouter:${m}`),
    ...(prev.discoveredFreeModels?.xkiro || []).map(m => `xkiro:${m}`)
  ]);
  const added = [
    ...discovered.openrouter.map(m => `openrouter:${m}`),
    ...discovered.xkiro.map(m => `xkiro:${m}`)
  ].filter(id => !prevSet.has(id)).slice(0, 30);

  const next = {
    syncedAt: new Date().toISOString(),
    sources,
    liveProviderModels,
    discoveredByGroup,
    discoveredFreeModels: discovered,
    puterModels: [],
    communityDirectories: {
      mnfstProviders: (mnfstRes?.providers || []).map(p => ({ name: p.name || p.id || p.baseUrl, baseUrl: p.baseUrl, modelsCount: (p.models || []).length })).slice(0, 40),
      freeLlmProviders: (freeLlmRes?.providers || []).map(p => ({ name: p.name || p.base_url, baseUrl: p.base_url, modelsCount: (p.models || []).length })).slice(0, 40)
    },
    changes: {
      added,
      pruned
    }
  };

  setDynamicCatalog(next);

  if (ctx && (added.length > 0 || pruned.length > 0)) {
    emitAlert(
      ctx,
      `catalog_diff:${added.length}:${pruned.length}`,
      'Free model catalog updated',
      { added: added.slice(0, 10), pruned: pruned.slice(0, 10) },
      15 * 60 * 1000
    );
  }

  if (env?.GATEWAY_KV) {
    try {
      await env.GATEWAY_KV.put('catalog:v1', JSON.stringify(next));
    } catch {}
  }

  try {
    if (typeof caches !== 'undefined' && caches.default) {
      await caches.default.put(
        new Request(CACHE_URL),
        new Response(JSON.stringify(next), {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'max-age=1800'
          }
        })
      );
    }
  } catch {}

  return next;
}

export async function scanFreeProviders(env, ctx = null, { probeKeys = true } = {}) {
  const catalog = await syncDynamicCatalog(env, ctx);
  const allMeta = getAllProvidersMeta();
  const mgr = getServerManagerConfig();
  const disabled = new Set(mgr.disabledProviders || []);

  const activeFreeProviders = [];
  const blockedSet = new Set(FREE_ONLY_PRINCIPLE.blockedPaidProviders || ['puter']);
  const hiddenProviders = [...blockedSet].map(bp => ({
    provider: bp,
    label: allMeta[bp]?.label || bp,
    reason: 'paid_only_blocked',
    status: 403,
    detail: `Blocked by ${FREE_ONLY_PRINCIPLE.name}: paid/card-required provider always hidden`
  }));

  // Probe key-backed & keyless OpenAI-compat providers cleanly when requested
  const probeTargets = Object.entries(allMeta).filter(([id, meta]) => (
    !blockedSet.has(id) &&
    !meta.bindingKey &&
    meta.protocol === 'openai' &&
    meta.baseUrl &&
    !disabled.has(id)
  ));

  if (probeKeys) {
    await Promise.all(probeTargets.map(async ([id, meta]) => {
      const keys = parseKeysForProvider(env, id);
      if (!meta.keyless && !keys.length) return;
      const key = keys[0];
      const probeUrl = id === 'github'
        ? 'https://models.github.ai/catalog/models'
        : `${meta.baseUrl}/models`;
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 5000);
        const hdrs = { Accept: 'application/json', ...(meta.extraHeaders || {}) };
        if (key && key !== 'keyless') hdrs.Authorization = `Bearer ${key}`;
        const r = await fetch(probeUrl, {
          headers: hdrs,
          signal: ctrl.signal
        });
        clearTimeout(t);
        if (r.status === 401 || r.status === 402 || r.status === 403) {
          setProviderSubscriptionStatus(id, {
            status: 'unsubscribed',
            code: r.status,
            reason: `HTTP ${r.status} from ${id} — no active free tier or subscription`
          });
        } else if (r.ok) {
          if (id === 'github') {
            const txt = await r.text();
            try {
              const j = JSON.parse(txt);
              if (!Array.isArray(j) && !Array.isArray(j?.models)) {
                setProviderSubscriptionStatus(id, { status: 'unsubscribed', code: 502, reason: 'Non-JSON catalog response from GitHub Models' });
                return;
              }
            } catch {
              setProviderSubscriptionStatus(id, { status: 'unsubscribed', code: 502, reason: 'Non-JSON catalog response from GitHub Models' });
              return;
            }
          }
          setProviderSubscriptionStatus(id, { status: 'active', code: 200 });
        }
      } catch {}
    }));
  }

  for (const [id, meta] of Object.entries(allMeta)) {
    if (blockedSet.has(id)) continue;
    const keys = parseKeysForProvider(env, id);
    const liveModels = catalog.liveProviderModels?.[id] || [];
    if (disabled.has(id)) {
      hiddenProviders.push({ provider: id, label: meta.label, reason: 'disabled', status: 0, detail: 'Disabled in Server Manager' });
      continue;
    }
    if (!meta.bindingKey && !meta.keyless && !keys.length) {
      hiddenProviders.push({ provider: id, label: meta.label, reason: 'no_keys', status: 0, detail: 'No API key configured (hidden until free key added)' });
      continue;
    }
    if (!isProviderVisibleAsFree(env, id)) {
      hiddenProviders.push({ provider: id, label: meta.label, reason: 'unsubscribed', status: 402, detail: 'Subscription/credits missing or key rejected (401/402/403) — paid models hidden' });
      continue;
    }
    activeFreeProviders.push({
      provider: id,
      label: meta.label,
      protocol: meta.protocol,
      custom: Boolean(meta.custom),
      keyless: Boolean(meta.keyless),
      binding: Boolean(meta.bindingKey),
      keysCount: keys.length,
      liveModelsCount: liveModels.length
    });
  }

  const report = {
    scannedAt: new Date().toISOString(),
    principle: FREE_ONLY_PRINCIPLE,
    activeFreeCount: activeFreeProviders.length,
    hiddenCount: hiddenProviders.length,
    activeFreeProviders,
    hiddenProviders,
    sources: catalog.sources,
    communityDirectories: catalog.communityDirectories || { mnfstProviders: [], freeLlmProviders: [] }
  };
  await setFreeScanReport(env, report);
  return report;
}

export async function hydrateCatalogFromCache() {
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const cached = await caches.default.match(new Request(CACHE_URL));
      if (cached) {
        const data = await cached.json();
        if (data?.discoveredFreeModels) setDynamicCatalog(data);
      }
    }
  } catch {}
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchExternalResearchChannel() {
  const arxivPapers = [];
  const githubUpdates = [];

  // 1. arXiv cs.AI + cs.CL latest agent/routing/LLM papers
  try {
    const arxivUrl =
      'https://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.CL&sortBy=submittedDate&sortOrder=descending&max_results=4';
    const r = await fetch(arxivUrl, {
      headers: { 'User-Agent': 'Sentient-Gateway-Watchdog/1.0' },
      signal: AbortSignal.timeout(6000)
    });
    if (r.ok) {
      const xml = await r.text();
      const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
      for (const e of entries.slice(0, 4)) {
        const title = decodeXmlEntities((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
        const summary = decodeXmlEntities((e.match(/<summary>([\s\S]*?)<\/summary>/) || [])[1] || '').slice(0, 260);
        const link = decodeXmlEntities((e.match(/<id>([\s\S]*?)<\/id>/) || [])[1] || '');
        const published = decodeXmlEntities((e.match(/<published>([\s\S]*?)<\/published>/) || [])[1] || '');
        if (title) arxivPapers.push({ title, summary, link, published: published.slice(0, 10) });
      }
    }
  } catch {}

  // 2. GitHub tracking channel (sentient-gateway commits + MCP servers + free LLM tracker)
  const ghTargets = [
    { repo: 'modelcontextprotocol/servers', kind: 'commits' },
    { repo: 'cheahjs/free-llm-api-resources', kind: 'commits' }
  ];
  await Promise.all(ghTargets.map(async tgt => {
    try {
      const r = await fetch(`https://api.github.com/repos/${tgt.repo}/commits?per_page=2`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Sentient-Gateway-Watchdog/1.0'
        },
        signal: AbortSignal.timeout(5000)
      });
      if (r.ok) {
        const arr = await r.json();
        for (const c of (Array.isArray(arr) ? arr.slice(0, 2) : [])) {
          githubUpdates.push({
            repo: tgt.repo,
            sha: String(c?.sha || '').slice(0, 7),
            message: String(c?.commit?.message || '').split('\n')[0].slice(0, 140),
            date: String(c?.commit?.author?.date || '').slice(0, 10),
            url: c?.html_url || `https://github.com/${tgt.repo}`
          });
        }
      }
    } catch {}
  }));

  return {
    fetchedAt: new Date().toISOString(),
    arxivPapers,
    githubUpdates
  };
}
