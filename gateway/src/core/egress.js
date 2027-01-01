/**
 * Zero-dependency Node.js outbound proxy dispatcher & handshake probe.
 * Supports:
 *   - HTTP / HTTPS CONNECT proxies (with optional Basic Proxy-Authorization)
 *   - SOCKS5 / SOCKS5H proxies (RFC 1928 + RFC 1929 username/password auth)
 * Returns standard Web `Response` objects (including streaming bodies for SSE).
 * Never imported by the Cloudflare Worker bundle; local-server.mjs injects it on `env`.
 */
import net from 'node:net';
import tls from 'node:tls';
import { parseProxyUrl } from './egress-policy.js';

function createSocketReader(socket) {
  let buffer = Buffer.alloc(0);
  let closed = false;
  let error = null;
  const waiters = [];

  const wake = () => {
    while (waiters.length) {
      const w = waiters[0];
      if (w.type === 'bytes' && buffer.length >= w.count) {
        waiters.shift();
        const out = buffer.subarray(0, w.count);
        buffer = buffer.subarray(w.count);
        w.resolve(out);
      } else if (w.type === 'delim') {
        const idx = buffer.indexOf(w.delim);
        if (idx !== -1) {
          waiters.shift();
          const out = buffer.subarray(0, idx + w.delim.length);
          buffer = buffer.subarray(idx + w.delim.length);
          w.resolve(out);
        } else if (error || closed) {
          waiters.shift();
          w.reject(error || new Error('Connection closed before delimiter'));
        } else {
          break;
        }
      } else if (w.type === 'bytes' && (error || closed)) {
        waiters.shift();
        w.reject(error || new Error('Connection closed unexpectedly'));
      } else {
        break;
      }
    }
  };

  const onData = (chunk) => {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : Buffer.from(chunk);
    wake();
  };
  const onError = (err) => { error = err; wake(); };
  const onClose = () => { closed = true; wake(); };

  socket.on('data', onData);
  socket.on('error', onError);
  socket.on('close', onClose);

  return {
    readBytes(count) {
      return new Promise((resolve, reject) => {
        waiters.push({ type: 'bytes', count, resolve, reject });
        wake();
      });
    },
    readUntil(delimBuf, maxBytes = 65536) {
      return new Promise((resolve, reject) => {
        if (buffer.length > maxBytes && buffer.indexOf(delimBuf) === -1) {
          return reject(new Error('Header exceeds max allowed size'));
        }
        waiters.push({ type: 'delim', delim: delimBuf, resolve, reject });
        wake();
      });
    },
    detach() {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
      return buffer;
    }
  };
}

function connectRawSocket({ host, port, useTls, timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    let settled = false;
    const done = (err, sock) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) {
        if (sock) sock.destroy();
        reject(err);
      } else {
        resolve(sock);
      }
    };
    const sock = useTls
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });
    const timer = setTimeout(() => done(new Error(`Proxy connection timeout (${timeoutMs}ms)`), sock), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    const onAbort = () => done(Object.assign(new Error('Aborted'), { name: 'AbortError' }), sock);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    sock.once(useTls ? 'secureConnect' : 'connect', () => done(null, sock));
    sock.once('error', err => done(err, sock));
  });
}

async function socks5Handshake(socket, proxy, targetHost, targetPort) {
  const reader = createSocketReader(socket);
  try {
    const methods = proxy.hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
    socket.write(methods);
    const greet = await reader.readBytes(2);
    if (greet[0] !== 0x05) throw new Error(`Invalid SOCKS5 version reply: ${greet[0]}`);
    if (greet[1] === 0xff) throw new Error('SOCKS5 proxy rejected authentication methods');
    if (greet[1] === 0x02) {
      const userBuf = Buffer.from(proxy.username || '', 'utf8');
      const passBuf = Buffer.from(proxy.password || '', 'utf8');
      if (userBuf.length > 255 || passBuf.length > 255) throw new Error('SOCKS5 credentials too long');
      socket.write(Buffer.concat([
        Buffer.from([0x01, userBuf.length]),
        userBuf,
        Buffer.from([passBuf.length]),
        passBuf
      ]));
      const authRep = await reader.readBytes(2);
      if (authRep[1] !== 0x00) throw new Error('SOCKS5 authentication failed');
    } else if (greet[1] !== 0x00) {
      throw new Error(`Unsupported SOCKS5 auth method selected: ${greet[1]}`);
    }

    if (targetHost) {
      const hostBuf = Buffer.from(targetHost, 'utf8');
      if (hostBuf.length > 255) throw new Error('Target hostname too long for SOCKS5');
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(targetPort, 0);
      socket.write(Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
        hostBuf,
        portBuf
      ]));
      const repHead = await reader.readBytes(4);
      if (repHead[0] !== 0x05 || repHead[1] !== 0x00) {
        throw new Error(`SOCKS5 CONNECT failed (code ${repHead[1]})`);
      }
      const atyp = repHead[3];
      if (atyp === 0x01) await reader.readBytes(6);      // IPv4 + port
      else if (atyp === 0x04) await reader.readBytes(18); // IPv6 + port
      else if (atyp === 0x03) {
        const len = (await reader.readBytes(1))[0];
        await reader.readBytes(len + 2);
      }
    }
    reader.detach();
  } catch (err) {
    reader.detach();
    throw err;
  }
}

