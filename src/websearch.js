// Free, keyless web search for the gateway MCP `websearch` tool.
//
// The hosted `websearch` harness tool can return HTTP 402 when its paid
// search integration is unavailable. This module provides a working
// in-server alternative that needs no API key and no paid provider:
//   • GitHub repository search via the public REST API
//   • DuckDuckGo instant-answer JSON
//   • DuckDuckGo HTML-lite fallback (best-effort scraping)
//   • Microsoft Bing: keyless HTML result extraction
//     OR Bing Web Search API v7 when a key is configured
//     (env.BING_SEARCH_API_KEY / env.BING_API_KEY; Ocp-Apim-Subscription-Key).
//   • SearXNG metasearch: GET <SEARXNG_URL>/search?q=…&format=json; no key needed,
//     but the instance must enable JSON output. Set env.SEARXNG_URL / env.SEARXNG_BASE_URL
//     (or `searxngUrl`); otherwise `searxng` returns [] and other backends fill in.
// Results are normalized to { title, url, snippet, source }.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 SentientGateway/1.0';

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

// DuckDuckGo HTML-lite scraping fallback. Best effort; returns [] if blocked.
async function ddgHtmlSearch(query, limit) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const html = await fetchText(url);
  if (!html) return [];
  const results = [];
  // <a class="result__a" href="URL">TITLE</a> ... <a class="result__snippet"...>SNIPPET</a>
  const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && results.length < limit) {
    let link = decodeEntities(m[1]);
    // DuckDuckGo wraps target in /l/?uddg=...
    const ud = link.match(/[?&]uddg=([^&]+)/);
    if (ud) { try { link = decodeURIComponent(ud[1]); } catch {} }
    if (link.startsWith('//')) link = 'https:' + link;
    const title = stripTags(m[2]).slice(0, 200);
    if (link && title) results.push({ title, url: link, snippet: '', source: 'duckduckgo' });
  }
  // attach snippets
  const snipRe = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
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

async function trySearxngInstance(base, query, limit) {
  const b = String(base || '').trim().replace(/\/+$/, '');
  if (!b) return [];
  const url = `${b}/search?q=${encodeURIComponent(query)}&format=json&categories=general&safesearch=0&language=en`;
  let j = null;
  try { j = await fetchJson(url, 9000, { 'Accept': 'application/json' }); } catch { j = null; }
  const items = Array.isArray(j?.results) ? j.results : [];
  return items.map(r => ({
    title: stripTags(r.title || r.pretty_url || r.url || '').slice(0, 200),
    url: r.url || r.link || '',
    snippet: stripTags(r.content || r.snippet || r.abstract || '').slice(0, 300),
    source: 'searxng',
    instance: b
  })).filter(r => r.url).slice(0, limit);
}

// SearXNG metasearch with instance failover. SearXNG is self-hostable; no API
// key, but the instance must allow `format=json`. `baseUrl` (env.SEARXNG_URL /
// env.SEARXNG_BASE_URL / `searxngUrl`) is tried first; on failure OR empty
// results, new instances are discovered from https://searx.space
// (data/instances.json) and tried in turn. `maxInstances` bounds fan-out.
async function searxngSearch(query, limit, baseUrl, { maxInstances = 5, instanceListUrl = SEARX_SPACE_INSTANCES_URL } = {}) {
  const configured = String(baseUrl || '').trim().replace(/\/+$/, '');
  const tried = new Set();
  const bases = [];
  if (configured) bases.push(configured);
  // Discover candidate instances from https://searx.space (works if none configured too).
  const discovered = await discoverSearxngInstances(maxInstances + 4, instanceListUrl).catch(() => []);
  for (const b of discovered) bases.push(b);
  for (const base of bases) {
    const key = base.toLowerCase();
    if (tried.has(key)) continue;
    tried.add(key);
    let results = [];
    try { results = await trySearxngInstance(base, query, limit); } catch { results = []; }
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
    results.push({ title, url, snippet, source: 'bing' });
  }
  return results;
}

// Microsoft Bing. If `apiKey` is present use Bing Web Search API v7
// (`Ocp-Apim-Subscription-Key`); otherwise use keyless Bing HTML search.
async function bingSearch(query, limit, apiKey) {
  // 1) Official Bing Web Search API v7 (requires Microsoft key; no paid fallback assumed).
  if (apiKey) {
    const url = `https://api.bing.microsoft.com/v7.0/search?q=${encodeURIComponent(query)}&count=${limit}&mkt=en-US&responseFilter=Webpages&safeSearch=Off`;
    const j = await fetchJson(url, 9000, { 'Ocp-Apim-Subscription-Key': apiKey });
    const pages = Array.isArray(j?.webPages?.value) ? j.webPages.value : [];
    return pages.map(p => ({
      title: (p.name || '').slice(0, 200),
      url: p.url || '',
      snippet: stripTags(p.snippet || p.description || '').slice(0, 300),
      source: 'bing'
    })).filter(r => r.url);
  }

  // 2) Keyless Bing HTML search.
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

// Main entry. `sources` can restrict backends; default runs all in parallel.
// `bingApiKey` (or env.BING_SEARCH_API_KEY / env.BING_API_KEY) enables Bing API v7;
// otherwise `bing` uses keyless Bing HTML result extraction.
export async function webSearch(query, { limit = 8, sources = ['searxng', 'github', 'duckduckgo', 'bing'], bingApiKey = null, searxngUrl = null } = {}, env = null) {
  const q = String(query || '').trim();
  if (!q) return { query: q, results: [], sourcesTried: [], note: 'empty query' };
  const lim = Math.max(1, Math.min(20, Number(limit) || 8));
  const wantGh = sources.includes('github');
  const wantDdg = sources.includes('duckduckgo');
  const wantBing = sources.includes('bing');
  const wantSearxng = sources.includes('searxng');
  const bingKey = bingApiKey || env?.BING_SEARCH_API_KEY || env?.BING_API_KEY || null;
  const searxBase = searxngUrl || env?.SEARXNG_URL || env?.SEARXNG_BASE_URL || null;
  const tasks = [];
  if (wantGh) tasks.push(githubRepoSearch(q, lim).catch(() => []));
  if (wantDdg) {
    tasks.push(ddgInstantAnswer(q).catch(() => []));
    tasks.push(ddgHtmlSearch(q, lim).catch(() => []));
  }
  if (wantBing) tasks.push(bingSearch(q, lim, bingKey).catch(() => []));
  if (wantSearxng) tasks.push(searxngSearch(q, lim, searxBase).catch(() => []));
  const settled = await Promise.allSettled(tasks);
  let results = [];
  for (const s of settled) if (s.status === 'fulfilled') results.push(...s.value);
  results = dedupe(results).slice(0, lim);
  return {
    query: q,
    results,
    sourcesTried: [...(wantGh ? ['github'] : []), ...(wantDdg ? ['duckduckgo'] : []), ...(wantBing ? ['bing'] : []), ...(wantSearxng ? ['searxng'] : [])],
    count: results.length
  };
}
