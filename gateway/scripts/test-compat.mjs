/**
 * Universal market API compatibility tests:
 *  - OpenAI Responses API (/v1/responses JSON + typed SSE + function_call)
 *  - OpenAI Legacy Completions (/v1/completions JSON + SSE)
 *  - Anthropic Token Count (/v1/messages/count_tokens)
 *  - Google Gemini v1beta (/v1beta/models, :generateContent, :streamGenerateContent?alt=sse, JSON array, :countTokens)
 *  - Ollama Native REST (/api/version, /api/tags, /api/chat NDJSON & JSON, /api/generate NDJSON & JSON)
 *  - Header auth (x-goog-api-key) + CORS preflight headers
 */
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {
  compatEstimatePayloadTokens,
  compatResponsesToOpenAIRequest,
  compatOpenAIToResponsesJson,
  compatOpenAIStreamToResponsesStream,
  compatCompletionsToOpenAIRequest,
  compatOpenAIToCompletionsJson,
  compatListGeminiModels,
  compatGeminiToOpenAIRequest,
  compatOpenAIToGeminiJson,
  compatOpenAIStreamToGeminiStream,
  compatListOllamaTags,
  compatOllamaToOpenAIRequest,
  compatOpenAIToOllamaJson,
  compatOpenAIStreamToOllamaStream
} from '../src/core/compat.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS ${name}`);
}

function makeMockOpenAISseResponse(deltas, finishReason = 'stop', model = 'test-model', toolDeltas = []) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const d of deltas) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id: 'c1', model, choices: [{ index: 0, delta: { content: d }, finish_reason: null }] })}\n\n`));
      }
      for (const td of toolDeltas) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id: 'c1', model, choices: [{ index: 0, delta: { tool_calls: [td] }, finish_reason: null }] })}\n\n`));
      }
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id: 'c1', model, choices: [{ index: 0, delta: {}, finish_reason: finishReason }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    }
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream', 'X-Sentient-Provider': 'mock' } });
}

await test('OpenAI Responses request/response mapping (incl. function_call & output)', async () => {
  const oaiReq = compatResponsesToOpenAIRequest({
    model: 'auto',
    instructions: 'Be brief.',
    input: [
      { role: 'user', content: [{ type: 'input_text', text: 'Weather?' }] },
      { type: 'function_call', call_id: 'call_1', name: 'get_weather', arguments: '{"city":"Paris"}' },
      { type: 'function_call_output', call_id: 'call_1', output: '{"temp":20}' }
    ],
    tools: [{ type: 'function', name: 'get_weather', description: 'Get weather', parameters: { type: 'object', properties: {} }, strict: true }],
    max_output_tokens: 120,
    text: { format: { type: 'json_object' } }
  });
  assert.equal(oaiReq.messages[0].role, 'system');
  assert.equal(oaiReq.messages[2].tool_calls[0].id, 'call_1');
  assert.equal(oaiReq.messages[3].role, 'tool');
  assert.equal(oaiReq.max_tokens, 120);
  assert.equal(oaiReq.response_format.type, 'json_object');
  assert.equal(oaiReq.tools[0].function.name, 'get_weather');

  const respJson = compatOpenAIToResponsesJson({
    model: 'test-m',
    choices: [{
      finish_reason: 'stop',
      message: {
        content: 'Sunny',
        tool_calls: [{ id: 'call_2', function: { name: 'ping', arguments: '{"a":1}' } }]
      }
    }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 }
  });
  assert.equal(respJson.object, 'response');
  assert.equal(respJson.status, 'completed');
  assert.equal(respJson.output_text, 'Sunny');
  assert.equal(respJson.output[1].type, 'function_call');
  assert.equal(respJson.usage.input_tokens, 12);
});

await test('OpenAI Responses SSE stream emits typed lifecycle events + tool deltas', async () => {
  const sseRes = compatOpenAIStreamToResponsesStream(
    makeMockOpenAISseResponse(['Hello ', 'world'], 'stop', 'm1', [
      { index: 0, id: 'call_9', function: { name: 'lookup', arguments: '{"q":' } },
      { index: 0, function: { arguments: '"hi"}' } }
    ]),
    'm1'
  );
  assert.ok(sseRes.headers.get('content-type').includes('text/event-stream'));
  const text = await sseRes.text();
  assert.ok(text.includes('event: response.created'));
  assert.ok(text.includes('event: response.output_text.delta'));
  assert.ok(text.includes('event: response.function_call_arguments.delta'));
  assert.ok(text.includes('event: response.function_call_arguments.done'));
  assert.ok(text.includes('event: response.completed'));
  assert.ok(text.includes('"output_text":"Hello world"'));
});

await test('OpenAI Legacy Completions JSON mapping', async () => {
  const req = compatCompletionsToOpenAIRequest({ model: 'auto', prompt: ['line1', 'line2'], max_tokens: 32 });
  assert.equal(req.messages[0].content, 'line1\nline2');
  const out = compatOpenAIToCompletionsJson({ model: 'm1', choices: [{ message: { content: 'done' }, finish_reason: 'stop' }], usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } });
  assert.equal(out.object, 'text_completion');
  assert.equal(out.choices[0].text, 'done');
});

