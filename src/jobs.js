/**
 * Durable state helpers for:
 *  - R6: Agent-run checkpoints & rewind (`chkpt:v1:<sessionId>`)
 *  - R5: Async background agent jobs (`agentjob:v1:<jobId>`)
 *  - R7: Saved code/HTML/markdown artifacts & sandboxed viewer (`artifact:v1:<id>`)
 */

const CHECKPOINT_MEM = new Map();
const AGENT_JOBS_MEM = new Map();
const ARTIFACTS_MEM = new Map();

const MAX_CHECKPOINTS_PER_SESSION = 12;
const MAX_JOBS_MEM = 50;
const MAX_ARTIFACTS_MEM = 60;
const JOBS_INDEX_KV = 'agentjob:v1:index';
const ARTIFACTS_INDEX_KV = 'artifact:v1:index';

function sanitizeId(raw, fallback = 'default') {
  const s = String(raw || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 80);
  return s || fallback;
}

// ── R6: Agent Checkpoints & Rewind ───────────────────────────────────────────

export async function saveAgentCheckpoint(env, sessionId, checkpoint) {
  const sid = sanitizeId(sessionId);
  const existing = await getAgentCheckpoints(env, sid);
  const entry = {
    step: Number(checkpoint.step || 1),
    createdAt: new Date().toISOString(),
    messages: Array.isArray(checkpoint.messages) ? checkpoint.messages.slice(-40) : [],
    toolTrace: Array.isArray(checkpoint.toolTrace) ? checkpoint.toolTrace.slice(-40) : [],
    group: checkpoint.group || 'agent',
    skillId: checkpoint.skillId || null
  };
  const next = [...existing.filter(c => c.step !== entry.step), entry]
    .sort((a, b) => a.step - b.step)
    .slice(-MAX_CHECKPOINTS_PER_SESSION);
  CHECKPOINT_MEM.set(sid, next);
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put(`chkpt:v1:${sid}`, JSON.stringify(next), { expirationTtl: 86400 * 7 }).catch(() => {});
  }
  return entry;
}

export async function getAgentCheckpoints(env, sessionId) {
  const sid = sanitizeId(sessionId);
  if (CHECKPOINT_MEM.has(sid)) return CHECKPOINT_MEM.get(sid);
  if (env?.GATEWAY_KV) {
    try {
      const saved = await env.GATEWAY_KV.get(`chkpt:v1:${sid}`, 'json');
      if (Array.isArray(saved)) {
        CHECKPOINT_MEM.set(sid, saved);
        return saved;
      }
    } catch {}
  }
  return [];
}

export async function rewindAgentCheckpoints(env, sessionId, stepIndex) {
  const sid = sanitizeId(sessionId);
  const list = await getAgentCheckpoints(env, sid);
  if (!list.length) return null;
  const targetStep = Number(stepIndex);
  const match = Number.isFinite(targetStep) && targetStep > 0
    ? (list.find(c => c.step === targetStep) || list.filter(c => c.step <= targetStep).pop())
    : list[list.length - 1];
  if (!match) return null;
  const trimmed = list.filter(c => c.step <= match.step);
  CHECKPOINT_MEM.set(sid, trimmed);
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put(`chkpt:v1:${sid}`, JSON.stringify(trimmed), { expirationTtl: 86400 * 7 }).catch(() => {});
  }
  return match;
}

// ── R5: Async Background Agent Jobs ──────────────────────────────────────────

async function persistJobIndex(env) {
  if (!env?.GATEWAY_KV) return;
  const ids = [...AGENT_JOBS_MEM.keys()].slice(-30);
  await env.GATEWAY_KV.put(JOBS_INDEX_KV, JSON.stringify(ids), { expirationTtl: 86400 * 7 }).catch(() => {});
}

export async function createAgentJob(env, spec = {}) {
  const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const job = {
    id,
    kind: spec.kind || 'agent',
    status: 'queued',
    group: spec.group || 'agent',
    skillId: spec.skillId || null,
    sessionKey: spec.sessionKey || `job:${id}`,
    offloadedTo: spec.offloadedTo || null,
    stepLog: [],
    result: null,
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  if (AGENT_JOBS_MEM.size >= MAX_JOBS_MEM) {
    const oldest = AGENT_JOBS_MEM.keys().next().value;
    if (oldest) AGENT_JOBS_MEM.delete(oldest);
  }
  AGENT_JOBS_MEM.set(id, job);
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put(`agentjob:v1:${id}`, JSON.stringify(job), { expirationTtl: 86400 * 7 }).catch(() => {});
    await persistJobIndex(env);
  }
  return job;
}

export async function getAgentJob(env, jobId) {
  const id = sanitizeId(jobId, '');
  if (!id) return null;
  if (AGENT_JOBS_MEM.has(id)) return AGENT_JOBS_MEM.get(id);
  if (env?.GATEWAY_KV) {
    try {
      const saved = await env.GATEWAY_KV.get(`agentjob:v1:${id}`, 'json');
      if (saved && typeof saved === 'object') {
        AGENT_JOBS_MEM.set(id, saved);
        return saved;
      }
    } catch {}
  }
  return null;
}

export async function updateAgentJob(env, jobId, patch = {}) {
  const cur = await getAgentJob(env, jobId);
  if (!cur) return null;
  const next = {
    ...cur,
    ...patch,
    updatedAt: new Date().toISOString()
  };
  AGENT_JOBS_MEM.set(cur.id, next);
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put(`agentjob:v1:${cur.id}`, JSON.stringify(next), { expirationTtl: 86400 * 7 }).catch(() => {});
  }
  return next;
}

