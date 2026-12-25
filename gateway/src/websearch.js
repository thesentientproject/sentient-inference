// Free, keyless web search for the gateway MCP `websearch` tool.
//
// The hosted `websearch` harness tool can return HTTP 402 when its paid
// search integration is unavailable. This module provides a working
// in-server alternative that needs no API key and no paid provider:
//   • GitHub repository search via the public REST API
//   • DuckDuckGo instant-answer JSON
//   • DuckDuckGo Lite fallback (best-effort scraping)
//   • Microsoft Bing: keyless HTML result extraction only.
//   • SearXNG metasearch: GET <SEARXNG_URL>/search?q=…&format=json; no key needed,
//     but the instance must enable JSON output. Set env.SEARXNG_URL / env.SEARXNG_BASE_URL
//     (or `searxngUrl`); otherwise `searxng` returns [] and other backends fill in.
// Results are normalized to { title, url, snippet, source }.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 SentientGateway/1.0';

const FRESHNESS_VALUES = ['day', 'week', 'month', 'year'];
const FRESHNESS_DAYS = { day: 1, week: 7, month: 31, year: 366 };
const FRESHNESS_TTL_MS = { day: 30_000, week: 120_000, month: 300_000, year: 300_000 };
const DEFAULT_SEARCH_TTL_MS = 20 * 60_000;
const MAX_SEARCH_CACHE_ENTRIES = 100;
const searchCache = new Map();

export function clearSearchCache() {
  searchCache.clear();
}

export function normalizeFreshness(value) {
  const v = String(value || '').trim().toLowerCase();
  const map = { d: 'day', day: 'day', w: 'week', week: 'week', m: 'month', month: 'month', y: 'year', year: 'year' };
  return map[v] || null;
}

