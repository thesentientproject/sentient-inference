/**
 * Shared authentication & CORS primitives (request-scoped, zero global state).
 */
export function constantTimeStrEq(a, b) {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  const len = Math.max(sa.length, sb.length);
  if (len === 0) return false;
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/**
 * Extract bearer token from headers only (avoids query-string leakage in logs/referrers).
 */
export function extractHeaderToken(request) {
  const auth = request.headers.get('authorization') || '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const xApiKey = (request.headers.get('x-api-key') || '').trim();
  return (bearer || xApiKey).replace(/^["']|["']$/g, '');
}

/**
 * Build CORS headers scoped by allowed origin list when configured.
 * Admin endpoints should pass `{ allowWildcard: false }`.
 */
export function buildCorsHeaders(request, env = null, { allowWildcard = true } = {}) {
  const reqOrigin = request?.headers?.get('origin') || '';
  const allowedRaw = String(env?.ALLOWED_ORIGINS || '').trim();
  const allowed = allowedRaw ? allowedRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
  let origin = allowWildcard ? '*' : '';
  if (allowed.length > 0) {
    origin = allowed.includes(reqOrigin) ? reqOrigin : '';
  }
  return {
    ...(origin ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-Gateway-Bypass-Maintenance'
  };
}