export async function cancelAgentJob(env, jobId) {
  const cur = await getAgentJob(env, jobId);
  if (!cur) return null;
  if (cur.status === 'completed' || cur.status === 'failed' || cur.status === 'cancelled') return cur;
  return await updateAgentJob(env, cur.id, { status: 'cancelled', error: 'Cancelled by user' });
}

export async function isAgentJobCancelled(env, jobId) {
  const cur = await getAgentJob(env, jobId);
  return cur?.status === 'cancelled';
}

export async function listAgentJobs(env, limit = 20) {
  if (AGENT_JOBS_MEM.size === 0 && env?.GATEWAY_KV) {
    try {
      const ids = await env.GATEWAY_KV.get(JOBS_INDEX_KV, 'json');
      if (Array.isArray(ids)) {
        for (const id of ids.slice(-20)) await getAgentJob(env, id);
      }
    } catch {}
  }
  return [...AGENT_JOBS_MEM.values()].reverse().slice(0, Math.min(50, Math.max(1, Number(limit) || 20)));
}

// ── R7: Artifacts / Canvas Snapshots ─────────────────────────────────────────

async function persistArtifactsIndex(env) {
  if (!env?.GATEWAY_KV) return;
  const ids = [...ARTIFACTS_MEM.keys()].slice(-40);
  await env.GATEWAY_KV.put(ARTIFACTS_INDEX_KV, JSON.stringify(ids), { expirationTtl: 86400 * 30 }).catch(() => {});
}

export async function saveArtifact(env, input = {}) {
  const content = String(input.content ?? '');
  if (!content.trim()) throw new Error('Artifact content is required');
  if (content.length > 250_000) throw new Error('Artifact exceeds 250KB limit');
  const id = sanitizeId(input.id || `art_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const rawKind = String(input.kind || 'code').toLowerCase();
  const kind = ['html', 'svg', 'markdown', 'code'].includes(rawKind) ? rawKind : 'code';
  const artifact = {
    id,
    title: String(input.title || 'Untitled Artifact').slice(0, 120),
    kind,
    language: String(input.language || (kind === 'html' ? 'html' : (kind === 'markdown' ? 'markdown' : 'text'))).slice(0, 40),
    content,
    bytes: content.length,
    createdAt: new Date().toISOString()
  };
  if (ARTIFACTS_MEM.size >= MAX_ARTIFACTS_MEM) {
    const oldest = ARTIFACTS_MEM.keys().next().value;
    if (oldest) ARTIFACTS_MEM.delete(oldest);
  }
  ARTIFACTS_MEM.set(id, artifact);
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put(`artifact:v1:${id}`, JSON.stringify(artifact), { expirationTtl: 86400 * 30 }).catch(() => {});
    await persistArtifactsIndex(env);
  }
  return artifact;
}

export async function getArtifact(env, id) {
  const cleanId = sanitizeId(id, '');
  if (!cleanId) return null;
  if (ARTIFACTS_MEM.has(cleanId)) return ARTIFACTS_MEM.get(cleanId);
  if (env?.GATEWAY_KV) {
    try {
      const saved = await env.GATEWAY_KV.get(`artifact:v1:${cleanId}`, 'json');
      if (saved && typeof saved === 'object') {
        ARTIFACTS_MEM.set(cleanId, saved);
        return saved;
      }
    } catch {}
  }
  return null;
}

export async function listArtifacts(env, limit = 25) {
  if (ARTIFACTS_MEM.size === 0 && env?.GATEWAY_KV) {
    try {
      const ids = await env.GATEWAY_KV.get(ARTIFACTS_INDEX_KV, 'json');
      if (Array.isArray(ids)) {
        for (const id of ids.slice(-25)) await getArtifact(env, id);
      }
    } catch {}
  }
  return [...ARTIFACTS_MEM.values()]
    .reverse()
    .slice(0, Math.min(50, Math.max(1, Number(limit) || 25)))
    .map(({ content: _omit, ...meta }) => meta);
}

export async function deleteArtifact(env, id) {
  const cleanId = sanitizeId(id, '');
  if (!cleanId) return false;
  const existed = ARTIFACTS_MEM.delete(cleanId);
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.delete(`artifact:v1:${cleanId}`).catch(() => {});
    await persistArtifactsIndex(env);
  }
  return existed;
}

function escapeHtmlBasic(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderArtifactViewerHTML(artifact) {
  const title = escapeHtmlBasic(artifact.title || 'Artifact');
  const lang = escapeHtmlBasic(artifact.language || artifact.kind || 'text');
  const isRenderable = artifact.kind === 'html' || artifact.kind === 'svg';
  const bodyHtml = isRenderable
    ? `<iframe sandbox="allow-scripts" srcdoc="${escapeHtmlBasic(artifact.content)}" style="width:100%;height:calc(100vh - 64px);border:0;background:#fff;"></iframe>`
    : `<pre style="margin:0;padding:18px;overflow:auto;font-family:ui-monospace,Menlo,monospace;font-size:13px;line-height:1.5;color:#e2e8f0;"><code>${escapeHtmlBasic(artifact.content)}</code></pre>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body style="margin:0;background:#070b15;color:#eef2ff;font-family:system-ui,sans-serif;"><div style="display:flex;justify-content:space-between;align-items:center;padding:10px 16px;background:#0d1425;border-bottom:1px solid rgba(148,163,184,.2);"><div><strong>${title}</strong> <span style="opacity:.7;font-size:12px;">(${lang} · ${artifact.bytes} bytes)</span></div><a href="/v1/artifacts/${encodeURIComponent(artifact.id)}" style="color:#f38020;font-size:12px;text-decoration:none;">JSON</a></div>${bodyHtml}</body></html>`;
}
