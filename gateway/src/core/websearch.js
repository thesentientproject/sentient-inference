/**
 * Unified Web Search & Extraction provider registry + failover router.
 * Zero runtime dependencies; Cloudflare Workers + Node compatible.
 * Supports: Exa, Firecrawl, Tavily, Brave Search, Serper, SearXNG, Jina Reader,
 * DuckDuckGo (keyless), and Wikipedia (keyless).
 */
import { webSearch as fallbackKeylessSearch, wrapUntrustedData } from './agent-tools.js';

export const SEARCH_PROVIDER_REGISTRY = [
  {
    id: 'exa',
    label: 'Exa AI',
    category: 'ai_search',
    keyEnv: 'EXA_API_KEY',
    keyless: false,
    supportsFetch: true,
    docsUrl: 'https://docs.exa.ai/',
    description: 'Neural/semantic search built for AI agents and research queries.'
  },
  {
    id: 'firecrawl',
    label: 'Firecrawl',
    category: 'ai_search_scrape',
    keyEnv: 'FIRECRAWL_API_KEY',
    keyless: false,
    supportsFetch: true,
    docsUrl: 'https://docs.firecrawl.dev/',
    description: 'Web search plus clean LLM-ready markdown scraping for web_fetch.'
  },
  {
    id: 'tavily',
    label: 'Tavily',
    category: 'ai_search',
    keyEnv: 'TAVILY_API_KEY',
    keyless: false,
    supportsFetch: false,
    docsUrl: 'https://docs.tavily.com/',
    description: 'Search API optimized for RAG and multi-step LLM agent synthesis.'
  },
  {
    id: 'brave',
    label: 'Brave Search',
    category: 'web_index',
    keyEnv: 'BRAVE_API_KEY',
    keyless: false,
    supportsFetch: false,
    docsUrl: 'https://api.search.brave.com/app/documentation',
    description: 'Independent web search index with strong privacy and freshness.'
  },
  {
    id: 'serper',
    label: 'Serper (Google)',
    category: 'serp',
    keyEnv: 'SERPER_API_KEY',
    keyless: false,
    supportsFetch: false,
    docsUrl: 'https://serper.dev/docs',
    description: 'Fast Google Search SERP JSON API with organic snippets.'
  },
  {
    id: 'searxng',
    label: 'SearXNG',
    category: 'self_hosted',
    keyEnv: 'SEARXNG_URL',
    isUrl: true,
    keyless: true,
    supportsFetch: false,
    docsUrl: 'https://docs.searxng.org/',
    description: 'Self-hosted metasearch engine (no API key required; set instance URL).'
  },
  {
    id: 'jina',
    label: 'Jina Reader',
    category: 'extractor',
    keyEnv: 'JINA_API_KEY',
    keyless: true,
    supportsSearch: false,
    supportsFetch: true,
    docsUrl: 'https://jina.ai/reader/',
    description: 'Optional markdown extractor for web_fetch (works keyless with lower limits).'
  },
  {
    id: 'duckduckgo',
    label: 'DuckDuckGo',
    category: 'keyless_fallback',
    keyEnv: null,
    keyless: true,
    supportsFetch: false,
    docsUrl: 'https://lite.duckduckgo.com/',
    description: 'Built-in zero-config fallback via DuckDuckGo Lite/HTML.'
  },
  {
    id: 'wikipedia',
    label: 'Wikipedia',
    category: 'keyless_fallback',
    keyEnv: null,
    keyless: true,
    supportsFetch: false,
    docsUrl: 'https://www.mediawiki.org/wiki/API:Main_page',
    description: 'Built-in encyclopedic fallback via MediaWiki Search API.'
  }
];

export const DEFAULT_SEARCH_PRIORITY = [
  'exa', 'firecrawl', 'tavily', 'brave', 'serper', 'searxng', 'duckduckgo', 'wikipedia'
];

function maskVal(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  return s.length <= 4 ? '…' : `…${s.slice(-4)}`;
}

