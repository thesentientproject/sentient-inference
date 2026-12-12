/**
 * AI Horde — free, community-run image generation (https://aihorde.net).
 *
 * Horde is asynchronous: you POST a job, then poll `/generate/check/{id}` until
 * it is done and finally read `/generate/status/{id}`. Anonymous clients
 * (`apikey: 0000000000`) get low priority and a small free work budget, which in
 * practice allows up to 1024x1024 at <=8 sampler steps. Above that the API
 * answers 403 `KudosUpfront` and asks for kudos.
 *
 * Because a Cloudflare Worker cannot sit on a request for 20+ minutes, the
 * gateway stores the Horde job id in KV and exposes a submit + poll pair of
 * endpoints. Nothing here is part of the automatic `pics` fallback chain: it is
 * opt-in only, since queue times are minutes, not seconds.
 */

export const HORDE_BASE = 'https://aihorde.net/api/v2';
export const HORDE_DEFAULT_MODEL = 'Flux.1-Schnell fp8 (Compact)';

/** Models verified to exist on the free horde and render well for stills. */
export const HORDE_MODELS = [
  'Flux.1-Schnell fp8 (Compact)',
  'Z-Image-Turbo',
  'AlbedoBase XL (SDXL)',
  'Juggernaut XL'
];

const CLIENT_AGENT = 'sentient-operator:1.0:image-jobs';
const JOB_PREFIX = 'horde:job:';
const JOB_TTL_SECONDS = 3 * 60 * 60;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Free-tier safe parameters. Horde rejects heavier work when the client has no
 * kudos, so size and steps are clamped to what an anonymous client may run.
 */
export function hordeParams(size = '1024x1024', steps) {
  const [wRaw, hRaw] = String(size).toLowerCase().split('x');
  let width = clamp(Number(wRaw) || 1024, 256, 1024);
  let height = clamp(Number(hRaw) || 1024, 256, 1024);
  // Keep total area <= 1024x1024 (the anonymous budget is area based).
  const area = width * height;
  if (area > 1024 * 1024) {
    const k = Math.sqrt((1024 * 1024) / area);
    width = clamp(Math.round((width * k) / 8) * 8, 256, 1024);
    height = clamp(Math.round((height * k) / 8) * 8, 256, 1024);
  }
  const wanted = Number(steps);
  const maxSteps = 8;
  const n = Number.isFinite(wanted) && wanted > 0 ? Math.round(wanted) : 4;
  return {
    width,
    height,
    steps: clamp(n, 1, maxSteps),
    // FLUX.1-schnell is distilled for guidance 1; other models want ~4.5-7.
    cfg_scale: 1,
    sampler_name: 'k_euler'
  };
}

export function resolveHordeModel(model) {
  const m = String(model || '').trim();
  if (!m || /^(aihorde|ai-horde|horde|auto)$/i.test(m)) return HORDE_DEFAULT_MODEL;
  const match = HORDE_MODELS.find(x => x.toLowerCase() === m.toLowerCase());
  return match || m;
}

function headers(key) {
  const h = { 'Content-Type': 'application/json', 'Client-Agent': CLIENT_AGENT };
  // Anonymous use is allowed; a registered key only raises priority.
  h.apikey = key || '0000000000';
  return h;
}

/** Submit a generation. Returns the horde job id plus its starting ETA. */
export async function hordeSubmit({ prompt, size = '1024x1024', model, steps, key, signal }) {
  const params = hordeParams(size, steps);
  const hordeModel = resolveHordeModel(model);
  let res;
  try {
    res = await fetch(`${HORDE_BASE}/generate/async`, {
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify({
        prompt: String(prompt).slice(0, 1800),
        params: { ...params, n: 1 },
        models: [hordeModel],
        r2: false
      }),
      signal
    });
  } catch (err) {
    return { ok: false, status: 502, error: `AI Horde unreachable: ${err?.message || err}` };
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON body */ }

  if (res.status === 202 && json?.id) {
    return {
      ok: true,
      id: json.id,
      kudos: json.kudos,
      waitTime: json.wait_time,
      queuePosition: json.queue_position,
      warnings: Array.isArray(json.warnings) ? json.warnings.map(w => w?.code).filter(Boolean) : [],
      params,
      model: hordeModel
    };
  }
  if (res.status === 403 && /kudos/i.test(text)) {
    return {
      ok: false,
      status: 402,
      code: 'horde_kudos_required',
      error: `AI Horde needs kudos for this request. Lower the size (max 1024x1024) or the steps (max 8). ${String(json?.message || text).slice(0, 200)}`
    };
  }
  if (res.status === 429) {
    return { ok: false, status: 429, code: 'horde_rate_limited', error: String(json?.message || text).slice(0, 200) };
  }
  return { ok: false, status: 502, error: `AI Horde rejected the request (HTTP ${res.status}): ${String(json?.message || text).slice(0, 200)}` };
}

