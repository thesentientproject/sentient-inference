export interface WebSearchHit {
  title: string;
  url: string;
  snippet: string;
  source: string;
}

const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36 SentinelAI/1.0";

function stripHtml(html: string): string {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchWithTimeout(url: string, timeoutMs = 8000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: { "User-Agent": UA, Accept: "text/html,application/json,application/xml;q=0.9,*/*;q=0.8" },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function searchDuckDuckGoHtml(query: string, limit = 6): Promise<WebSearchHit[]> {
  try {
    const res = await fetchWithTimeout(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, 8500);
    if (!res.ok) return [];
    const html = await res.text();
    const out: WebSearchHit[] = [];
    const linkRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snipRe = /<(?:a|div)[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi;
    const snips: string[] = [];
    let sm: RegExpExecArray | null;
    while ((sm = snipRe.exec(html)) !== null) {
      snips.push(stripHtml(sm[1]).slice(0, 260));
    }
    let m: RegExpExecArray | null;
    let idx = 0;
    while ((m = linkRe.exec(html)) !== null && out.length < limit) {
      let href = m[1];
      if (href.includes("uddg=")) {
        try {
          const parsed = new URL(href.startsWith("//") ? `https:${href}` : href);
          href = decodeURIComponent(parsed.searchParams.get("uddg") || href);
        } catch {}
      }
      const title = stripHtml(m[2]).slice(0, 140);
      if (href.startsWith("http") && title) {
        out.push({ title, url: href, snippet: snips[idx] || "", source: "duckduckgo" });
      }
      idx++;
    }
    return out;
  } catch {
    return [];
  }
}

async function searchWikipedia(query: string, limit = 4): Promise<WebSearchHit[]> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${limit}&format=json`;
    const res = await fetchWithTimeout(url, 6500);
    if (!res.ok) return [];
    const j = (await res.json()) as { query?: { search?: Array<{ title: string; snippet: string }> } };
    return (j?.query?.search || []).map((it) => ({
      title: it.title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(it.title.replace(/\s+/g, "_"))}`,
      snippet: stripHtml(it.snippet).slice(0, 260),
      source: "wikipedia",
    }));
  } catch {
    return [];
  }
}

async function searchGitHubRepos(query: string, limit = 4): Promise<WebSearchHit[]> {
  try {
    const res = await fetchWithTimeout(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=${limit}&sort=stars`,
      7500,
    );
    if (!res.ok) return [];
    const j = (await res.json()) as { items?: Array<{ full_name: string; html_url: string; description?: string; stargazers_count?: number }> };
    return (j?.items || []).map((r) => ({
      title: `${r.full_name} (★${r.stargazers_count ?? 0})`,
      url: r.html_url,
      snippet: (r.description || "").slice(0, 240),
      source: "github",
    }));
  } catch {
    return [];
  }
}

async function searchArxiv(query: string, limit = 4): Promise<WebSearchHit[]> {
  try {
    const res = await fetchWithTimeout(
      `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=${limit}`,
      8000,
    );
    if (!res.ok) return [];
    const xml = await res.text();
    const out: WebSearchHit[] = [];
    const entryRe = /<entry>([\s\S]*?)<\/entry>/gi;
    let m: RegExpExecArray | null;
    while ((m = entryRe.exec(xml)) !== null && out.length < limit) {
      const e = m[1];
      const title = stripHtml((e.match(/<title>([\s\S]*?)<\/title>/i)?.[1]) || "");
      const id = stripHtml((e.match(/<id>([\s\S]*?)<\/id>/i)?.[1]) || "");
      const summary = stripHtml((e.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1]) || "").slice(0, 260);
      if (title && id) out.push({ title, url: id, snippet: summary, source: "arxiv" });
    }
    return out;
  } catch {
    return [];
  }
}

/** Keyless in-app websearch across DuckDuckGo, Wikipedia, GitHub, and arXiv. */
export async function inbuiltWebSearch(query: string): Promise<WebSearchHit[]> {
  const clean = query.trim();
  if (!clean) return [];
  const wantsRepo = /\b(github|repo|library|sdk|package|framework|open source)\b/i.test(clean);
  const wantsPaper = /\b(arxiv|paper|research|benchmark|llm|agent)\b/i.test(clean);

  const tasks: Array<Promise<WebSearchHit[]>> = [
    searchDuckDuckGoHtml(clean, 6),
    searchWikipedia(clean, 3),
  ];
  if (wantsRepo) tasks.push(searchGitHubRepos(clean, 4));
  if (wantsPaper) tasks.push(searchArxiv(clean, 4));

  const batches = await Promise.all(tasks);
  const seen = new Set<string>();
  const merged: WebSearchHit[] = [];
  for (const batch of batches) {
    for (const hit of batch) {
      if (!seen.has(hit.url)) {
        seen.add(hit.url);
        merged.push(hit);
      }
    }
  }
  return merged.slice(0, 12);
}

/** Fetch and extract clean text/JSON directly from any public URL. */
export async function inbuiltFetchUrl(url: string, maxChars = 9000): Promise<{ url: string; status: number; contentType: string; text: string }> {
  const clean = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
  const res = await fetchWithTimeout(clean, 12000);
  const contentType = res.headers.get("content-type") || "text/plain";
  const raw = await res.text();
  const text = contentType.includes("html") ? stripHtml(raw) : raw;
  return { url: res.url || clean, status: res.status, contentType, text: text.slice(0, maxChars) };
}