export function resolveSearchConfig(env = {}, store = null) {
  const ov = store?.state?.overrides?.search || {};
  const keys = {};
  for (const p of SEARCH_PROVIDER_REGISTRY) {
    if (!p.keyEnv) continue;
    const ovKey = ov.keys?.[p.id];
    const envVal = String(env?.[p.keyEnv] || '').trim();
    keys[p.id] = ovKey !== undefined ? String(ovKey || '').trim() : envVal;
  }
  const searxngUrl = ov.searxngUrl !== undefined
    ? String(ov.searxngUrl || '').trim()
    : String(env?.SEARXNG_URL || '').trim();
  const priority = Array.isArray(ov.priority) && ov.priority.length
    ? [...new Set([...ov.priority.map(String), ...DEFAULT_SEARCH_PRIORITY])]
    : [...DEFAULT_SEARCH_PRIORITY];
  const disabled = new Set(Array.isArray(ov.disabledProviders) ? ov.disabledProviders.map(String) : []);
  const fetchExtractor = ['native', 'firecrawl', 'jina'].includes(ov.fetchExtractor) ? ov.fetchExtractor : 'native';
  return {
    enabled: ov.enabled !== undefined ? Boolean(ov.enabled) : true,
    priority,
    disabledProviders: [...disabled],
    keys,
    searxngUrl,
    fetchExtractor
  };
}

export function buildSearchConfigView(env = {}, store = null) {
  const cfg = resolveSearchConfig(env, store);
  const disabledSet = new Set(cfg.disabledProviders);
  const byId = new Map(SEARCH_PROVIDER_REGISTRY.map(p => [p.id, p]));
  const ordered = [
    ...cfg.priority.filter(id => byId.has(id)).map(id => byId.get(id)),
    ...SEARCH_PROVIDER_REGISTRY.filter(p => !cfg.priority.includes(p.id))
  ];
  const providers = ordered.map(p => {
    const rawKey = p.id === 'searxng' ? cfg.searxngUrl : (cfg.keys[p.id] || '');
    const envConfigured = p.keyEnv ? Boolean(String(env?.[p.keyEnv] || '').trim()) : false;
    const configured = p.id === 'searxng'
      ? Boolean(cfg.searxngUrl)
      : (p.keyless && !p.keyEnv) || Boolean(rawKey) || (p.id === 'jina');
    return {
      id: p.id,
      label: p.label,
      category: p.category,
      keyEnv: p.keyEnv,
      isUrl: Boolean(p.isUrl),
      keyless: Boolean(p.keyless),
      supportsSearch: p.supportsSearch !== false,
      supportsFetch: Boolean(p.supportsFetch),
      docsUrl: p.docsUrl,
      description: p.description,
      enabled: !disabledSet.has(p.id),
      configured,
      hasSecret: Boolean(rawKey),
      secretSource: store?.state?.overrides?.search?.keys?.[p.id] !== undefined
        ? 'override'
        : (envConfigured ? 'env' : (p.keyless && !p.isUrl ? 'builtin' : 'none')),
      masked: p.isUrl ? cfg.searxngUrl : maskVal(rawKey)
    };
  });
  return {
    enabled: cfg.enabled,
    priority: cfg.priority,
    fetchExtractor: cfg.fetchExtractor,
    searxngUrl: cfg.searxngUrl,
    providers
  };
}