/** One cheap poll: is the job done, faulted, queued or generating? */
export async function hordeCheck(id, { key, signal } = {}) {
  const res = await fetch(`${HORDE_BASE}/generate/check/${encodeURIComponent(id)}`, { headers: headers(key), signal });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  if (!res.ok || !json) {
    return { ok: false, status: res.status, error: String(json?.message || text).slice(0, 200) };
  }
  return {
    ok: true,
    done: Boolean(json.done),
    faulted: Boolean(json.faulted),
    waitTime: json.wait_time,
    queuePosition: json.queue_position,
    processing: json.processing,
    isPossible: json.is_possible
  };
}

/** Fetch the finished image and return it inline as base64. */
export async function hordeResult(id, { key, signal } = {}) {
  const res = await fetch(`${HORDE_BASE}/generate/status/${encodeURIComponent(id)}`, { headers: headers(key), signal });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  if (!res.ok || !json) {
    return { ok: false, status: res.status, error: String(json?.message || text).slice(0, 200) };
  }
  const gen = (json.generations || []).find(g => g?.img) || (json.generations || [])[0] || {};
  if (!gen.img) {
    return { ok: false, status: 502, error: 'AI Horde finished without returning image data' };
  }
  let b64 = null;
  let mime = 'image/webp';
  if (/^https?:\/\//i.test(gen.img)) {
    // Horde hands back a presigned R2 URL even when r2 is false, so the image
    // has to be pulled once and inlined for the app.
    const imgRes = await fetch(gen.img, { signal });
    if (!imgRes.ok) {
      return { ok: false, status: 502, error: `AI Horde image download failed (HTTP ${imgRes.status})` };
    }
    const buf = await imgRes.arrayBuffer();
    if (!buf || !buf.byteLength) {
      return { ok: false, status: 502, error: 'AI Horde returned an empty image file' };
    }
    b64 = hordeBytesToBase64(new Uint8Array(buf));
    mime = imgRes.headers.get('content-type') || mime;
  } else {
    b64 = gen.img;
  }
  return {
    ok: true,
    b64,
    mime,
    model: gen.model,
    seed: gen.seed,
    censored: Boolean(gen.censored),
    worker: gen.worker_name
  };
}

function hordeBytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// ---------------------------------------------------------------- KV job store

const JOB_ID_RE = /^[a-z0-9-]{8,64}$/i;

export function isValidJobId(id) {
  return JOB_ID_RE.test(String(id || ''));
}

export async function hordeJobCreate(env, job) {
  if (!env?.GATEWAY_KV) return false;
  const id = crypto.randomUUID();
  await env.GATEWAY_KV.put(`${JOB_PREFIX}${id}`, JSON.stringify({ ...job, id, createdAt: Date.now() }), {
    expirationTtl: JOB_TTL_SECONDS
  });
  return id;
}

export async function hordeJobGet(env, id) {
  if (!env?.GATEWAY_KV || !isValidJobId(id)) return null;
  const raw = await env.GATEWAY_KV.get(`${JOB_PREFIX}${id}`, 'json');
  if (!raw) return null;
  if (Date.now() - Number(raw.createdAt || 0) > JOB_TTL_SECONDS * 1000) return null;
  return raw;
}

export async function hordeJobDelete(env, id) {
  if (!env?.GATEWAY_KV || !isValidJobId(id)) return false;
  await env.GATEWAY_KV.delete(`${JOB_PREFIX}${id}`).catch(() => {});
  return true;
}

// ------------------------------------------------------- image CDN fetching

// Workers egress IPs are sometimes blocked by AI Horde's abuse filter, while a
// phone is not. The app can therefore submit/poll Horde itself and only ask the
// gateway to pull the finished file from Horde's presigned R2 URL. Keep that
// narrow: HTTPS, R2 storage host only, no redirects, image bytes only.
const IMAGE_CDN_HOSTS = ['r2.cloudflarestorage.com'];

export function isAllowedImageCdnUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return IMAGE_CDN_HOSTS.some(h => host === h || host.endsWith('.' + h));
}

export async function fetchImageAsBase64(rawUrl, { maxBytes = 12 * 1024 * 1024, signal } = {}) {
  if (!isAllowedImageCdnUrl(rawUrl)) {
    return { ok: false, status: 400, error: 'Only HTTPS images on Horde\'s R2 storage host can be fetched.' };
  }
  const res = await fetch(String(rawUrl), { redirect: 'manual', signal });
  if (res.status >= 300 && res.status < 400) {
    return { ok: false, status: 502, error: 'Image host redirected; refusing to follow.' };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: `Image download failed (HTTP ${res.status})` };
  }
  const type = res.headers.get('content-type') || '';
  if (!type.startsWith('image/')) {
    return { ok: false, status: 415, error: `Not an image (${type || 'unknown type'}).` };
  }
  const len = Number(res.headers.get('content-length') || 0);
  if (len > maxBytes) {
    return { ok: false, status: 413, error: `Image is too large (${len} bytes).` };
  }
  const buf = await res.arrayBuffer();
  if (!buf || !buf.byteLength) {
    return { ok: false, status: 502, error: 'Image was empty.' };
  }
  if (buf.byteLength > maxBytes) {
    return { ok: false, status: 413, error: `Image is too large (${buf.byteLength} bytes).` };
  }
  return { ok: true, b64: hordeBytesToBase64(new Uint8Array(buf)), mime: type };
}
