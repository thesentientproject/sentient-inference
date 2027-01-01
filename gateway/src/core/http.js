/**
 * Tiny HTTP, CORS, JSON and admin-auth helpers for the clean routing core.
 */
import { collectRuntimeSecrets, redactObject, redactSecrets } from './redact.js';

export { collectRuntimeSecrets, redactObject, redactSecrets };

export function constantTimeEqual(a, b) {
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

export function extractBearerToken(request) {
  const auth = request.headers.get('authorization') || '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const xApiKey = (request.headers.get('x-api-key') || '').trim();
  const xGoogKey = (request.headers.get('x-goog-api-key') || '').trim();
  return (bearer || xApiKey || xGoogKey).replace(/^["']|["']$/g, '');
}

export function jsonResponse(data, status = 200, headers = {}) {
  const body = JSON.stringify(data);
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers
    }
  });
}

export function errorResponse(status, message, code = 'gateway_error', extra = {}) {
  return jsonResponse({ error: { message, type: code, code, ...extra } }, status);
}

export function corsHeaders(request, env = null, { admin = false } = {}) {
  const reqOrigin = request?.headers?.get('origin') || '';
  const raw = String(env?.ALLOWED_ORIGINS || '').trim();
  const allowed = raw ? raw.split(',').map(s => s.trim()).filter(Boolean) : [];
  let origin = admin ? '' : '*';
  if (allowed.length > 0) origin = allowed.includes(reqOrigin) ? reqOrigin : '';
  return {
    ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': [
      'Content-Type',
      'Authorization',
      'X-API-Key',
      'X-Goog-Api-Key',
      'X-Paid-Token',
      'X-Workspace-Id',
      'Last-Event-ID',
      'anthropic-version',
      'anthropic-beta',
      'openai-beta',
      'openai-organization',
      'openai-project',
      'x-stainless-lang',
      'x-stainless-package-version',
      'x-stainless-os',
      'x-stainless-arch',
      'x-stainless-runtime',
      'x-stainless-runtime-version'
    ].join(', ')
  };
}

export function applyHeaders(response, headers) {
  const merged = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers || {})) {
    if (value !== undefined && value !== null && value !== '') merged.set(key, String(value));
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function isAdminAuthorized(request, env) {
  const expected = String(env?.GATEWAY_TOKEN || '');
  if (!expected) return false;
  const presented = extractBearerToken(request);
  return constantTimeEqual(presented, expected);
}
