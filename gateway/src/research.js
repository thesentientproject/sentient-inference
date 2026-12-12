/**
 * R4 — Deep Research Engine (`POST /v1/research` & MCP `gateway_research`).
 *
 * Plan -> Search (BM25-ranked `webSearch`) -> Bounded Fetch (`extractWebDocument`)
 * -> Optional Gap Follow-up -> Cited Synthesis (`routeChatCompletion`).
 * Designed to stay well within Cloudflare Workers' subrequest budget.
 */

import { webSearch } from './websearch.js';
import { routeChatCompletion } from './router.js';
import { executeStructuredJson } from './structured.js';
import { extractWebDocument } from './agent.js';

function parseExtractedDoc(raw) {
  try {
    const parsed = JSON.parse(String(raw || ''));
    const txt = String(parsed?.text || parsed?.content || parsed?.markdown || '').trim();
    if (!txt || parsed?.error) return null;
    return {
      title: String(parsed?.title || '').trim(),
      url: String(parsed?.url || '').trim(),
      text: txt
    };
  } catch {
    return null;
  }
}

export async function runDeepResearch({
  env,
  ctx,
  question,
  maxRounds = 2,
  sourcesPerRound = 3,
  onProgress = null
}) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) throw new Error('question is required');

  const roundsCap = Math.min(2, Math.max(1, Number(maxRounds) || 2));
  const perRoundCap = Math.min(4, Math.max(1, Number(sourcesPerRound) || 3));
  const startedAt = Date.now();

  // 1. Draft search plan (bounded to 2 queries to preserve Worker subrequest budget)
  const planSchema = {
    type: 'object',
    properties: {
      queries: { type: 'array', items: { type: 'string' } }
    },
    required: ['queries']
  };
  let queries = [cleanQuestion];
  try {
    const planRes = await executeStructuredJson({
      env,
      ctx,
      forcedGroup: 'assistant',
      schema: planSchema,
      payload: {
        model: 'assistant',
        temperature: 0.1,
        max_tokens: 220,
        messages: [
          {
            role: 'system',
            content: 'Generate 2 concise web search queries to investigate the question. Respond with JSON {"queries":["...","..."]}.'
          },
          { role: 'user', content: cleanQuestion }
        ]
      }
    });
    const parsed = planRes.ok ? JSON.parse(planRes.json?.choices?.[0]?.message?.content || '{}') : null;
    if (Array.isArray(parsed?.queries) && parsed.queries.length) {
      queries = parsed.queries.map(q => String(q).trim()).filter(Boolean).slice(0, 2);
    }
  } catch {}

  const seenUrls = new Set();
  const sourceLedger = [];
  const roundsExecuted = [];

  for (let round = 1; round <= roundsCap; round++) {
    const roundQueries = queries.slice(0, 2);
    if (onProgress) await onProgress({ round, stage: 'search', queries: roundQueries });

    const searchBatches = await Promise.all(
      roundQueries.map(q => webSearch(q, { limit: 5 }, env).catch(() => ({ query: q, results: [] })))
    );

    const candidates = [];
    for (const batch of searchBatches) {
      for (const item of batch?.results || []) {
        const u = String(item?.url || '').trim();
        if (!u || seenUrls.has(u)) continue;
        seenUrls.add(u);
        candidates.push({
          title: String(item.title || '').slice(0, 180),
          url: u,
          snippet: String(item.snippet || '').slice(0, 400),
          source: item.source || 'web'
        });
      }
    }

    const toFetch = candidates.slice(0, Math.min(perRoundCap, 2));
    if (onProgress) await onProgress({ round, stage: 'fetch', count: toFetch.length });

    const fetched = await Promise.all(
      toFetch.map(async c => {
        const raw = await extractWebDocument(env, ctx, c.url, 4000).catch(() => null);
        const doc = parseExtractedDoc(raw);
        return {
          ...c,
          title: doc?.title || c.title,
          excerpt: (doc?.text || c.snippet || '').slice(0, 1800),
          fetched: Boolean(doc)
        };
      })
    );

    const snippetExtras = candidates.slice(toFetch.length, perRoundCap).map(c => ({
      ...c,
      excerpt: c.snippet,
      fetched: false
    }));

    for (const entry of [...fetched, ...snippetExtras]) sourceLedger.push(entry);
    roundsExecuted.push({
      round,
      queries: roundQueries,
      candidatesFound: candidates.length,
      fetchedCount: fetched.filter(f => f.fetched).length
    });

    if (round >= roundsCap || sourceLedger.length >= 4) break;
    if (sourceLedger.length >= 2 && fetched.some(f => f.fetched)) break;
    queries = [cleanQuestion];
  }

  // 3. Cited markdown synthesis (single resilient routeChatCompletion call)
  const evidenceBlock = sourceLedger.length
    ? sourceLedger.map((s, i) => `[${i + 1}] ${s.title}\nURL: ${s.url}\nExcerpt: ${s.excerpt}`).join('\n\n')
    : 'No live web sources returned usable text; clearly state what could not be verified from live sources.';

  const synthRes = await routeChatCompletion({
    env,
    ctx,
    forcedGroup: 'assistant',
    payload: {
      model: 'assistant',
      temperature: 0.2,
      max_tokens: 1800,
      messages: [
        {
          role: 'system',
          content: 'You are a Deep Research synthesizer. Ground claims strictly in the provided evidence, cite sources inline as [1], [2], etc., include a concise Executive Summary, Key Findings bullets, and note any gaps.'
        },
        {
          role: 'user',
          content: `Research Question: ${cleanQuestion}\n\nEvidence Ledger:\n${evidenceBlock}`
        }
      ]
    }
  });

  if (!synthRes.ok) {
    return {
      ok: false,
      status: synthRes.status || 503,
      error: synthRes.error || 'Research synthesis failed',
      rounds: roundsExecuted,
      sources: sourceLedger.map(({ title, url, snippet, source, fetched }) => ({ title, url, snippet, source, fetched }))
    };
  }

  const markdownReport = String(synthRes.json?.choices?.[0]?.message?.content || '').trim();
  const findings = markdownReport
    .split('\n')
    .map(l => l.trim())
    .filter(l => /^[-*•]\s+/.test(l))
    .slice(0, 12)
    .map(l => {
      const claim = l.replace(/^[-*•]\s+/, '').trim();
      const refs = [...claim.matchAll(/\[(\d+)\]/g)]
        .map(m => sourceLedger[Number(m[1]) - 1]?.url)
        .filter(Boolean);
      return { claim, citations: [...new Set(refs)] };
    });

  return {
    ok: true,
    question: cleanQuestion,
    durationMs: Date.now() - startedAt,
    provider: synthRes.provider,
    model: synthRes.model,
    rounds: roundsExecuted,
    summary: markdownReport.split('\n\n')[0]?.slice(0, 600) || markdownReport.slice(0, 600),
    findings,
    markdownReport,
    sources: sourceLedger.map(({ title, url, snippet, source, fetched }) => ({ title, url, snippet, source, fetched }))
  };
}