async function httpConnectHandshake(socket, proxy, targetHost, targetPort) {
  const reader = createSocketReader(socket);
  try {
    const authHeader = proxy.hasAuth
      ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.username}:${proxy.password}`).toString('base64')}\r\n`
      : '';
    const hostPort = targetHost.includes(':') ? `[${targetHost}]:${targetPort}` : `${targetHost}:${targetPort}`;
    socket.write(`CONNECT ${hostPort} HTTP/1.1\r\nHost: ${hostPort}\r\n${authHeader}Connection: close\r\n\r\n`);
    const headBuf = await reader.readUntil(Buffer.from('\r\n\r\n'), 16384);
    const statusLine = headBuf.toString('latin1').split('\r\n')[0] || '';
    const match = /^HTTP\/\d\.\d\s+(\d{3})/.exec(statusLine);
    const code = match ? Number(match[1]) : 0;
    if (code < 200 || code >= 300) {
      throw new Error(`HTTP proxy CONNECT failed: ${statusLine || 'invalid response'}`);
    }
    return reader.detach();
  } catch (err) {
    reader.detach();
    throw err;
  }
}

function parseHttpHeaders(rawHead) {
  const lines = rawHead.split('\r\n');
  const statusLine = lines.shift() || 'HTTP/1.1 502 Bad Gateway';
  const m = /^HTTP\/\d\.\d\s+(\d{3})(?:\s+(.*))?$/.exec(statusLine);
  const status = m ? Number(m[1]) : 502;
  const statusText = m ? (m[2] || '') : '';
  const headers = new Headers();
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1).trim();
    headers.append(key, val);
  }
  return { status, statusText, headers };
}

function decodeChunkedStream(reader, onDone) {
  return new ReadableStream({
    async pull(controller) {
      try {
        const sizeLineBuf = await reader.readUntil(Buffer.from('\r\n'), 4096);
        const sizeHex = sizeLineBuf.toString('latin1').trim().split(';')[0];
        const size = parseInt(sizeHex, 16);
        if (!Number.isFinite(size) || size < 0) throw new Error('Invalid chunk size');
        if (size === 0) {
          // Consume trailing CRLF after last chunk
          await reader.readUntil(Buffer.from('\r\n'), 4096).catch(() => {});
          controller.close();
          onDone();
          return;
        }
        const chunk = await reader.readBytes(size);
        await reader.readBytes(2); // trailing CRLF
        controller.enqueue(new Uint8Array(chunk));
      } catch (err) {
        onDone();
        controller.error(err);
      }
    },
    cancel() {
      onDone();
    }
  });
}

function makeHttpBodyStream(socket, leftover, headers) {
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try { socket.destroy(); } catch {}
  };

  const transferEncoding = (headers.get('transfer-encoding') || '').toLowerCase();
  const contentLengthRaw = headers.get('content-length');
  const contentLength = contentLengthRaw !== null ? Number(contentLengthRaw) : null;

  if (transferEncoding.includes('chunked')) {
    if (leftover?.length) socket.unshift(leftover);
    const reader = createSocketReader(socket);
    return decodeChunkedStream(reader, cleanup);
  }

  return new ReadableStream({
    start(controller) {
      let remaining = Number.isFinite(contentLength) && contentLength >= 0 ? contentLength : Infinity;
      const emit = (chunk) => {
        if (!chunk || chunk.length === 0) return;
        const slice = remaining < chunk.length ? chunk.subarray(0, remaining) : chunk;
        if (slice.length > 0) {
          controller.enqueue(new Uint8Array(slice));
          remaining -= slice.length;
        }
        if (remaining <= 0) {
          controller.close();
          cleanup();
        }
      };
      if (leftover?.length) emit(leftover);
      if (remaining <= 0) return;
      socket.on('data', emit);
      socket.once('end', () => {
        if (!cleaned) { controller.close(); cleanup(); }
      });
      socket.once('error', err => {
        if (!cleaned) { controller.error(err); cleanup(); }
      });
    },
    cancel() {
      cleanup();
    }
  });
}

/**
 * Perform a single HTTP/HTTPS request through an explicit HTTP/HTTPS or SOCKS5 proxy URL.
 */