// Only infer freshness for explicitly time-bound phrasing so lookups like
// "current president" don't get filtered out by an old election page.
export function inferFreshness(query) {
  const q = String(query || '').toLowerCase();
  if (/\b(breaking|just now|right now|live updates?|today'?s news|news today|latest news|headlines?)\b/.test(q)) return 'day';
  if (/\b(this week|past week|recently)\b/.test(q)) return 'week';
  return null;
}

function parseRelativeDate(value) {
  const m = String(value || '').match(/(\d+)\s*(minute|hour|day|week|month|year)s?\s*ago/i);
  if (!m) return null;
  const unitMs = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000, month: 2_592_000_000, year: 31_536_000_000 };
  const t = Date.now() - Number(m[1]) * unitMs[m[2].toLowerCase()];
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function normalizePublishedAt(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;
  const rel = parseRelativeDate(s);
  if (rel) return rel;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function dateBounds(results) {
  const times = (results || [])
    .map(r => Date.parse(r?.publishedAt || ''))
    .filter(Number.isFinite);
  if (!times.length) return { latestPublishedAt: null, oldestPublishedAt: null };
  return {
    latestPublishedAt: new Date(Math.max(...times)).toISOString(),
    oldestPublishedAt: new Date(Math.min(...times)).toISOString()
  };
}

// Drop results that are provably older than the requested window. Results
// without a publication date are kept (unknown), but dated stale pages go.
export function filterByFreshness(results, freshness) {
  const days = FRESHNESS_DAYS[freshness];
  if (!days) return results || [];
  const cutoff = Date.now() - days * 86_400_000;
  const futureSlack = Date.now() + 86_400_000;
  return (results || []).filter(r => {
    const t = Date.parse(r?.publishedAt || '');
    if (!Number.isFinite(t)) return true;
    return t >= cutoff && t <= futureSlack;
  });
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(s) {
  return decodeEntities(String(s || '').replace(/<[^>]*>/g, ' '));
}

async function fetchText(url, timeoutMs = 9000, headers = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': '*/*', ...headers }, signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.text();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function fetchJson(url, timeoutMs = 9000, headers = {}) {
  const txt = await fetchText(url, timeoutMs, headers);
  if (!txt) return null;
  try { return JSON.parse(txt); } catch { return null; }
}

async function postJson(url, body, timeoutMs = 9000, headers = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json', 'Accept': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

// First non-empty env key across the common names people use for each provider.
function searchApiKeys(env) {
  const pick = (...names) => {
    for (const name of names) {
      const v = String(env?.[name] || '').trim();
      if (v) return v;
    }
    return '';
  };
  return {
    brave: pick('BRAVE_SEARCH_API_KEY', 'BRAVE_API_KEY', 'BRAVE_KEY'),
    tavily: pick('TAVILY_API_KEY', 'TAVILY_KEY'),
    serper: pick('SERPER_API_KEY', 'SERPER_KEY'),
    exa: pick('EXA_API_KEY', 'EXA_KEY')
  };
}

function freshnessParam(freshness) {
  return freshness ? { day: 'pd', week: 'pw', month: 'pm', year: 'py' }[freshness] || '' : '';
}

function ageFromPublishedAt(publishedAt) {
  const t = Date.parse(publishedAt || '');
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.round((Date.now() - t) / 86_400_000));
}

// Brave Search API (free tier key required). Native freshness filter + page_age.
async function braveSearch(query, limit, { freshness = null, news = false, key = '' } = {}) {
  if (!key) return [];
  const params = new URLSearchParams({ q: query, count: String(limit) });
  const fr = freshnessParam(freshness);
  if (fr) params.set('freshness', fr);
  if (news) params.set('search_lang', 'en');
  const url = `https://api.search.brave.com/res/v1/web/search?${params}`;
  const j = await fetchJson(url, 9000, { 'Accept': 'application/json', 'X-Subscription-Token': key });
  const items = Array.isArray(j?.web?.results) ? j.web.results : [];
  return items.map(r => {
    const publishedAt = normalizePublishedAt(r.page_age || r.age);
    return {
      title: stripTags(r.title || '').slice(0, 200),
      url: r.url || '',
      snippet: stripTags(r.description || '').slice(0, 400),
      source: 'brave',
      ...(publishedAt ? { publishedAt } : {})
    };
  }).filter(r => r.url && r.title);
}

// Tavily Search API (free tier key required). Supports topic=news + days.
async function tavilySearch(query, limit, { freshness = null, news = false, key = '' } = {}) {
  if (!key) return [];
  const body = {
    api_key: key,
    query,
    max_results: limit,
    search_depth: 'basic',
    topic: news ? 'news' : 'general'
  };
  if (freshness && FRESHNESS_DAYS[freshness]) body.days = FRESHNESS_DAYS[freshness];
  const j = await postJson('https://api.tavily.com/search', body, 9000, { Authorization: `Bearer ${key}` });
  const items = Array.isArray(j?.results) ? j.results : [];
  return items.map(r => {
    const publishedAt = normalizePublishedAt(r.published_date || r.publishedAt);
    return {
      title: stripTags(r.title || '').slice(0, 200),
      url: r.url || '',
      snippet: stripTags(r.content || r.snippet || '').slice(0, 400),
      source: 'tavily',
      ...(publishedAt ? { publishedAt } : {})
    };
  }).filter(r => r.url && r.title);
}

// Serper.dev Google results (free tier key required). Supports tbs=qdr:* + news endpoint.
async function serperSearch(query, limit, { freshness = null, news = false, key = '' } = {}) {
  if (!key) return [];
  const qdr = freshness ? { day: 'd', week: 'w', month: 'm', year: 'y' }[freshness] : '';
  const body = { q: query, num: limit, ...(qdr ? { tbs: `qdr:${qdr}` } : {}) };
  const j = await postJson(news ? 'https://google.serper.dev/news' : 'https://google.serper.dev/search', body, 9000, { 'X-API-KEY': key });
  const items = Array.isArray(j?.news) ? j.news : (Array.isArray(j?.organic) ? j.organic : []);
  return items.map(r => {
    const publishedAt = normalizePublishedAt(r.date || r.publishedAt);
    return {
      title: stripTags(r.title || '').slice(0, 200),
      url: r.link || r.url || '',
      snippet: stripTags(r.snippet || '').slice(0, 400),
      source: 'serper',
      ...(publishedAt ? { publishedAt } : {})
    };
  }).filter(r => r.url && r.title);
}

// Exa semantic search API (free tier key required). Recency via startPublishedDate.
async function exaSearch(query, limit, { freshness = null, news = false, key = '' } = {}) {
  if (!key) return [];
  const body = { query, numResults: limit, type: 'auto', contents: { text: { maxCharacters: 400 } } };
  if (freshness && FRESHNESS_DAYS[freshness]) {
    body.startPublishedDate = new Date(Date.now() - FRESHNESS_DAYS[freshness] * 86_400_000).toISOString();
  }
  if (news) body.category = 'news';
  const j = await postJson('https://api.exa.ai/search', body, 9000, { 'x-api-key': key });
  const items = Array.isArray(j?.results) ? j.results : [];
  return items.map(r => {
    const publishedAt = normalizePublishedAt(r.publishedDate || r.published_date);
    return {
      title: stripTags(r.title || '').slice(0, 200),
      url: r.url || '',
      snippet: stripTags(r.text || r.snippet || '').slice(0, 400),
      source: 'exa',
      ...(publishedAt ? { publishedAt } : {})
    };
  }).filter(r => r.url && r.title);
}

// GitHub repository search — public, no key required (rate-limited but works).
async function githubRepoSearch(query, limit) {
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=${limit}&sort=stars&order=desc`;
  const j = await fetchJson(url);
  const items = Array.isArray(j?.items) ? j.items : [];
  return items.map(it => ({
    title: it.full_name || it.name || '',
    url: it.html_url || '',
    snippet: (it.description || '').slice(0, 300),
    source: 'github'
  })).filter(r => r.url);
}

// DuckDuckGo instant-answer JSON (no key).
async function ddgInstantAnswer(query) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1&no_redirect=1`;
  const j = await fetchJson(url);
  if (!j) return [];
  const out = [];
  const heading = j.Heading || query;
  if (j.AbstractURL && (j.AbstractText || j.Abstract)) {
    out.push({ title: heading, url: j.AbstractURL, snippet: stripTags(j.AbstractText || j.Abstract).slice(0, 300), source: 'duckduckgo' });
  }
  const topics = [];
  const collect = (arr) => { for (const t of arr || []) { if (t?.Topics) collect(t.Topics); else topics.push(t); } };
  collect(j.RelatedTopics);
  for (const t of topics.slice(0, 8)) {
    const url = t?.FirstURL || '';
    const snippet = stripTags(t?.Text || '').slice(0, 300);
    const title = (snippet.split(/\s[-–—]\s/)[0] || heading).slice(0, 120);
    if (url) out.push({ title, url, snippet, source: 'duckduckgo' });
  }
  return out;
}

// DuckDuckGo Lite scraping fallback. Best effort; returns [] if blocked.
async function ddgHtmlSearch(query, limit) {
  const url = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
  const html = await fetchText(url, 9000, { 'User-Agent': 'Mozilla/5.0', 'Accept': 'text/html,application/xhtml+xml' });
  if (!html) return [];
  const results = [];
  // Lite uses `<a class="result-link"...>` plus `<td class="result-snippet">`.
  const re = /<a[^>]+class=(?:"[^"]*\bresult-link\b[^"]*"|'[^']*\bresult-link\b[^']*')[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && results.length < limit) {
    const tag = m[0].match(/<a[^>]*>/i)?.[0] || '';
    let link = decodeEntities(tag.match(/href=["']([^"']+)["']/i)?.[1] || '');
    // DuckDuckGo wraps target in /l/?uddg=...
    const ud = link.match(/[?&]uddg=([^&]+)/);
    if (ud) { try { link = decodeURIComponent(ud[1]); } catch {} }
    if (link.startsWith('//')) link = 'https:' + link;
    const title = stripTags(m[1]).slice(0, 200);
    if (/^https?:\/\//i.test(link) && title) results.push({ title, url: link, snippet: '', source: 'duckduckgo' });
  }
  // attach snippets
  const snipRe = /class=(?:"[^"]*\bresult-snippet\b[^"]*"|'[^']*\bresult-snippet\b[^']*')[^>]*>([\s\S]*?)<\/td>/gi;
  const snips = [];
  let s;
  while ((s = snipRe.exec(html))) snips.push(stripTags(s[1]).slice(0, 300));
  results.forEach((r, i) => { if (snips[i]) r.snippet = snips[i]; });
  return results;
}

const SEARX_SPACE_INSTANCES_URL = 'https://searx.space/data/instances.json';

// Discover live SearXNG instances from https://searx.space (its data feed is
// https://searx.space/data/instances.json). Filters to online HTTPS "normal"
// instances with working search; best first. Used when the configured instance
// fails or none is configured. No key.
async function discoverSearxngInstances(limit = 12, instanceListUrl = SEARX_SPACE_INSTANCES_URL) {
  const j = await fetchJson(instanceListUrl, 9000, { 'Accept': 'application/json' });
  const instances = j?.instances;
  let entries = [];
  if (instances && typeof instances === 'object') entries = Object.entries(instances);
  else if (Array.isArray(instances)) entries = instances.map(u => [typeof u === 'string' ? u : u?.url, u]);
  const out = [];
  for (const [url, meta] of entries) {
    const base = String(url || '').trim().replace(/\/+$/, '');
    if (!base || !base.startsWith('https://') || base.endsWith('.onion')) continue;
    if (meta && typeof meta === 'object') {
      if (meta.main === false) continue;
      if (meta.network_type && meta.network_type !== 'normal') continue;
      if (meta.http && typeof meta.http.status_code === 'number' && meta.http.status_code !== 200) continue;
      if (meta.error) continue;
      const search = meta.timing?.search || {};
      // Prefer instances with working engines; don't hard-require in case schema differs.
      if (typeof search.working_engines === 'number' && search.working_engines < 1 && (search.success_percentage ?? 0) < 1) continue;
    }
    out.push({ base, score: Number(meta?.timing?.search?.success_percentage ?? meta?.timing?.search?.all?.value ?? 0) || 0 });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit).map(o => o.base);
}

async function trySearxngInstance(base, query, limit, { news = false, freshness = null } = {}) {
  const b = String(base || '').trim().replace(/\/+$/, '');
  if (!b) return [];
  const params = new URLSearchParams({
    q: query,
    format: 'json',
    categories: news ? 'news' : 'general',
    safesearch: '0',
    language: 'en'
  });
  if (freshness) params.set('time_range', freshness);
  const url = `${b}/search?${params}`;
  let j = null;
  try { j = await fetchJson(url, 9000, { 'Accept': 'application/json' }); } catch { j = null; }
  const items = Array.isArray(j?.results) ? j.results : [];
  return items.map(r => {
    const publishedAt = normalizePublishedAt(r.publishedDate || r.pubdate || r.published_at);
    return {
      title: stripTags(r.title || r.pretty_url || r.url || '').slice(0, 200),
      url: r.url || r.link || '',
      snippet: stripTags(r.content || r.snippet || r.abstract || '').slice(0, 300),
      source: 'searxng',
      instance: b,
      ...(publishedAt ? { publishedAt } : {})
    };
  }).filter(r => r.url).slice(0, limit);
}

// SearXNG metasearch with instance failover. SearXNG is self-hostable; no API
// key, but the instance must allow `format=json`. `baseUrl` (env.SEARXNG_URL /
// env.SEARXNG_BASE_URL / `searxngUrl`) is tried first; on failure OR empty
// results, new instances are discovered from https://searx.space
// (data/instances.json) and tried in turn. `maxInstances` bounds fan-out.
async function searxngSearch(query, limit, baseUrl, { maxInstances = 2, instanceListUrl = SEARX_SPACE_INSTANCES_URL, news = false, freshness = null } = {}) {
  const configured = String(baseUrl || '').trim().replace(/\/+$/, '');
  const tried = new Set();
  const bases = [];
  if (configured) bases.push(configured);
  // Discover candidate instances from https://searx.space (works if none configured too).
  const discovered = await discoverSearxngInstances(maxInstances + 2, instanceListUrl).catch(() => []);
  for (const b of discovered) bases.push(b);
  for (const base of bases) {
    const key = base.toLowerCase();
    if (tried.has(key)) continue;
    tried.add(key);
    let results = [];
    try { results = await trySearxngInstance(base, query, limit, { news, freshness }); } catch { results = []; }
    if (results.length) return results;
    if (tried.size >= maxInstances + (configured ? 1 : 0)) break;
  }
  return [];
}

// Bing wraps result targets in /ck/a?...&u=a1<base64url-target>. Unwrap those
// links so callers receive the actual source URL rather than a tracking URL.
function decodeBingRedirect(rawLink) {
  const link = decodeEntities(rawLink || '');
  try {
    const u = new URL(link, 'https://www.bing.com');
    const packed = u.searchParams.get('u');
    if (!packed) return link;
    let b64 = packed.startsWith('a1') ? packed.slice(2) : packed;
    b64 = b64.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    return atob(b64) || link;
  } catch {
    return link;
  }
}

// Keyless Bing HTML search. The RSS endpoint can return unrelated results for
// otherwise valid queries; normal result blocks are `<li class="b_algo">`.
async function bingHtmlSearch(query, limit) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en-US&safesearch=Strict`;
  const html = await fetchText(url, 9000, { 'Accept': 'text/html,application/xhtml+xml' });
  if (!html) return [];
  const results = [];
  const itemRe = /<li[^>]+class="[^"]*\bb_algo\b[^"]*"[\s\S]*?<\/li>/gi;
  let item;
  while ((item = itemRe.exec(html)) && results.length < limit) {
    const block = item[0];
    const h2 = block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/h2>/i);
    if (!h2) continue;
    const title = stripTags(h2[2]).slice(0, 200);
    const url = decodeBingRedirect(h2[1]);
    if (!title || !/^https?:\/\//i.test(url)) continue;
    const p = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = stripTags(p?.[1] || '').slice(0, 300);
    const dateMatch = block.match(/class="[^"]*\bnews_dt\b[^"]*"[^>]*>([^<]+)</i);
    const publishedAt = normalizePublishedAt(dateMatch?.[1]);
    results.push({ title, url, snippet, source: 'bing', ...(publishedAt ? { publishedAt } : {}) });
  }
  return results;
}

function extractRssTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  if (!m) return '';
  return decodeEntities(m[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1')).trim();
}

function unwrapBingNewsLink(link) {
  try {
    const u = new URL(link);
    if (u.hostname.endsWith('bing.com')) {
      const target = u.searchParams.get('url');
      if (target && /^https?:\/\//i.test(target)) return target;
    }
  } catch {}
  return link;
}

export function parseBingNewsRss(xml, limit = 8) {
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(String(xml || ''))) && items.length < limit) {
    const block = m[1];
    const title = stripTags(extractRssTag(block, 'title')).slice(0, 200);
    const url = unwrapBingNewsLink(extractRssTag(block, 'link'));
    if (!title || !/^https?:\/\//i.test(url)) continue;
    const snippet = stripTags(extractRssTag(block, 'description')).slice(0, 300);
    const publishedAt = normalizePublishedAt(extractRssTag(block, 'pubDate'));
    items.push({ title, url, snippet, source: 'bing-news', ...(publishedAt ? { publishedAt } : {}) });
  }
  return items;
}

// Keyless dated news feed (RSS), used when a news/freshness request comes in.
async function bingNewsRssSearch(query, limit) {
  const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&setlang=en-US`;
  const xml = await fetchText(url, 9000, { 'Accept': 'application/rss+xml,application/xml,text/xml' });
  if (!xml) return [];
  return parseBingNewsRss(xml, limit);
}

// Microsoft Bing — keyless RSS news for dated queries, HTML extraction otherwise.
async function bingSearch(query, limit, { news = false, freshness = null } = {}) {
  if (news || freshness) {
    const rss = await bingNewsRssSearch(query, limit).catch(() => []);
    if (rss.length) return rss;
  }
  return await bingHtmlSearch(query, limit);
}

function dedupe(results) {
  const seen = new Set();
  const out = [];
  for (const r of results) {
    const key = (r.url || '').replace(/\/+$/, '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

const SEARCH_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how',
  'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was',
  'were', 'what', 'when', 'where', 'which', 'who', 'will', 'with', 'you', 'your'
]);

function queryTerms(query) {
  return [...new Set(String(query || '').toLowerCase().match(/[a-z0-9]+/g) || [])]
    .filter(term => term.length > 2 && !SEARCH_STOP_WORDS.has(term));
}

function termMatches(haystack, term) {
  if (haystack.includes(term)) return true;
  // Light stemming + common senior/video synonyms; no external data needed.
  if (term.endsWith('s') && haystack.includes(term.slice(0, -1))) return true;
  if (term === 'videos' && haystack.includes('video')) return true;
  if (term === 'elders' && /\belders?\b|\belderly\b|\bseniors?\b/.test(haystack)) return true;
  if (term === 'seniors' && /\belders?\b|\belderly\b|\bseniors?\b/.test(haystack)) return true;
  if (term === 'senior' && /\belders?\b|\belderly\b|\bseniors?\b/.test(haystack)) return true;
  return false;
}

export function rankResults(results, query, limit, { freshness = null } = {}) {
  const terms = queryTerms(query);
  if (!terms.length) return results.slice(0, limit);
  const phrase = String(query || '').toLowerCase().replace(/\s+/g, ' ').trim();

  // BM25 (Okapi) component: IDF across the candidate set rewards terms that
  // discriminate between results, TF saturates so keyword stuffing stops
  // helping, and length normalisation stops long pages winning by volume.
  // Title tokens are triple-weighted (BM25F-style field boost). This replaces
  // the old binary term counting, which could not distinguish a doc that
  // mentions a rare term 5 times from one that mentions it once.
  const tokenizeDoc = (t) => String(t || '').toLowerCase().match(/[a-z0-9]+/g) || [];
  const docs = results.map((result) => {
    const titleToks = tokenizeDoc(result.title);
    const all = [...titleToks, ...titleToks, ...titleToks, ...tokenizeDoc(result.snippet), ...tokenizeDoc(result.url)];
    const tf = new Map();
    for (const t of all) tf.set(t, (tf.get(t) || 0) + 1);
    return { tf, len: Math.max(1, all.length) };
  });
  const N = docs.length;
  const avgdl = N ? docs.reduce((s, d) => s + d.len, 0) / N : 1;
  const idf = new Map();
  for (const term of terms) {
    let df = 0;
    for (const d of docs) if (d.tf.has(term)) df++;
    idf.set(term, Math.log(1 + (N - df + 0.5) / (df + 0.5)));
  }
  const bm25Of = (doc) => {
    let s = 0;
    const k1 = 1.5, b = 0.75;
    for (const term of terms) {
      const tf = doc.tf.get(term) || 0;
      if (!tf) continue;
      s += idf.get(term) * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * doc.len / avgdl));
    }
    return s;
  };

  const scored = results.map((result, index) => {
    const title = String(result.title || '').toLowerCase();
    const snippet = String(result.snippet || '').toLowerCase();
    const url = String(result.url || '').toLowerCase();
    const haystack = `${title} ${snippet} ${url}`;
    const phraseMatched = phrase.length > 3 && haystack.includes(phrase);
    let score = phraseMatched ? 5 : 0;
    let matchedTerms = 0;
    for (const term of terms) {
      const inTitle = termMatches(title, term);
      const inSnippet = termMatches(snippet, term);
      const inUrl = termMatches(url, term);
      if (inTitle || inSnippet || inUrl) {
        matchedTerms++;
        score += inTitle ? 4 : inSnippet ? 2 : 1;
      }
    }
    score += bm25Of(docs[index]) * 1.5;
    if (freshness) {
      const published = Date.parse(result.publishedAt || '');
      const days = FRESHNESS_DAYS[freshness];
      if (Number.isFinite(published) && days) {
        const ageDays = Math.max(0, (Date.now() - published) / 86_400_000);
        if (ageDays <= days) score += 2 * (1 - ageDays / days);
      }
    }
    return { result, index, score, matchedTerms, phraseMatched };
  });
  // Do not let unrelated pages from one backend crowd out relevant results.
  // Require two matching query terms when the query has enough useful terms.
  // The escape hatch is for exact-phrase matches only — tying it to the raw
  // score would let BM25-inflated single-term pages through.
  const requiredMatches = terms.length >= 3 ? 2 : 1;
  return scored
    .filter(item => item.matchedTerms >= requiredMatches || (item.phraseMatched && item.matchedTerms > 0))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(item => item.result);
}

const WEBSEARCH_SOURCES = ['brave', 'tavily', 'serper', 'exa', 'searxng', 'github', 'duckduckgo', 'bing'];

function looksLikeCodeQuery(query) {
  return /\b(github|repo|repository|library|sdk|npm|pypi|package|api docs?|source code|framework|cli)\b/i.test(String(query || ''));
}

function defaultSources(env, query) {
  const keys = searchApiKeys(env);
  const out = [];
  for (const source of ['brave', 'tavily', 'serper', 'exa']) if (keys[source]) out.push(source);
  out.push('searxng', 'duckduckgo', 'bing');
  if (looksLikeCodeQuery(query)) out.push('github');
  return out;
}

// Main entry. `sources` can restrict backends; default runs all enabled
// keyless backends plus any keyed backend whose env key is configured.
async function webSearchOnce(query, { limit = 8, sources = null, searxngUrl = null, freshness = null, news = false } = {}, env = null) {
  const q = String(query || '').trim();
  if (!q) return { query: q, results: [], sourcesTried: [], note: 'empty query' };
  const lim = Math.max(1, Math.min(20, Number(limit) || 8));
  const list = Array.isArray(sources) && sources.length ? sources : defaultSources(env, q);
  const keys = searchApiKeys(env);
  const searxBase = searxngUrl || env?.SEARXNG_URL || env?.SEARXNG_BASE_URL || null;
  const tasks = [];
  const tried = [];
  const run = (source, fn) => {
    tried.push(source);
    tasks.push(fn().catch(() => []));
  };
  if (list.includes('brave') && keys.brave) run('brave', () => braveSearch(q, lim, { freshness, news, key: keys.brave }));
  if (list.includes('tavily') && keys.tavily) run('tavily', () => tavilySearch(q, lim, { freshness, news, key: keys.tavily }));
  if (list.includes('serper') && keys.serper) run('serper', () => serperSearch(q, lim, { freshness, news, key: keys.serper }));
  if (list.includes('exa') && keys.exa) run('exa', () => exaSearch(q, lim, { freshness, news, key: keys.exa }));
  if (list.includes('github')) run('github', () => githubRepoSearch(q, lim));
  if (list.includes('duckduckgo')) {
    run('duckduckgo', () => ddgInstantAnswer(q));
    run('duckduckgo', () => ddgHtmlSearch(q, lim));
  }
  if (list.includes('bing')) run('bing', () => bingSearch(q, lim, { news, freshness }));
  if (list.includes('searxng')) run('searxng', () => searxngSearch(q, lim, searxBase, { news, freshness }));
  const settled = await Promise.allSettled(tasks);
  let results = [];
  for (const s of settled) if (s.status === 'fulfilled') results.push(...s.value);
  results = dedupe(results);
  if (freshness) results = filterByFreshness(results, freshness);
  results = rankResults(results, q, lim, { freshness });
  const bounds = dateBounds(results);
  return {
    query: q,
    results,
    sourcesTried: [...new Set(tried)],
    count: results.length,
    freshness,
    news,
    ...bounds,
    retrievedAt: new Date().toISOString()
  };
}

function queryVariants(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const variants = [q];
  const normalized = q
    .replace(/\bUSA\b/gi, 'United States')
    .replace(/\bU\.S\.A\.\b/gi, 'United States')
    .replace(/\bU\.S\.\b/gi, 'United States');
  variants.push(normalized);
  const stripped = q
    .replace(/^(?:who's|who is|whos)\s+/i, '')
    .replace(/\bcurrent\b/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  variants.push(stripped);
  variants.push(`${normalized} ${new Date().getFullYear()}`);
  return [...new Set(variants.filter(Boolean))].slice(0, 3);
}

function searchCacheTtlMs(freshness, news) {
  if (freshness) return FRESHNESS_TTL_MS[freshness] || FRESHNESS_TTL_MS.month;
  return news ? FRESHNESS_TTL_MS.week : DEFAULT_SEARCH_TTL_MS;
}

function readSearchCache(key) {
  const hit = searchCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    searchCache.delete(key);
    return null;
  }
  return hit.value;
}

function writeSearchCache(key, value, ttlMs) {
  if (searchCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
    const oldest = searchCache.keys().next().value;
    if (oldest) searchCache.delete(oldest);
  }
  searchCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

// One backend returning [] or throwing must not prevent other backends/query
// variants. Preserve explicitly restricted `sources`; otherwise use all
// enabled backends. Live/news queries get a short per-isolate cache.
export async function webSearch(query, options = {}, env = null) {
  const originalQuery = String(query || '').trim();
  if (!originalQuery) return { query: originalQuery, results: [], sourcesTried: [], note: 'empty query' };
  const limit = Math.max(1, Math.min(20, Number(options.limit || 8) || 8));
  const newsLike = /\b(news|headlines?|breaking|live updates?|press release)\b/i.test(originalQuery);
  const news = options.news === true || (options.news !== false && newsLike);
  const freshness = normalizeFreshness(options.freshness) || inferFreshness(originalQuery) || (news ? 'week' : null);
  const explicitSources = Array.isArray(options.sources);
  const requestedSources = explicitSources
    ? options.sources.filter(source => WEBSEARCH_SOURCES.includes(source))
    : null;
  if (explicitSources && !requestedSources.length) {
    return { query: originalQuery, results: [], sourcesTried: [], count: 0, freshness, news, retrievedAt: new Date().toISOString() };
  }
  const sources = explicitSources ? requestedSources : defaultSources(env, originalQuery);
  const baseOptions = { ...options, limit, sources, freshness, news };
  const cacheKey = `${originalQuery.toLowerCase()}|${limit}|${sources.join(',')}|${freshness || ''}|${news ? 'n' : ''}`;
  const cached = readSearchCache(cacheKey);
  if (cached) return { ...cached, cached: true };

  const sourcesTried = new Set();
  let lastResult = null;
  const finalize = (out, extra = {}) => {
    const results = out.results.slice(0, limit);
    const value = {
      ...out,
      query: originalQuery,
      results,
      sourcesTried: [...sourcesTried],
      count: results.length,
      retrievedAt: new Date().toISOString(),
      ...dateBounds(results),
      ...extra
    };
    writeSearchCache(cacheKey, value, searchCacheTtlMs(freshness, news));
    return value;
  };

  for (const variant of queryVariants(originalQuery)) {
    let out;
    try { out = await webSearchOnce(variant, baseOptions, env); } catch { out = null; }
    if (out?.sourcesTried) for (const source of out.sourcesTried) sourcesTried.add(source);
    lastResult = out || lastResult;
    if (out?.results?.length) {
      return finalize(out, {
        ...(variant === originalQuery ? {} : { fallbackQuery: variant }),
        fallbackUsed: variant !== originalQuery
      });
    }
  }

  return {
    query: originalQuery,
    results: [],
    sourcesTried: [...sourcesTried],
    count: 0,
    freshness,
    news,
    retrievedAt: new Date().toISOString(),
    latestPublishedAt: null,
    oldestPublishedAt: null,
    note: 'No backend returned relevant results; configure TAVILY_API_KEY / BRAVE_SEARCH_API_KEY / SERPER_API_KEY / EXA_API_KEY or a SearXNG instance with JSON enabled.',
    lastError: lastResult?.error || null
  };
}
