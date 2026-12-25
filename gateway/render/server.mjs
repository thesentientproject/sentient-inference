import http from 'node:http';
import crypto from 'node:crypto';
import { PROVIDER_META, GROUPS } from '../src/config.js';
import { callChatProvider } from '../src/providers.js';
import { runGatewayAgentLoop, runSmartPipeline, listPipelines, getPipeline } from '../src/agent.js';
import { parseKeysForProvider } from '../src/state.js';
import { hydrateSkillsAndMcpsFromKV } from '../src/skills.js';

const PORT = Number(process.env.PORT || 10000);
const GATEWAY_URL = String(process.env.GATEWAY_URL || '').replace(/\/+$/, '');
const GATEWAY_TOKEN = String(process.env.GATEWAY_TOKEN || '').trim();
const SHARED_SECRET = String(process.env.RENDER_SHARED_SECRET || GATEWAY_TOKEN).trim();

const startedAt = Date.now();
const jobs = new Map(); // jobId -> { id, kind, status, createdAt, finishedAt, result, error }
const renderDebugLogs = [];
let lastProbeReport = null;
let loadedProvidersCount = 0;

function addRenderLog(entry) {
  const item = {
    id: `rlog_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ts: new Date().toISOString(),
    level: entry.level || (entry.ok === false ? 'error' : 'info'),
    source: 'render',
    group: entry.group || '-',
    provider: entry.provider || 'render',
    model: entry.model || '-',
    status: entry.status ?? (entry.ok === false ? 500 : 200),
    latencyMs: entry.latencyMs ?? null,
    message: String(entry.message || 'Render event').slice(0, 240),
    detail: entry.detail ? String(entry.detail).slice(0, 400) : null
  };
  renderDebugLogs.unshift(item);
  if (renderDebugLogs.length > 60) renderDebugLogs.length = 60;
  return item;
}

// Build Cloudflare-compatible env object in Node RAM (pulls Vault from Cloudflare KV if local env keys absent)
const runtimeEnv = {
  GATEWAY_TOKEN,
  STREAM_TTFB_BASE_MS: process.env.STREAM_TTFB_BASE_MS || '15000',
  GROQ_KEYS: process.env.GROQ_KEYS || '[]',
  GEMINI_KEYS: process.env.GEMINI_KEYS || '[]',
  OPENROUTER_KEYS: process.env.OPENROUTER_KEYS || '[]',
  NVIDIA_KEYS: process.env.NVIDIA_KEYS || '[]',
  MISTRAL_KEYS: process.env.MISTRAL_KEYS || '[]',
  GITHUB_KEYS: process.env.GITHUB_KEYS || '[]',
  COHERE_KEYS: process.env.COHERE_KEYS || '[]',
  XKIRO_KEYS: process.env.XKIRO_KEYS || '[]',
  FREEMODEL_KEYS: process.env.FREEMODEL_KEYS || '[]',
  OPENCODE_KEYS: process.env.OPENCODE_KEYS || '[]',
  KILO_KEYS: process.env.KILO_KEYS || '[]',
  POLLINATIONS_KEYS: process.env.POLLINATIONS_KEYS || '[]',
  ANYAPI_KEYS: process.env.ANYAPI_KEYS || '[]',
  PUTER_KEYS: process.env.PUTER_KEYS || '[]',
  TAVILY_API_KEY: process.env.TAVILY_API_KEY || '',
  BRAVE_SEARCH_API_KEY: process.env.BRAVE_SEARCH_API_KEY || '',
  SERPER_API_KEY: process.env.SERPER_API_KEY || '',
  EXA_API_KEY: process.env.EXA_API_KEY || '',
  SEARXNG_URL: process.env.SEARXNG_URL || '',
  JINA_READER_URL: process.env.JINA_READER_URL || '',
  CRAWL4AI_URL: process.env.CRAWL4AI_URL || ''
};

const ctx = {
  waitUntil(promise) {
    Promise.resolve(promise).catch(err => console.error('[render:waitUntil]', err?.message || err));
  },
  passThroughOnException() {}
};

function constantTimeEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return crypto.timingSafeEqual(ab, bb);
}

function isAuthorized(req) {
  if (!SHARED_SECRET) return false;
  const auth = req.headers.authorization || '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const hdrSecret = String(req.headers['x-render-secret'] || '').trim();
  const cand = bearer || hdrSecret;
  return constantTimeEq(cand, SHARED_SECRET);
}

function isSafePublicHttpsUrl(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const h = u.hostname.toLowerCase();
  if (
    h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal') ||
    /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^0\./.test(h)
  ) {
    return false;
  }
  return true;
}

async function hydrateVaultFromCloudflare() {
  if (!GATEWAY_URL || !GATEWAY_TOKEN) return { ok: false, reason: 'missing GATEWAY_URL or GATEWAY_TOKEN' };
  try {
    const r = await fetch(`${GATEWAY_URL}/v1/admin/backup/providers`, {
      headers: { Authorization: `Bearer ${GATEWAY_TOKEN}` },
      signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) return { ok: false, status: r.status };
    const j = await r.json();
    const p = j?.providers || {};
    const map = {
      GROQ_KEYS: p.groq || [],
      GEMINI_KEYS: [...(p.gemini || []), ...(p.gemini_alt || [])].filter(Boolean),
      OPENROUTER_KEYS: (p.openrouter || []).filter((_, i) => i !== 5),
      NVIDIA_KEYS: (p.nvidia || []).filter((_, i) => i !== 0),
      MISTRAL_KEYS: p.mistral || [],
      GITHUB_KEYS: p.github || [],
      COHERE_KEYS: p.cohere || [],
      XKIRO_KEYS: p.xkiro || [],
      FREEMODEL_KEYS: p.freemodel || [],
      OPENCODE_KEYS: p.opencode || [],
      KILO_KEYS: p.kilo || [],
      POLLINATIONS_KEYS: p.pollinations || [],
      ANYAPI_KEYS: p.anyapi || [],
      PUTER_KEYS: p.puter || []
    };
    let total = 0;
    for (const [k, arr] of Object.entries(map)) {
      if (Array.isArray(arr) && arr.length) {
        runtimeEnv[k] = JSON.stringify(arr);
        total++;
      }
    }
    loadedProvidersCount = total;
    return { ok: true, loadedProviders: total };
  } catch (err) {
    return { ok: false, error: err?.message || 'fetch failed' };
  }
}

async function probeAllProviders({ pushToGateway = true } = {}) {
  const probeTargets = [];
  for (const groupId of ['agent', 'coding', 'assistant', 'text']) {
    for (const c of GROUPS[groupId]?.candidates || []) {
      if (!probeTargets.some(t => t.provider === c.provider && t.model === c.model)) {
        probeTargets.push(c);
      }
    }
  }

  const results = [];
  const batchSize = 5;
  for (let i = 0; i < probeTargets.length; i += batchSize) {
    const batch = probeTargets.slice(i, i + batchSize);
    const settled = await Promise.all(batch.map(async cand => {
      if (PROVIDER_META[cand.provider]?.bindingKey) {
        return { provider: cand.provider, model: cand.model, skipped: true, reason: 'cf_binding_only' };
      }
      const keys = parseKeysForProvider(runtimeEnv, cand.provider);
      if (!keys.length) {
        return { provider: cand.provider, model: cand.model, skipped: true, reason: 'no_key' };
      }
      const t0 = Date.now();
      try {
        const res = await callChatProvider({
          env: runtimeEnv,
          provider: cand.provider,
          model: cand.model,
          key: keys[0],
          payload: {
            model: cand.model,
            messages: [{ role: 'user', content: 'Reply OK' }],
            max_tokens: 16,
            temperature: 0
          },
          signal: AbortSignal.timeout(8000)
        });
        return {
          provider: cand.provider,
          model: cand.model,
          ok: res.ok,
          status: res.status || (res.ok ? 200 : 500),
          latencyMs: Date.now() - t0,
          ...(res.ok ? {} : { error: String(res.error || '').slice(0, 120) })
        };
      } catch (err) {
        return {
          provider: cand.provider,
          model: cand.model,
          ok: false,
          status: 0,
          latencyMs: Date.now() - t0,
          error: err?.message || 'TIMEOUT'
        };
      }
    }));
    results.push(...settled);
  }

  const healthy = results.filter(r => r.ok);
  const failed = results.filter(r => !r.ok && !r.skipped);
  lastProbeReport = {
    probedAt: new Date().toISOString(),
    totalChecked: results.length,
    healthyCount: healthy.length,
    failedCount: failed.length,
    fastest: [...healthy].sort((a, b) => a.latencyMs - b.latencyMs).slice(0, 5),
    results
  };

  if (pushToGateway && GATEWAY_URL && GATEWAY_TOKEN) {
    try {
      await fetch(`${GATEWAY_URL}/v1/admin/evolve/apply-probe`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${GATEWAY_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(lastProbeReport),
        signal: AbortSignal.timeout(8000)
      });
    } catch {}
  }

  return lastProbeReport;
}

function enqueueJob(kind, meta, fn) {
  const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const rec = {
    id,
    kind,
    meta,
    status: 'running',
    createdAt: new Date().toISOString(),
    finishedAt: null,
    result: null,
    error: null
  };
  jobs.set(id, rec);
  if (jobs.size > 50) {
    const oldest = jobs.keys().next().value;
    if (oldest) jobs.delete(oldest);
  }
  Promise.resolve()
    .then(fn)
    .then(res => {
      rec.status = res?.ok === false ? 'failed' : 'completed';
      rec.result = res;
      rec.finishedAt = new Date().toISOString();
    })
    .catch(err => {
      rec.status = 'failed';
      rec.error = err?.message || 'Job failed';
      rec.finishedAt = new Date().toISOString();
    });
  return rec;
}

async function prepareNovelPublishPack(input = {}) {
  const title = String(input.title || 'Untitled Chapter').trim();
  const chapterNumber = Number(input.chapterNumber || 0) || null;
  const rawText = String(input.content || input.text || '').trim();
  const authorNote = String(input.authorNote || '').trim();
  if (!rawText) return { ok: false, status: 400, error: 'chapter content is required' };

  const pipeRes = await runSmartPipeline({
    env: runtimeEnv,
    ctx,
    pipelineOrId: 'novel-publish-prep',
    input: `Chapter ${chapterNumber || '?'}: ${title}\n\nAuthor Note Hint: ${authorNote || 'Thank readers politely & tease next chapter.'}\n\n${rawText.slice(0, 24000)}`,
    vars: { title, chapterNumber: String(chapterNumber || '') }
  });
  return pipeRes;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data, null, 2));
}

async function handleRenderMcp(body) {
  const { id, method, params } = body || {};
  const rpcRes = (r) => ({ jsonrpc: '2.0', id, result: r });
  const rpcErr = (c, m) => ({ jsonrpc: '2.0', id, error: { code: c, message: m } });

  if (method === 'initialize') {
    return rpcRes({
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'ai-gateway-render-companion', version: '1.0.0' }
    });
  }
  if (method === 'notifications/initialized') return { notification: true };
  if (method === 'ping') return rpcRes({});
  if (method === 'tools/list') {
    return rpcRes({
      tools: [
        {
          name: 'render_fetch_web',
          description: 'Fetch a public web URL from the Render cloud node and extract clean readable text + page title.',
          inputSchema: { type: 'object', properties: { url: { type: 'string' }, maxChars: { type: 'integer', default: 12000 } }, required: ['url'] }
        },
        {
          name: 'render_probe_providers',
          description: 'Run an active multi-provider latency & availability probe across configured keys and sync health to Cloudflare.',
          inputSchema: { type: 'object', properties: { pushToGateway: { type: 'boolean', default: true } } }
        },
        {
          name: 'render_run_heavy_pipeline',
          description: 'Execute any multi-stage Smart Pipeline without Cloudflare 50-subrequest limits.',
          inputSchema: { type: 'object', properties: { pipelineId: { type: 'string' }, input: { type: 'string' }, async: { type: 'boolean', default: false } }, required: ['pipelineId', 'input'] }
        },
        {
          name: 'render_job_status',
          description: 'Inspect background job status or recent jobs running on the Render companion.',
          inputSchema: { type: 'object', properties: { jobId: { type: 'string' } } }
        }
      ]
    });
  }
  if (method === 'tools/call') {
    const tName = params?.name;
    const args = params?.arguments || {};
    if (tName === 'render_fetch_web') {
      if (!isSafePublicHttpsUrl(args.url)) return rpcErr(-32602, 'Valid public http/https URL required');
      const r = await fetch(args.url, { headers: { 'User-Agent': 'ai-gateway-render/1.0' }, signal: AbortSignal.timeout(10000) });
      const html = await r.text();
      const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, Number(args.maxChars || 12000));
      return rpcRes({ content: [{ type: 'text', text: JSON.stringify({ status: r.status, title, text }, null, 2) }] });
    }
    if (tName === 'render_probe_providers') {
      const rep = await probeAllProviders({ pushToGateway: args.pushToGateway !== false });
      return rpcRes({ content: [{ type: 'text', text: JSON.stringify(rep, null, 2) }] });
    }
    if (tName === 'render_run_heavy_pipeline') {
      if (args.async) {
        const job = enqueueJob('pipeline', { pipelineId: args.pipelineId }, () =>
          runSmartPipeline({ env: runtimeEnv, ctx, pipelineOrId: args.pipelineId, input: String(args.input || '') })
        );
        return rpcRes({ content: [{ type: 'text', text: JSON.stringify(job, null, 2) }] });
      }
      const out = await runSmartPipeline({ env: runtimeEnv, ctx, pipelineOrId: args.pipelineId, input: String(args.input || '') });
      return rpcRes({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] });
    }
    if (tName === 'render_job_status') {
      if (args.jobId) return rpcRes({ content: [{ type: 'text', text: JSON.stringify(jobs.get(args.jobId) || null, null, 2) }] });
      return rpcRes({ content: [{ type: 'text', text: JSON.stringify([...jobs.values()].reverse().slice(0, 15), null, 2) }] });
    }
    return rpcErr(-32601, `Unknown Render MCP tool: ${tName}`);
  }
  return rpcErr(-32601, `Method not found: ${method}`);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'GET' && path === '/health') {
    const mem = process.memoryUsage();
    return sendJson(res, 200, {
      ok: true,
      service: 'ai-gateway-render',
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      memoryMB: Math.round(mem.rss / 1024 / 1024),
      loadedProvidersCount,
      cloudflareGatewayConfigured: Boolean(GATEWAY_URL && GATEWAY_TOKEN),
      activeJobs: [...jobs.values()].filter(j => j.status === 'running').length,
      totalJobs: jobs.size,
      lastProbeAt: lastProbeReport?.probedAt || null
    });
  }

  if (!isAuthorized(req)) {
    return sendJson(res, 401, { error: { message: 'Unauthorized. Supply X-Render-Secret or Bearer secret.' } });
  }

  let body = {};
  if (req.method === 'POST' || req.method === 'PUT') {
    try { body = await readJsonBody(req); } catch {
      return sendJson(res, 400, { error: { message: 'Invalid JSON body' } });
    }
  }

  if (req.method === 'POST' && path === '/internal/reload') {
    const t0 = Date.now();
    const synced = await hydrateVaultFromCloudflare();
    await hydrateSkillsAndMcpsFromKV({ GATEWAY_KV: null }).catch(() => {});
    addRenderLog({ group: 'sync', ok: synced.ok, latencyMs: Date.now() - t0, message: `Vault reload: ${synced.loadedProviders || 0} providers`, detail: JSON.stringify(synced) });
    return sendJson(res, 200, { ok: true, synced });
  }

  if (req.method === 'GET' && path === '/internal/logs') {
    return sendJson(res, 200, { ok: true, logs: renderDebugLogs.slice(0, 60) });
  }

  if (req.method === 'GET' && path === '/internal/telemetry') {
    const mem = process.memoryUsage();
    const allJobs = [...jobs.values()];
    return sendJson(res, 200, {
      ok: true,
      service: 'ai-gateway-render',
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      memoryMB: Math.round(mem.rss / 1024 / 1024),
      loadedProvidersCount,
      activeJobs: allJobs.filter(j => j.status === 'running').length,
      totalJobs: allJobs.length,
      failedJobs: allJobs.filter(j => j.status === 'error').length,
      lastProbeAt: lastProbeReport?.probedAt || null,
      recentJobs: allJobs.slice(-15).reverse(),
      logs: renderDebugLogs.slice(0, 40)
    });
  }

  if (req.method === 'POST' && path === '/internal/probe-all') {
    const t0 = Date.now();
    const report = await probeAllProviders({ pushToGateway: body?.pushToGateway !== false });
    addRenderLog({ group: 'probe', ok: true, latencyMs: Date.now() - t0, message: `Probed ${report.totalChecked} targets (${report.healthyCount} healthy)` });
    return sendJson(res, 200, { ok: true, report });
  }

  if (req.method === 'GET' && path === '/internal/probe-latest') {
    return sendJson(res, 200, { ok: true, report: lastProbeReport });
  }

  if (req.method === 'POST' && path === '/internal/pipelines/run') {
    const target = body?.pipeline || body?.pipelineId;
    if (!target) return sendJson(res, 400, { error: { message: 'pipeline or pipelineId required' } });
    if (body?.async) {
      const job = enqueueJob('pipeline', { target }, () =>
        runSmartPipeline({ env: runtimeEnv, ctx, pipelineOrId: target, input: body.input || '', vars: body.vars || {} })
      );
      return sendJson(res, 202, { ok: true, async: true, job });
    }
    const out = await runSmartPipeline({ env: runtimeEnv, ctx, pipelineOrId: target, input: body.input || '', vars: body.vars || {} });
    return sendJson(res, out.ok ? 200 : (out.status || 503), out);
  }

  if (req.method === 'POST' && path === '/internal/agent/deep') {
    const messages = Array.isArray(body?.messages) ? body.messages : (body?.prompt ? [{ role: 'user', content: String(body.prompt) }] : []);
    if (!messages.length) return sendJson(res, 400, { error: { message: 'messages or prompt required' } });
    const runFn = () => runGatewayAgentLoop({
      env: runtimeEnv,
      ctx,
      messages,
      group: body.group || 'agent',
      skillId: body.skill || null,
      maxSteps: Math.min(15, Math.max(1, Number(body.maxSteps || body.max_steps || 10)))
    });
    if (body?.async) {
      const job = enqueueJob('agent', { group: body.group || 'agent' }, runFn);
      return sendJson(res, 202, { ok: true, async: true, job });
    }
    const out = await runFn();
    return sendJson(res, out.ok ? 200 : (out.status || 503), out);
  }

  if (req.method === 'POST' && path === '/internal/publish/prepare') {
    const out = await prepareNovelPublishPack(body);
    return sendJson(res, out.ok ? 200 : (out.status || 503), out);
  }

  if (req.method === 'POST' && path === '/internal/cron/tick') {
    const due = Array.isArray(body?.schedules) ? body.schedules : [];
    const results = [];
    for (const sched of due.slice(0, 10)) {
      try {
        if (sched.taskType === 'probe_all') {
          const rep = await probeAllProviders({ pushToGateway: true });
          results.push({ id: sched.id, ok: true, healthy: rep.healthyCount, failed: rep.failedCount });
        } else if (sched.taskType === 'pipeline' && sched.targetId) {
          const pOut = await runSmartPipeline({ env: runtimeEnv, ctx, pipelineOrId: sched.targetId, input: sched.input || '' });
          results.push({ id: sched.id, ok: Boolean(pOut.ok), durationMs: pOut.durationMs });
        } else if (sched.taskType === 'agent') {
          const aOut = await runGatewayAgentLoop({ env: runtimeEnv, ctx, messages: [{ role: 'user', content: sched.input || 'Run health check' }], maxSteps: 8 });
          results.push({ id: sched.id, ok: Boolean(aOut.ok), steps: aOut.steps });
        } else {
          results.push({ id: sched.id, ok: false, error: `Unsupported schedule taskType: ${sched.taskType}` });
        }
      } catch (err) {
        results.push({ id: sched.id, ok: false, error: err?.message });
      }
    }
    return sendJson(res, 200, { ok: true, executed: results.length, results });
  }

  if (req.method === 'GET' && path === '/internal/jobs') {
    return sendJson(res, 200, { ok: true, jobs: [...jobs.values()].reverse() });
  }
  const jobMatch = path.match(/^\/internal\/jobs\/([a-zA-Z0-9_-]+)$/);
  if (req.method === 'GET' && jobMatch) {
    const job = jobs.get(jobMatch[1]);
    return job ? sendJson(res, 200, { ok: true, job }) : sendJson(res, 404, { error: { message: 'Job not found' } });
  }

  if (req.method === 'POST' && path === '/mcp') {
    const out = await handleRenderMcp(body);
    if (out?.notification) {
      res.writeHead(202);
      res.end();
      return;
    }
    return sendJson(res, 200, out);
  }

  return sendJson(res, 404, { error: { message: `Route not found: ${req.method} ${path}` } });
});

hydrateVaultFromCloudflare().then(r => {
  console.log('[render:boot] Vault sync:', JSON.stringify(r));
});

// Background hourly active provider refresh when kept warm
setInterval(() => {
  hydrateVaultFromCloudflare().catch(() => {});
}, 30 * 60 * 1000).unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Render Companion Server listening on 0.0.0.0:${PORT}`);
});