export async function fetchViaEgressProxy(proxyUrl, url, init = {}) {
  const proxy = parseProxyUrl(proxyUrl);
  if (!proxy.ok || proxy.empty) {
    throw new Error(proxy.error || 'Egress proxy URL is empty');
  }
  const target = new URL(String(url));
  const targetIsTls = target.protocol === 'https:';
  const targetPort = target.port ? Number(target.port) : (targetIsTls ? 443 : 80);
  const timeoutMs = Number(init.timeoutMs) || 30_000;
  const signal = init.signal || null;

  const rawSock = await connectRawSocket({
    host: proxy.hostname,
    port: proxy.port,
    useTls: proxy.protocol === 'https',
    timeoutMs,
    signal
  });

  let tunnelSock = rawSock;
  let extra = Buffer.alloc(0);
  try {
    if (proxy.protocol === 'socks5' || proxy.protocol === 'socks5h') {
      await socks5Handshake(rawSock, proxy, target.hostname, targetPort);
    } else {
      extra = await httpConnectHandshake(rawSock, proxy, target.hostname, targetPort);
    }
    if (targetIsTls) {
      tunnelSock = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: rawSock, servername: target.hostname });
        s.once('secureConnect', () => resolve(s));
        s.once('error', reject);
      });
    }
  } catch (err) {
    rawSock.destroy();
    throw err;
  }

  if (signal) {
    const onAbort = () => tunnelSock.destroy(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    if (signal.aborted) {
      onAbort();
      throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    }
    signal.addEventListener('abort', onAbort, { once: true });
    tunnelSock.once('close', () => signal.removeEventListener('abort', onAbort));
  }

  const method = String(init.method || 'GET').toUpperCase();
  const reqHeaders = new Headers(init.headers || {});
  const hostHeader = target.port ? `${target.hostname}:${target.port}` : target.hostname;
  if (!reqHeaders.has('host')) reqHeaders.set('host', hostHeader);
  reqHeaders.set('connection', 'close');

  let bodyBuf = null;
  if (init.body !== undefined && init.body !== null) {
    if (typeof init.body === 'string') bodyBuf = Buffer.from(init.body, 'utf8');
    else if (Buffer.isBuffer(init.body)) bodyBuf = init.body;
    else if (init.body instanceof Uint8Array) bodyBuf = Buffer.from(init.body);
    else bodyBuf = Buffer.from(String(init.body), 'utf8');
    if (!reqHeaders.has('content-length')) reqHeaders.set('content-length', String(bodyBuf.length));
  }

  const reqPath = `${target.pathname || '/'}${target.search || ''}`;
  let head = `${method} ${reqPath} HTTP/1.1\r\n`;
  for (const [k, v] of reqHeaders.entries()) head += `${k}: ${v}\r\n`;
  head += '\r\n';
  tunnelSock.write(head);
  if (bodyBuf?.length) tunnelSock.write(bodyBuf);

  if (extra?.length) tunnelSock.unshift(extra);
  const reader = createSocketReader(tunnelSock);
  let respHeadBuf;
  try {
    respHeadBuf = await reader.readUntil(Buffer.from('\r\n\r\n'), 65536);
  } catch (err) {
    reader.detach();
    tunnelSock.destroy();
    throw err;
  }
  const leftover = reader.detach();
  const { status, statusText, headers } = parseHttpHeaders(respHeadBuf.toString('latin1').slice(0, -4));
  const noBody = status === 204 || status === 304 || method === 'HEAD';
  if (noBody) {
    tunnelSock.destroy();
    return new Response(null, { status, statusText, headers });
  }
  const stream = makeHttpBodyStream(tunnelSock, leftover, headers);
  return new Response(stream, { status, statusText, headers });
}

/**
 * Live connectivity + protocol handshake probe for an egress proxy URL.
 */
export async function probeEgressProxy(proxyUrl, { timeoutMs = 5000 } = {}) {
  const proxy = parseProxyUrl(proxyUrl);
  if (!proxy.ok || proxy.empty) {
    return { ok: false, code: proxy.code || 'invalid_proxy_url', error: proxy.error || 'Proxy URL is empty' };
  }
  const started = Date.now();
  let socket = null;
  try {
    socket = await connectRawSocket({
      host: proxy.hostname,
      port: proxy.port,
      useTls: proxy.protocol === 'https',
      timeoutMs
    });
    if (proxy.protocol === 'socks5' || proxy.protocol === 'socks5h') {
      await socks5Handshake(socket, proxy, null, 0);
    }
    return {
      ok: true,
      protocol: proxy.protocol,
      host: proxy.hostname,
      port: proxy.port,
      hasAuth: proxy.hasAuth,
      latencyMs: Date.now() - started
    };
  } catch (err) {
    return {
      ok: false,
      code: 'proxy_probe_failed',
      protocol: proxy.protocol,
      host: proxy.hostname,
      port: proxy.port,
      error: err?.message || String(err)
    };
  } finally {
    if (socket) {
      try { socket.destroy(); } catch {}
    }
  }
}
