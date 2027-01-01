/**
 * End-to-end tests for optional self-hosted outbound egress proxy support:
 * - Real local HTTP CONNECT proxy (with Basic Proxy-Authorization)
 * - Real local SOCKS5 proxy (RFC 1928 + RFC 1929 username/password auth)
 * - Direct loopback bypass (bypassLocal=true)
 * - Proxy URL validation & password masking
 * - Admin API routes (/v1/admin/egress & /v1/admin/egress/test): honest rejection on Workers, live save/mask/probe on Local Node
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';

import worker from '../src/worker.js';
import { resetStoreCache } from '../src/core/state.js';
import { maskProxyUrl, parseProxyUrl, shouldUseEgressProxy } from '../src/core/egress-policy.js';
import { fetchViaEgressProxy, probeEgressProxy } from '../src/core/egress.js';

let passed = 0;
async function test(label, fn) {
  await fn();
  passed += 1;
  console.log(`PASS ${label}`);
}

function listen(server) {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function closeServer(server) {
  return new Promise(resolve => server.close(() => resolve()));
}

function createHttpConnectProxy({ expectedUser, expectedPass }) {
  const hits = [];
  const server = http.createServer((_req, res) => { res.writeHead(405); res.end(); });
  server.on('connect', (req, clientSocket, head) => {
    hits.push(req.url);
    if (expectedUser) {
      const auth = req.headers['proxy-authorization'] || '';
      const expected = 'Basic ' + Buffer.from(`${expectedUser}:${expectedPass}`).toString('base64');
      if (auth !== expected) {
        clientSocket.write('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
        clientSocket.destroy();
        return;
      }
    }
    const [host, portStr] = String(req.url).split(':');
    const port = Number(portStr) || 80;
    const upstream = net.connect(port, host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on('error', () => {
      clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      clientSocket.destroy();
    });
    clientSocket.on('error', () => upstream.destroy());
  });
  return { server, hits };
}

function createSocks5Proxy({ expectedUser, expectedPass }) {
  const hits = [];
  const server = net.createServer(client => {
    let stage = 'greet';
    let buf = Buffer.alloc(0);
    let upstream = null;

    const process = () => {
      if (stage === 'greet' && buf.length >= 2) {
        const nmethods = buf[1];
        if (buf.length < 2 + nmethods) return;
        const methods = buf.subarray(2, 2 + nmethods);
        buf = buf.subarray(2 + nmethods);
        if (expectedUser) {
          if (methods.includes(0x02)) {
            client.write(Buffer.from([0x05, 0x02]));
            stage = 'auth';
          } else {
            client.write(Buffer.from([0x05, 0xff]));
            client.destroy();
            return;
          }
        } else {
          client.write(Buffer.from([0x05, 0x00]));
          stage = 'req';
        }
      }
      if (stage === 'auth' && buf.length >= 2) {
        const ulen = buf[1];
        if (buf.length < 2 + ulen + 1) return;
        const user = buf.subarray(2, 2 + ulen).toString('utf8');
        const plen = buf[2 + ulen];
        if (buf.length < 3 + ulen + plen) return;
        const pass = buf.subarray(3 + ulen, 3 + ulen + plen).toString('utf8');
        buf = buf.subarray(3 + ulen + plen);
        if (user === expectedUser && pass === expectedPass) {
          client.write(Buffer.from([0x01, 0x00]));
          stage = 'req';
        } else {
          client.write(Buffer.from([0x01, 0x01]));
          client.destroy();
          return;
        }
      }
      if (stage === 'req' && buf.length >= 4) {
        const atyp = buf[3];
        let host = null;
        let offset = 4;
        if (atyp === 0x03) {
          if (buf.length < 5) return;
          const len = buf[4];
          if (buf.length < 5 + len + 2) return;
          host = buf.subarray(5, 5 + len).toString('utf8');
          offset = 5 + len;
        } else {
          client.write(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          client.destroy();
          return;
        }
        const port = buf.readUInt16BE(offset);
        buf = buf.subarray(offset + 2);
        hits.push(`${host}:${port}`);
        stage = 'pipe';
        upstream = net.connect(port, host, () => {
          client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
          if (buf.length) upstream.write(buf);
          upstream.pipe(client);
          client.pipe(upstream);
        });
        upstream.on('error', () => {
          client.write(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          client.destroy();
        });
      }
    };

    client.on('data', chunk => {
      if (stage === 'pipe') return;
      buf = Buffer.concat([buf, chunk]);
      process();
    });
    client.on('error', () => { if (upstream) upstream.destroy(); });
  });
  return { server, hits };
}

async function run() {
  const target = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, method: req.method, path: req.url, body, auth: req.headers.authorization || null }));
  });
  const targetPort = await listen(target);
  const httpProxy = createHttpConnectProxy({ expectedUser: 'alice', expectedPass: 's3cr3t' });
  const httpProxyPort = await listen(httpProxy.server);
  const socksProxy = createSocks5Proxy({ expectedUser: 'warp', expectedPass: 'tok123' });
  const socksPort = await listen(socksProxy.server);

  try {
    await test('parseProxyUrl & maskProxyUrl validate protocols and scrub passwords', async () => {
      assert.equal(parseProxyUrl('ftp://1.2.3.4:21').ok, false);
      assert.equal(parseProxyUrl('socks5://127.0.0.1:40000').ok, true);
      assert.equal(parseProxyUrl('http://user:supersecret@proxy.local:8080').ok, true);
      assert.equal(maskProxyUrl('http://user:supersecret@proxy.local:8080'), 'http://***:***@proxy.local:8080');
      assert.equal(maskProxyUrl('socks5://127.0.0.1:40000'), 'socks5://127.0.0.1:40000');
      assert.equal(shouldUseEgressProxy({ enabled: true, proxyUrl: 'socks5://127.0.0.1:40000', bypassLocal: true, providers: [] }, 'ollama', 'http://127.0.0.1:11434/v1'), false);
      assert.equal(shouldUseEgressProxy({ enabled: true, proxyUrl: 'socks5://127.0.0.1:40000', bypassLocal: true, providers: [] }, 'groq', 'https://api.groq.com/openai/v1'), true);
      assert.equal(shouldUseEgressProxy({ enabled: true, proxyUrl: 'socks5://127.0.0.1:40000', bypassLocal: true, providers: ['gemini'] }, 'groq', 'https://api.groq.com/openai/v1'), false);
    });

    await test('fetchViaEgressProxy forwards POST JSON through authenticated HTTP CONNECT proxy', async () => {
      const proxyUrl = `http://alice:s3cr3t@127.0.0.1:${httpProxyPort}`;
      const res = await fetchViaEgressProxy(proxyUrl, `http://127.0.0.1:${targetPort}/v1/echo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer upstream_tok' },
        body: JSON.stringify({ hello: 'http_proxy' })
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(data.method, 'POST');
      assert.equal(data.auth, 'Bearer upstream_tok');
      assert.equal(JSON.parse(data.body).hello, 'http_proxy');
      assert.ok(httpProxy.hits.includes(`127.0.0.1:${targetPort}`));

      // Bad proxy password fails cleanly
      await assert.rejects(() => fetchViaEgressProxy(`http://alice:wrong@127.0.0.1:${httpProxyPort}`, `http://127.0.0.1:${targetPort}/`));
    });

    await test('fetchViaEgressProxy forwards POST JSON through authenticated SOCKS5 proxy (RFC 1928/1929)', async () => {
      const proxyUrl = `socks5://warp:tok123@127.0.0.1:${socksPort}`;
      const res = await fetchViaEgressProxy(proxyUrl, `http://127.0.0.1:${targetPort}/v1/socks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hello: 'socks5' })
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(JSON.parse(data.body).hello, 'socks5');
      assert.ok(socksProxy.hits.includes(`127.0.0.1:${targetPort}`));

      // Bad SOCKS5 auth rejected cleanly
      await assert.rejects(() => fetchViaEgressProxy(`socks5://warp:bad@127.0.0.1:${socksPort}`, `http://127.0.0.1:${targetPort}/`));
    });

    await test('probeEgressProxy verifies HTTP and SOCKS5 handshakes and fails on bad auth / closed port', async () => {
      const okSocks = await probeEgressProxy(`socks5://warp:tok123@127.0.0.1:${socksPort}`);
      assert.equal(okSocks.ok, true);
      assert.equal(okSocks.protocol, 'socks5');
      assert.ok(typeof okSocks.latencyMs === 'number');

      const badSocks = await probeEgressProxy(`socks5://warp:wrong@127.0.0.1:${socksPort}`);
      assert.equal(badSocks.ok, false);

      const okHttp = await probeEgressProxy(`http://alice:s3cr3t@127.0.0.1:${httpProxyPort}`);
      assert.equal(okHttp.ok, true);

      const closed = await probeEgressProxy('socks5://127.0.0.1:1', { timeoutMs: 1500 });
      assert.equal(closed.ok, false);
    });

    await test('Admin /v1/admin/egress rejects cleanly on Workers and works + masks on Local Node', async () => {
      resetStoreCache();
      const cloudEnv = { GATEWAY_TOKEN: 'master_tok_123456' };
      const cGet = await worker.fetch(new Request('https://gw.test/v1/admin/egress', {
        headers: { Authorization: 'Bearer master_tok_123456' }
      }), cloudEnv);
      assert.equal(cGet.status, 200);
      const cData = await cGet.json();
      assert.equal(cData.supported, false);

      const cPut = await worker.fetch(new Request('https://gw.test/v1/admin/egress', {
        method: 'PUT',
        headers: { Authorization: 'Bearer master_tok_123456', 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true, proxyUrl: 'socks5://127.0.0.1:40000' })
      }), cloudEnv);
      assert.equal(cPut.status, 400);

      // Local mode
      resetStoreCache();
      const localEnv = {
        GATEWAY_TOKEN: 'master_tok_123456',
        LOCAL_MODE: '1',
        __EGRESS_FETCH: fetchViaEgressProxy,
        __EGRESS_PROBE: probeEgressProxy
      };
      const lPut = await worker.fetch(new Request('http://127.0.0.1/v1/admin/egress', {
        method: 'PUT',
        headers: { Authorization: 'Bearer master_tok_123456', 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true, proxyUrl: `socks5://warp:tok123@127.0.0.1:${socksPort}`, bypassLocal: true, providers: ['groq'] })
      }), localEnv);
      assert.equal(lPut.status, 200);
      const lData = await lPut.json();
      assert.equal(lData.supported, true);
      assert.equal(lData.egress.enabled, true);
      assert.ok(!JSON.stringify(lData).includes('tok123'), 'proxy password must be masked');
      assert.equal(lData.egress.proxyUrlMasked, `socks5://***:***@127.0.0.1:${socksPort}`);

      const lTest = await worker.fetch(new Request('http://127.0.0.1/v1/admin/egress/test', {
        method: 'POST',
        headers: { Authorization: 'Bearer master_tok_123456', 'Content-Type': 'application/json' },
        body: '{}'
      }), localEnv);
      assert.equal(lTest.status, 200);
      const lTestData = await lTest.json();
      assert.equal(lTestData.ok, true);
    });
  } finally {
    await closeServer(target);
    await closeServer(httpProxy.server);
    await closeServer(socksProxy.server);
  }

  console.log(`\n${passed}/${passed} passed`);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
