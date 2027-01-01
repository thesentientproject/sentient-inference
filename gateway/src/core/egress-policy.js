/**
 * Worker-safe egress proxy config validation, masking, and routing policy.
 * Zero Node-only imports — safe for Cloudflare Workers and flat bundle.
 */

const ALLOWED_EGRESS_PROTOCOLS = new Set(['http:', 'https:', 'socks5:', 'socks5h:']);

export function parseProxyUrl(raw) {
  const input = String(raw || '').trim();
  if (!input) return { ok: true, empty: true, url: null };
  if (/[\r\n\0]/.test(input)) {
    return { ok: false, code: 'invalid_proxy_url', error: 'Proxy URL contains invalid control characters' };
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, code: 'invalid_proxy_url', error: 'Invalid proxy URL (expected http://, https://, socks5://, or socks5h://)' };
  }
  if (!ALLOWED_EGRESS_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, code: 'unsupported_proxy_protocol', error: `Unsupported proxy protocol "${parsed.protocol}" (allowed: http, https, socks5, socks5h)` };
  }
  if (!parsed.hostname) {
    return { ok: false, code: 'invalid_proxy_url', error: 'Proxy URL must include a hostname' };
  }
  const defaultPort = parsed.protocol === 'https:' ? 443 : (parsed.protocol === 'http:' ? 8080 : 1080);
  const port = parsed.port ? Number(parsed.port) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, code: 'invalid_proxy_port', error: 'Proxy port must be between 1 and 65535' };
  }
  return {
    ok: true,
    empty: false,
    url: input,
    protocol: parsed.protocol.slice(0, -1),
    hostname: parsed.hostname,
    port,
    hasAuth: Boolean(parsed.username || parsed.password),
    username: decodeURIComponent(parsed.username || ''),
    password: decodeURIComponent(parsed.password || '')
  };
}

export function maskProxyUrl(raw) {
  const parsed = parseProxyUrl(raw);
  if (!parsed.ok) return '[invalid]';
  if (parsed.empty) return '';
  const auth = parsed.hasAuth ? '***:***@' : '';
  const host = parsed.hostname.includes(':') && !parsed.hostname.startsWith('[')
    ? `[${parsed.hostname}]`
    : parsed.hostname;
  return `${parsed.protocol}://${auth}${host}:${parsed.port}`;
}

export function isLoopbackHostname(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.startsWith('127.');
}

export function resolveEgressSettings(env, store) {
  const ov = store?.state?.overrides?.egress || {};
  const envProxy = String(env?.EGRESS_PROXY_URL || env?.HTTPS_PROXY || env?.https_proxy || '').trim();
  const proxyUrl = ov.proxyUrl !== undefined ? String(ov.proxyUrl || '').trim() : envProxy;
  const enabled = ov.enabled !== undefined ? Boolean(ov.enabled) : Boolean(envProxy);
  const bypassLocal = ov.bypassLocal !== undefined ? Boolean(ov.bypassLocal) : true;
  const providers = Array.isArray(ov.providers)
    ? [...new Set(ov.providers.map(p => String(p || '').trim()).filter(Boolean))]
    : [];
  return {
    enabled,
    proxyUrl,
    bypassLocal,
    providers,
    envProxySet: Boolean(envProxy)
  };
}

export function shouldUseEgressProxy(egress, providerId, targetUrl) {
  if (!egress?.enabled || !egress?.proxyUrl) return false;
  if (Array.isArray(egress.providers) && egress.providers.length > 0) {
    if (!egress.providers.includes(String(providerId || ''))) return false;
  }
  if (egress.bypassLocal) {
    try {
      const target = new URL(String(targetUrl));
      if (isLoopbackHostname(target.hostname)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function buildEgressView(env, store) {
  const cfg = resolveEgressSettings(env, store);
  const parsed = parseProxyUrl(cfg.proxyUrl);
  const supported = String(env?.LOCAL_MODE || '') === '1' || typeof env?.__EGRESS_FETCH === 'function';
  return {
    supported,
    mode: supported ? 'local' : 'cloudflare',
    egress: {
      enabled: supported ? cfg.enabled : false,
      proxyUrlMasked: maskProxyUrl(cfg.proxyUrl),
      hasProxyUrl: Boolean(cfg.proxyUrl),
      hasAuth: Boolean(parsed.ok && !parsed.empty && parsed.hasAuth),
      protocol: parsed.ok && !parsed.empty ? parsed.protocol : null,
      host: parsed.ok && !parsed.empty ? parsed.hostname : null,
      port: parsed.ok && !parsed.empty ? parsed.port : null,
      bypassLocal: cfg.bypassLocal,
      providers: cfg.providers,
      envProxySet: cfg.envProxySet
    },
    notice: supported
      ? 'Routes outbound provider calls through your configured HTTP/HTTPS or SOCKS5 proxy/tunnel (including a user-run local Cloudflare WARP proxy such as socks5://127.0.0.1:40000). Automated IP rotation for quota evasion is not provided; you are responsible for complying with provider terms.'
      : 'Cloudflare manages outbound networking on Workers. Custom HTTP/SOCKS5 proxies and local WARP tunnels are available only on self-hosted Node, Docker, or Termux runtimes.'
  };
}
