/**
 * Local model provider configuration, keyless discovery, auto-free classification,
 * inference routing, cloud https:// enforcement, and deletion tests.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import worker from '../src/worker.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS ${name}`);
}

const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.end(JSON.stringify({
      object: 'list',
      data: [
        { id: 'llama3.2:latest', object: 'model' },
        { id: 'qwen2.5-coder:7b', object: 'model' }
      ]
    }));
    return;
  }
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      res.end(JSON.stringify({
        id: 'chatcmpl_local',
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: parsed.model || 'llama3.2:latest',
        choices: [{ index: 0, message: { role: 'assistant', content: `LOCAL_OK:${parsed.model}` }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 }
      }));
    });
    return;
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: { message: 'not found' } }));
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const localBase = `http://127.0.0.1:${port}/v1`;
const TOKEN = 'test_local_models_tok_12345';
const auth = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

try {
  const localEnv = { GATEWAY_TOKEN: TOKEN, DEPLOY_MODE: 'local', ALLOW_INSECURE_CUSTOM: '1' };
  const cloudEnv = { GATEWAY_TOKEN: TOKEN };

  await test('GET /v1/admin/local-models returns presets and mode flags', async () => {
    const res = await worker.fetch(new Request('https://gw.test/v1/admin/local-models', { headers: auth }), localEnv);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.localhostAllowed, true);
    assert.ok(json.presets.some(p => p.id === 'ollama_local'));
    assert.ok(json.presets.some(p => p.id === 'lmstudio'));
    assert.ok(json.presets.some(p => p.id === 'llamacpp'));
    assert.ok(json.presets.some(p => p.id === 'remote_tunnel'));
  });

  await test('Cloud mode rejects http://127.0.0.1 local runner cleanly (400)', async () => {
    const res = await worker.fetch(new Request('https://gw.test/v1/admin/providers', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ id: 'ollama_local', label: 'Ollama', protocol: 'openai', baseUrl: localBase, local: true, keyless: true })
    }), cloudEnv);
    assert.equal(res.status, 400);
    const json = await res.json();
    assert.equal(json.error.code, 'insecure_custom_url');
  });

  await test('Local mode saves keyless runner, discovers & auto-classifies models as free, serves chat, and deletes cleanly', async () => {
    // 1. Save keyless local runner
    const saveRes = await worker.fetch(new Request('https://gw.test/v1/admin/providers', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        id: 'ollama_qa',
        label: 'Ollama QA',
        protocol: 'openai',
        baseUrl: localBase,
        enabled: true,
        local: true,
        keyless: true
      })
    }), localEnv);
    assert.equal(saveRes.status, 200);

    // 2. Discover models via local-models/discover
    const discRes = await worker.fetch(new Request('https://gw.test/v1/admin/local-models/discover', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ provider: 'ollama_qa' })
    }), localEnv);
    assert.equal(discRes.status, 200);
    const disc = await discRes.json();
    assert.equal(disc.discovered, 2);
    assert.deepEqual(disc.models.sort(), ['llama3.2:latest', 'qwen2.5-coder:7b']);

    // 3. Discovered models must appear in /v1/models as free
    const mRes = await worker.fetch(new Request('https://gw.test/v1/models', { headers: auth }), localEnv);
    const mJson = await mRes.json();
    const llama = mJson.data.find(m => m.id === 'llama3.2:latest');
    assert.ok(llama, 'llama3.2:latest should be visible in /v1/models');
    assert.equal(llama.tier, 'free');

    // 4. Route real inference to the keyless local model
    const chatRes = await worker.fetch(new Request('https://gw.test/v1/chat/completions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ model: 'ollama_qa/llama3.2:latest', messages: [{ role: 'user', content: 'hi' }] })
    }), localEnv);
    assert.equal(chatRes.status, 200);
    const chatJson = await chatRes.json();
    assert.equal(chatJson.choices[0].message.content, 'LOCAL_OK:llama3.2:latest');
    assert.equal(chatRes.headers.get('x-sentient-provider'), 'ollama_qa');

    // 5. Delete cleanly
    const delRes = await worker.fetch(new Request('https://gw.test/v1/admin/providers/ollama_qa', { method: 'DELETE', headers: auth }), localEnv);
    assert.equal(delRes.status, 200);
    const delMiss = await worker.fetch(new Request('https://gw.test/v1/admin/providers/ollama_qa', { method: 'DELETE', headers: auth }), localEnv);
    assert.equal(delMiss.status, 404);
  });
} finally {
  await new Promise(resolve => server.close(resolve));
}

console.log(`\n${passed}/${passed} local model tests passed`);