await test('Google Gemini v1beta models, generateContent, SSE & JSON-array streams', async () => {
  const list = compatListGeminiModels({ data: [{ id: 'g1', owned_by: 'gemini', tier: 'free', context_length: 64000 }] });
  assert.equal(list.models[0].name, 'models/g1');
  assert.ok(list.models[0].supportedGenerationMethods.includes('generateContent'));

  const req = compatGeminiToOpenAIRequest({
    systemInstruction: { parts: [{ text: 'System rule' }] },
    contents: [
      { role: 'user', parts: [{ text: 'Hi' }] },
      { role: 'model', parts: [{ functionCall: { name: 'fn', args: { x: 1 } } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'fn', response: { ok: true } } }] }
    ],
    generationConfig: { maxOutputTokens: 50, temperature: 0.3, responseMimeType: 'application/json' },
    tools: [{ functionDeclarations: [{ name: 'fn', description: 'demo', parameters: { type: 'object' } }] }]
  }, 'g1');
  assert.equal(req.messages[0].role, 'system');
  assert.equal(req.messages[2].tool_calls[0].function.name, 'fn');
  assert.equal(req.messages[3].role, 'tool');
  assert.equal(req.response_format.type, 'json_object');

  const gemJson = compatOpenAIToGeminiJson({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } });
  assert.equal(gemJson.candidates[0].content.parts[0].text, 'ok');
  assert.equal(gemJson.candidates[0].finishReason, 'STOP');

  const sseTxt = await compatOpenAIStreamToGeminiStream(makeMockOpenAISseResponse(['A', 'B']), true).text();
  assert.ok(sseTxt.includes('data: ') && sseTxt.includes('"text":"A"') && sseTxt.includes('"finishReason":"STOP"'));

  const arrJson = await compatOpenAIStreamToGeminiStream(makeMockOpenAISseResponse(['A', 'B']), false).json();
  assert.ok(Array.isArray(arrJson) && arrJson.length === 3 && arrJson[2].candidates[0].finishReason === 'STOP');
});

await test('Ollama Native REST tags, chat/generate JSON & NDJSON streams', async () => {
  const tags = compatListOllamaTags({ data: [{ id: 'qwen', owned_by: 'groq', tier: 'free' }] });
  assert.equal(tags.models[0].name, 'qwen');

  const chatReq = compatOllamaToOpenAIRequest({ model: 'qwen', messages: [{ role: 'user', content: 'Hi' }], options: { num_predict: 64 } }, false);
  assert.equal(chatReq.stream, true);
  assert.equal(chatReq.max_tokens, 64);

  const genJson = compatOpenAIToOllamaJson({ model: 'qwen', choices: [{ message: { content: '42' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2 } }, 'qwen', true);
  assert.equal(genJson.response, '42');
  assert.equal(genJson.done, true);

  const ndjson = await compatOpenAIStreamToOllamaStream(makeMockOpenAISseResponse(['Hi', '!']), 'qwen', false).text();
  const lines = ndjson.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines.length, 3);
  assert.equal(lines[0].message.content, 'Hi');
  assert.equal(lines[0].done, false);
  assert.equal(lines[2].done, true);
  assert.equal(lines[2].done_reason, 'stop');
});

await test('Worker HTTP integration: /api/version, /v1/messages/count_tokens, /v1beta/models, /api/tags, x-goog-api-key & CORS', async () => {
  const env = { GATEWAY_TOKEN: 'test_tok_compat_123456', GROQ_KEYS: 'gsk_dummy_key_for_test' };

  const ver = await worker.fetch(new Request('https://gw.test/api/version'), env);
  assert.equal(ver.status, 200);
  assert.equal((await ver.json()).version, '0.5.7');

  // CORS allows SDK headers
  const pre = await worker.fetch(new Request('https://gw.test/v1beta/models', { method: 'OPTIONS', headers: { Origin: 'https://app.test' } }), env);
  assert.equal(pre.status, 204);
  const allow = pre.headers.get('access-control-allow-headers') || '';
  assert.ok(allow.includes('X-Goog-Api-Key') && allow.includes('anthropic-version') && allow.includes('openai-beta'));

  // Auth required on protected compat routes
  assert.equal((await worker.fetch(new Request('https://gw.test/api/tags'), env)).status, 401);
  assert.equal((await worker.fetch(new Request('https://gw.test/v1beta/models'), env)).status, 401);

  // x-goog-api-key header auth works
  const gModels = await worker.fetch(new Request('https://gw.test/v1beta/models', { headers: { 'x-goog-api-key': env.GATEWAY_TOKEN } }), env);
  assert.equal(gModels.status, 200);
  const gmJson = await gModels.json();
  assert.ok(Array.isArray(gmJson.models));

  const gCount = await worker.fetch(new Request('https://gw.test/v1beta/models/auto:countTokens', {
    method: 'POST',
    headers: { 'x-goog-api-key': env.GATEWAY_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text: 'Hello Gemini world' }] }] })
  }), env);
  assert.equal(gCount.status, 200);
  assert.ok((await gCount.json()).totalTokens > 0);

  const aCount = await worker.fetch(new Request('https://gw.test/v1/messages/count_tokens', {
    method: 'POST',
    headers: { 'x-api-key': env.GATEWAY_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'auto', system: 'Be nice', messages: [{ role: 'user', content: 'Hello Claude!' }] })
  }), env);
  assert.equal(aCount.status, 200);
  assert.ok((await aCount.json()).input_tokens > 0);

  const tags = await worker.fetch(new Request('https://gw.test/api/tags', { headers: { Authorization: `Bearer ${env.GATEWAY_TOKEN}` } }), env);
  assert.equal(tags.status, 200);
  assert.ok(Array.isArray((await tags.json()).models));

  assert.ok(compatEstimatePayloadTokens({ input: 'hello world' }) >= 3);
});

console.log(`\n${passed}/${passed} compat tests passed`);
