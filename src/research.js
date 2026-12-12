/**
 * R4 — Deep Research Engine (`POST /v1/research` & MCP `gateway_research`).
 *
 * Plan -> Search (BM25-ranked `webSearch`) -> Fetch (`extractWebDocument`)
 * -> Optional Gap Follow-up -> Cited Structured Synthesis (`executeStructuredJson`).
 */

import { webSearch } from './websearch.js';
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
  sourcesPerRound = 4,
  onProgress = null
}) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) throw new Error('question is required');

  const roundsCap = Math.min(3, Math.max(1, Number(maxRounds) || 2));
  const perRoundCap = Math.min(6, Math.max(2, Number(sourcesPerRound) || 4));
  const startedAt = Date.now();

  // 1. Draft search plan
  const planSchema = {
    type: 'object',
    properties: {
      queries: { type: 'array', items: { type: 'string' } },
      focus: { type: 'string' }
    },
    required: ['queries']
  };
  let queries = [cleanQuestion];
  try {
    const planRes = await executeStructuredJson({
      env,
      ctx,
      forcedGroup: 'agent',
      schema: planSchema,
      payload: {
        model: 'agent',
        temperature: 0.1,
        max_tokens: 400,
        messages: [
          {
            role: 'system',
            content: 'Generate 2 to 3 crisp, complementary web search queries to investigate the user question thoroughly. Respond with JSON {"queries":[...], "focus":"..."}.'
          },
          { role: 'user', content: cleanQuestion }
        ]
      }
    });
    const parsed = planRes.ok ? JSON.parse(planRes.json?.choices?.[0]?.message?.content || '{}') : null;
    if (Array.isArray(parsed?.queries) && parsed.queries.length) {
      queries = parsed.queries.map(q => String(q).trim()).filter(Boolean).slice(0, 3);
    }
  } catch {}

  const seenUrls = new Set();
  const sourceLedger = [];
  const roundsExecuted = [];

  for (let round = 1; round <= roundsCap; round++) {
    const roundQueries = round === 1 ? queries : queries.slice(0, 2);
    if (onProgress) await onProgress({ round, stage: 'search', queries: roundQueries });

    const searchBatches = await Promise.all(
      roundQueries.map(q => webSearch(q, { limit: 6 }, env).catch(() => ({ query: q, results: [] })))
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

    const toFetch = candidates.slice(0, perRoundCap);
    if (onProgress) await onProgress({ round, stage: 'fetch', count: toFetch.length });

    const fetched = await Promise.all(
      toFetch.map(async c => {
        const raw = await extractWebDocument(env, ctx, c.url, 5000).catch(() => null);
        const doc = parseExtractedDoc(raw);
        return {
          ...c,
          title: doc?.title || c.title,
          excerpt: (doc?.text || c.snippet || '').slice(0, 2200),
          fetched: Boolean(doc)
        };
      })
    );

    for (const entry of fetched) sourceLedger.push(entry);
    roundsExecuted.push({ round, queries: roundQueries, candidatesFound: candidates.length, fetchedCount: fetched.filter(f => f.fetched).length });

    if (round >= roundsCap || sourceLedger.length >= 6) break;

    // Ask if there are critical gaps that warrant a follow-up round
    try {
      const gapSchema = {
        type: 'object',
        properties: {
          sufficient: { type: 'boolean' },
          followUpQueries: { type: 'array', items: { type: 'string' } }
        },
        required: ['sufficient']
      };
      const gapRes = await executeStructuredJson({
        env,
        ctx,
        forcedGroup: 'text',
        schema: gapSchema,
        payload: {
          model: 'text',
          temperature: 0.1,
          max_tokens: 250,
          messages: [
            { role: 'system', content: 'Assess whether the gathered sources are sufficient to answer the question accurately. If not, provide 1-2 followUpQueries.' },
            {
              role: 'user',
              content: `Question: ${cleanQuestion}\n\nSources:\n${sourceLedger.map((s, i) => `[${i + 1}] ${s.title} (${s.url})\n${s.excerpt.slice(0, 500)}`).join('\n\n')}`
            }
          ]
        }
      });
      const gp = gapRes.ok ? JSON.parse(gapRes.json?.choices?.[0]?.message?.content || '{}') : null;
      if (gp?.sufficient || !Array.isArray(gp?.followUpQueries) || !gp.followUpQueries.length) break;
      queries = gp.followUpQueries.map(q => String(q).trim()).filter(Boolean).slice(0, 2);
    } catch {
      break;
    }
  }

  // 3. Cited synthesis
  const reportSchema = {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      findings: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            claim: { type: 'string' },
            citations: { type: 'array', items: { type: 'string' } }
          },
          required: ['claim', 'citations']
        }
      },
      limitations: { type: 'string' },
      markdownReport: { type: 'string' }
    },
    required: ['summary', 'findings', 'markdownReport']
  };

  const evidenceBlock = sourceLedger.length
    ? sourceLedger.map((s, i) => `[${i + 1}] ${s.title}\nURL: ${s.url}\nExcerpt: ${s.excerpt}`).join('\n\n')
    : 'No live web sources returned usable text.';

  const synthRes = await executeStructuredJson({
    env,
    ctx,
    forcedGroup: 'agent',
    schema: reportSchema,
    payload: {
      model: 'agent',
      temperature: 0.2,
      max_tokens: 2400,
      messages: [
        {
          role: 'system',
          content: 'You are a rigorous Deep Research synthesizer. Ground every claim strictly in the provided source excerpts, cite source URLs in findings and markdownReport, and explicitly note gaps if evidence is incomplete.'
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

  let report = {};
  try { report = JSON.parse(synthRes.json?.choices?.[0]?.message?.content || '{}'); } catch {}

  return {
    ok: true,
    question: cleanQuestion,
    durationMs: Date.now() - startedAt,
    provider: synthRes.provider,
    model: synthRes.model,
    rounds: roundsExecuted,
    summary: report.summary || '',
    findings: Array.isArray(report.findings) ? report.findings : [],
    limitations: report.limitations || '',
    markdownReport: report.markdownReport || report.summary || '',
    sources: sourceLedger.map(({ title, url, snippet, source, fetched }) => ({ title, url, snippet, source, fetched }))
  };
}