async function runOneSearchProvider(providerId, query, cfg, { maxResults = 5, fetchImpl = globalThis.fetch, signal = null } = {}) {
  const limit = Math.max(1, Math.min(10, Number(maxResults) || 5));
  const common = { signal };
  switch (providerId) {
    case 'exa': {
      const apiKey = cfg.keys.exa;
      if (!apiKey) return { ok: false, error: 'missing_key', skipped: true };
      const res = await fetchImpl('https://api.exa.ai/search', {
        ...common,
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, numResults: limit, contents: { text: { maxCharacters: 400 } } })
      });
      if (!res.ok) return { ok: false, error: `exa HTTP ${res.status}` };
      const j = await res.json().catch(() => ({}));
      const results = (j.results || []).slice(0, limit).map(r => ({
        title: String(r.title || r.url || '').slice(0, 300),
        url: String(r.url || ''),
        snippet: String(r.text || r.highlight || '').slice(0, 500),
        source: 'exa'
      }));
      return results.length ? { ok: true, query, source: 'exa', results } : { ok: false, error: 'empty_results' };
    }
    case 'firecrawl': {
      const apiKey = cfg.keys.firecrawl;
      if (!apiKey) return { ok: false, error: 'missing_key', skipped: true };
      const res = await fetchImpl('https://api.firecrawl.dev/v2/search', {
        ...common,
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, sources: ['web'], limit })
      });
      if (!res.ok) return { ok: false, error: `firecrawl HTTP ${res.status}` };
      const j = await res.json().catch(() => ({}));
      const list = Array.isArray(j.data?.web) ? j.data.web : (Array.isArray(j.data) ? j.data : []);
      const results = list.slice(0, limit).map(r => ({
        title: String(r.title || r.url || '').slice(0, 300),
        url: String(r.url || ''),
        snippet: String(r.description || r.markdown || '').slice(0, 500),
        source: 'firecrawl'
      }));
      return results.length ? { ok: true, query, source: 'firecrawl', results } : { ok: false, error: 'empty_results' };
    }
    case 'tavily': {
      const apiKey = cfg.keys.tavily;
      if (!apiKey) return { ok: false, error: 'missing_key', skipped: true };
      const res = await fetchImpl('https://api.tavily.com/search', {
        ...common,
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, max_results: limit })
      });
      if (!res.ok) return { ok: false, error: `tavily HTTP ${res.status}` };
      const j = await res.json().catch(() => ({}));
      const results = (j.results || []).slice(0, limit).map(r => ({
        title: String(r.title || r.url || '').slice(0, 300),
        url: String(r.url || ''),
        snippet: String(r.content || '').slice(0, 500),
        source: 'tavily'
      }));
      return results.length ? { ok: true, query, source: 'tavily', results } : { ok: false, error: 'empty_results' };
    }
    case 'brave': {
      const apiKey = cfg.keys.brave;
      if (!apiKey) return { ok: false, error: 'missing_key', skipped: true };
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`;
      const res = await fetchImpl(url, {
        ...common,
        headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey }
      });
      if (!res.ok) return { ok: false, error: `brave HTTP ${res.status}` };
      const j = await res.json().catch(() => ({}));
      const results = (j.web?.results || []).slice(0, limit).map(r => ({
        title: String(r.title || r.url || '').slice(0, 300),
        url: String(r.url || ''),
        snippet: String(r.description || '').slice(0, 500),
        source: 'brave'
      }));
      return results.length ? { ok: true, query, source: 'brave', results } : { ok: false, error: 'empty_results' };
    }
    case 'serper': {
      const apiKey = cfg.keys.serper;
      if (!apiKey) return { ok: false, error: 'missing_key', skipped: true };
      const res = await fetchImpl('https://google.serper.dev/search', {
        ...common,
        method: 'POST',
        headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: query, num: limit })
      });
      if (!res.ok) return { ok: false, error: `serper HTTP ${res.status}` };
      const j = await res.json().catch(() => ({}));
      const results = (j.organic || []).slice(0, limit).map(r => ({
        title: String(r.title || r.link || '').slice(0, 300),
        url: String(r.link || ''),
        snippet: String(r.snippet || '').slice(0, 500),
        source: 'serper'
      }));
      return results.length ? { ok: true, query, source: 'serper', results } : { ok: false, error: 'empty_results' };
    }
    case 'searxng': {
      const base = String(cfg.searxngUrl || '').replace(/\/+$/, '');
      if (!base) return { ok: false, error: 'missing_url', skipped: true };
      const url = `${base}/search?q=${encodeURIComponent(query)}&format=json&safesearch=1`;
      const res = await fetchImpl(url, { ...common, headers: { Accept: 'application/json' } });
      if (!res.ok) return { ok: false, error: `searxng HTTP ${res.status}` };
      const j = await res.json().catch(() => ({}));
      const results = (j.results || []).slice(0, limit).map(r => ({
        title: String(r.title || r.url || '').slice(0, 300),
        url: String(r.url || ''),
        snippet: String(r.content || '').slice(0, 500),
        source: 'searxng'
      }));
      return results.length ? { ok: true, query, source: 'searxng', results } : { ok: false, error: 'empty_results' };
    }
    case 'duckduckgo': {
      const r = await fallbackKeylessSearch(query, { maxResults: limit, fetchImpl, signal });
      return r.ok ? { ...r, query } : { ok: false, error: r.error || 'duckduckgo_failed' };
    }
    case 'wikipedia': {
      const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=${limit}`;
      const res = await fetchImpl(url, {
        ...common,
        headers: { Accept: 'application/json', 'User-Agent': 'SentientInference/3.0 (+https://github.com/thesentientproject/sentient-inference)' }
      });
      if (!res.ok) return { ok: false, error: `wikipedia HTTP ${res.status}` };
      const j = await res.json().catch(() => ({}));
      const rows = Array.isArray(j?.query?.search) ? j.query.search : [];
      const results = rows.slice(0, limit).map(r => ({
        title: String(r.title || '').slice(0, 300),
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(r.title || '').replace(/ /g, '_'))}`,
        snippet: String(r.snippet || '').replace(/<[^>]+>/g, '').slice(0, 500),
        source: 'wikipedia'
      }));
      return results.length ? { ok: true, query, source: 'wikipedia', results } : { ok: false, error: 'empty_results' };
    }
    default:
      return { ok: false, error: `Unknown search provider: ${providerId}` };
  }
}

export async function runSearchWithFailover(query, { env = {}, store = null, provider = null, maxResults = 5, fetchImpl = globalThis.fetch, signal = null } = {}) {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'Query is required', attempts: [] };
  const cfg = resolveSearchConfig(env, store);
  if (!cfg.enabled && !provider) {
    return { ok: false, error: 'Web search is disabled in Search & Channels settings', attempts: [] };
  }
  const disabledSet = new Set(cfg.disabledProviders);
  const candidates = provider
    ? [String(provider).toLowerCase()]
    : cfg.priority.filter(id => !disabledSet.has(id) && id !== 'jina');
  const attempts = [];
  const startedAll = Date.now();
  for (const id of candidates) {
    const t0 = Date.now();
    try {
      const res = await runOneSearchProvider(id, q, cfg, { maxResults, fetchImpl, signal });
      if (res.ok) {
        return {
          ok: true,
          query: q,
          source: res.source || id,
          results: res.results,
          latencyMs: Date.now() - startedAll,
          attempts: [...attempts, { provider: id, ok: true, latencyMs: Date.now() - t0, count: res.results.length }]
        };
      }
      if (!res.skipped || provider) {
        attempts.push({ provider: id, ok: false, latencyMs: Date.now() - t0, error: res.error });
      }
    } catch (err) {
      attempts.push({ provider: id, ok: false, latencyMs: Date.now() - t0, error: err?.message || String(err) });
    }
  }
  return {
    ok: false,
    query: q,
    error: 'All configured search providers failed or returned no results',
    attempts,
    latencyMs: Date.now() - startedAll
  };
}

export function formatSearchResultsUntrusted(res) {
  const lines = [`Web search for: ${res.query} (source: ${res.source})`];
  for (const item of res.results || []) {
    lines.push(`- ${item.title}\n  ${item.url}\n  ${item.snippet}`.trim());
  }
  return wrapUntrustedData('web_search', { query: res.query, source: res.source }, lines.join('\n'));
}
