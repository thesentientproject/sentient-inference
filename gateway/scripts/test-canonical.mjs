#!/usr/bin/env node
/**
 * Offline contract & failover tests for CanonicalMessage IR (gateway/src/core/canonical.js)
 * and protocol adapters (gateway/src/core/adapters.js).
 * Covers eval-fixtures.md F-01A/B/C and F-03A/B, schema strict downgrades, and Workers safety.
 * Run: node gateway/scripts/test-canonical.mjs  (or from gateway/: node scripts/test-canonical.mjs)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANTHROPIC_MAX_STRICT_TOOLS,
  MAX_TOOL_CALL_ID_LENGTH,
  MAX_TOOL_NAME_LENGTH,
  SKIP_THOUGHT_SIGNATURE_VALIDATOR,
  StreamingToolDeltaBuffer,
  anthropicToCanonicalMessages,
  assertValidToolName,
  canonicalResponseFromAnthropic,
  canonicalResponseFromGemini,
  canonicalToAnthropicMessages,
  canonicalToGeminiContents,
  canonicalToOpenAIMessages,
  consumeSseToCanonical,
  createToolCallIdMap,
  downgradeStrictSchema,
  isGemini3PlusModel,
  normalizeToolCallId,
  openAIToCanonicalMessages,
  validateToolName
} from '../src/core/canonical.js';
import {
  anthropicStreamToOpenAIStream,
  anthropicToOpenAIRequest,
  anthropicToOpenAIResponse,
  buildProviderRequest,
  geminiStreamToOpenAIStream,
  geminiToOpenAIResponse,
  openAIStreamToAnthropicStream,
  openAIToAnthropicRequest,
  openAIToGeminiRequest
} from '../src/core/adapters.js';

let passed = 0;

function ok(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  passed++;
}

function eq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`FAIL: ${msg} — got ${a}, expected ${b}`);
  passed++;
}

function match(str, regex, msg) {
  ok(regex.test(String(str)), `${msg} — got ${JSON.stringify(str)}, expected ${regex}`);
}

function sseResponseFromText(text) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      // Split into small chunks to exercise cross-chunk SSE boundary framing.
      const chunkSize = 48;
      for (let i = 0; i < text.length; i += chunkSize) {
        controller.enqueue(encoder.encode(text.slice(i, i + chunkSize)));
      }
      controller.close();
    }
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

// =========================================================================
// 1. Tool-Call ID Normalization (<=40 chars), Reverse Map & Tool Name <=64
// =========================================================================
function testToolIdsAndNames() {
  const already = normalizeToolCallId('call_9f8e7d6c');
  eq(already, 'call_9f8e7d6c', 'existing call_<hash8> preserved idempotently');

  const longId = 'toolu_very_long_provider_identifier_' + 'x'.repeat(50);
  const normA = normalizeToolCallId(longId);
  const normB = normalizeToolCallId(longId);
  eq(normA, normB, 'normalizeToolCallId is deterministic');
  ok(normA.length <= MAX_TOOL_CALL_ID_LENGTH, `normalized id <= ${MAX_TOOL_CALL_ID_LENGTH} chars`);
  match(normA, /^call_[a-f0-9]{8}$/, 'normalized id matches ^call_[a-f0-9]{8}$');

  const idMap = createToolCallIdMap();
  const c1 = idMap.toCanonical('toolu_test_0123456789abcdef');
  const c2 = idMap.toCanonical('srvtoolu_server_9876543210fedcba_extra_long_suffix');
  const c1Again = idMap.toCanonical('toolu_test_0123456789abcdef');
  eq(c1, c1Again, 'idMap returns identical canonical ID for same original ID');
  ok(c1 !== c2, 'distinct original IDs map to distinct canonical IDs');
  eq(idMap.toOriginal(c1), 'toolu_test_0123456789abcdef', 'reverse lookup recovers original toolu_ ID');
  eq(idMap.toOriginal(c2), 'srvtoolu_server_9876543210fedcba_extra_long_suffix', 'reverse lookup recovers srvtoolu_ ID');
  eq(idMap.toOriginal('call_missing0'), null, 'missing canonical ID returns null');

  // Tool name <= 64 char validation
  ok(validateToolName('file_read').ok, 'valid short tool name accepted');
  ok(validateToolName('mcp_server.tool:v1-beta').ok, 'valid namespaced tool name accepted');
  ok(validateToolName('a'.repeat(MAX_TOOL_NAME_LENGTH)).ok, '64-char tool name accepted');
  ok(!validateToolName('a'.repeat(MAX_TOOL_NAME_LENGTH + 1)).ok, '65-char tool name rejected');
  ok(!validateToolName('').ok, 'empty tool name rejected');
  ok(!validateToolName('bad tool name').ok, 'tool name with whitespace rejected');

  let threw = false;
  try {
    assertValidToolName('x'.repeat(65));
  } catch (err) {
    threw = err.code === 'invalid_tool_name';
  }
  ok(threw, 'assertValidToolName throws invalid_tool_name on >64 chars');
}

// =========================================================================
// 2. Fixture F-01A/B/C: Streaming Partial JSON Buffer & Abort Recovery
// =========================================================================
async function testFixturesF01() {
  // F-01A: OpenAI parallel streaming tool deltas
  const f01aSse = [
    'data: {"id":"chatcmpl-test0001","object":"chat.completion.chunk","created":1766750400,"model":"gpt-mock-4","choices":[{"index":0,"delta":{"role":"assistant","content":null,"tool_calls":[{"index":0,"id":"call_test_a1b2c3d4","type":"function","function":{"name":"file_read","arguments":""}}]},"finish_reason":null}]}',
    'data: {"id":"chatcmpl-test0001","object":"chat.completion.chunk","created":1766750400,"model":"gpt-mock-4","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"path\\":\\"src/"}}]},"finish_reason":null}]}',
    'data: {"id":"chatcmpl-test0001","object":"chat.completion.chunk","created":1766750400,"model":"gpt-mock-4","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"index.ts\\"}"}},{"index":1,"id":"call_test_e5f6g7h8","type":"function","function":{"name":"web_search","arguments":"{\\"query\\":\\"node 22\\"}"}}]},"finish_reason":null}]}',
    'data: {"id":"chatcmpl-test0001","object":"chat.completion.chunk","created":1766750400,"model":"gpt-mock-4","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":120,"completion_tokens":38,"total_tokens":158}}',
    'data: [DONE]'
  ].join('\n\n') + '\n\n';

  const resA = consumeSseToCanonical(f01aSse, 'openai');
  eq(resA.complete, true, 'F-01A stream complete');
  eq(resA.incomplete, false, 'F-01A stream not incomplete');
  eq(resA.discardedToolCalls.length, 0, 'F-01A zero discarded tool calls');
  eq(resA.completeToolCalls.length, 2, 'F-01A recovered 2 parallel tool calls');
  eq(resA.completeToolCalls[0].name, 'file_read', 'F-01A tool 0 name');
  eq(JSON.parse(resA.completeToolCalls[0].argsJson), { path: 'src/index.ts' }, 'F-01A tool 0 reassembled JSON');
  eq(resA.completeToolCalls[1].name, 'web_search', 'F-01A tool 1 name');
  eq(JSON.parse(resA.completeToolCalls[1].argsJson), { query: 'node 22' }, 'F-01A tool 1 JSON');
  match(resA.completeToolCalls[0].callId, /^call_[a-f0-9]{8}$/, 'F-01A tool 0 normalized ID');
  eq(resA.usage, { promptTokens: 120, completionTokens: 38, totalTokens: 158 }, 'F-01A usage parsed');

  // Verify openAIStreamToAnthropicStream emits both tool_use blocks for F-01A
  const f01aAnthropicText = await openAIStreamToAnthropicStream(sseResponseFromText(f01aSse), 'claude-mock').text();
  ok(f01aAnthropicText.includes('"name":"file_read"'), 'F-01A OpenAI->Anthropic stream emits file_read');
  ok(f01aAnthropicText.includes('"name":"web_search"'), 'F-01A OpenAI->Anthropic stream emits web_search');
  ok(f01aAnthropicText.includes('"stop_reason":"tool_use"'), 'F-01A OpenAI->Anthropic stream stop_reason tool_use');

  // F-01B: Anthropic extended thinking + fragmented input_json_delta
  const f01bSse = [
    'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_test_0001","type":"message","role":"assistant","model":"claude-mock-sonnet","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":140,"output_tokens":0}}}',
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Checking workspace manifest before editing."}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"SIG_MOCK_ANTHROPIC_OPAQUE_0001"}}',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_test_0123456789abcdef","name":"file_read","input":{}}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"package"}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":".json\\"}"}}',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":64}}',
    'event: message_stop\ndata: {"type":"message_stop"}'
  ].join('\n\n') + '\n\n';

  const resB = consumeSseToCanonical(f01bSse, 'anthropic');
  eq(resB.complete, true, 'F-01B stream complete');
  eq(resB.reasoning.length, 1, 'F-01B preserved 1 thinking block');
  eq(resB.reasoning[0].originProvider, 'anthropic', 'F-01B thinking originProvider');
  eq(resB.reasoning[0].text, 'Checking workspace manifest before editing.', 'F-01B thinking text');
  eq(resB.reasoning[0].signature, 'SIG_MOCK_ANTHROPIC_OPAQUE_0001', 'F-01B thinking signature preserved');
  eq(resB.completeToolCalls.length, 1, 'F-01B 1 tool call');
  eq(resB.completeToolCalls[0].originalId, 'toolu_test_0123456789abcdef', 'F-01B originalId preserved');
  match(resB.completeToolCalls[0].callId, /^call_[a-f0-9]{8}$/, 'F-01B canonical callId normalized');
  eq(JSON.parse(resB.completeToolCalls[0].argsJson), { path: 'package.json' }, 'F-01B fragmented input_json_delta reassembled');

  const f01bOpenAIText = await anthropicStreamToOpenAIStream(sseResponseFromText(f01bSse), 'gpt-mock').text();
  ok(!f01bOpenAIText.includes('SIG_MOCK_ANTHROPIC_OPAQUE_0001'), 'F-01B Anthropic->OpenAI stream strips thinking signature');
  ok(!f01bOpenAIText.includes('Checking workspace manifest'), 'F-01B Anthropic->OpenAI stream does not leak thinking into content');
  ok(f01bOpenAIText.includes('"finish_reason":"tool_calls"'), 'F-01B Anthropic->OpenAI stream finishes with tool_calls');

  // F-01C: Mid-stream truncated partial tool delta ([STREAM_ABORT_EOF])
  const f01cSse =
    'data: {"id":"chatcmpl-test0002","object":"chat.completion.chunk","created":1766750410,"model":"gpt-mock-4","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_test_broken99","type":"function","function":{"name":"file_write","arguments":"{\\"path\\":\\"out.txt\\",\\"con"}}]},"finish_reason":null}]}\n\n[STREAM_ABORT_EOF]\n';

  const resC = consumeSseToCanonical(f01cSse, 'openai');
  eq(resC.complete, false, 'F-01C detected incomplete stream');
  eq(resC.incomplete, true, 'F-01C incomplete flag true');
  eq(resC.completeToolCalls.length, 0, 'F-01C discarded partial tool call (zero executable calls)');
  eq(resC.discardedToolCalls.length, 1, 'F-01C recorded 1 discarded tool call');
  eq(resC.discardedToolCalls[0].name, 'file_write', 'F-01C discarded file_write');
  eq(resC.discardedToolCalls[0].partialJson, '{"path":"out.txt","con', 'F-01C captured partial JSON for diagnostics');
  eq(resC.message.parts.filter(p => p.type === 'tool_call').length, 0, 'F-01C CanonicalMessage omits broken tool_call');

  // Also ensure OpenAI->Anthropic stream adapter discards truncated partial tool call on abrupt EOF
  const f01cNoMarker =
    'data: {"id":"chatcmpl-test0002","object":"chat.completion.chunk","created":1766750410,"model":"gpt-mock-4","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_test_broken99","type":"function","function":{"name":"file_write","arguments":"{\\"path\\":\\"out.txt\\",\\"con"}}]},"finish_reason":null}]}\n\n';
  const f01cAnthropicText = await openAIStreamToAnthropicStream(sseResponseFromText(f01cNoMarker), 'claude-mock').text();
  ok(!f01cAnthropicText.includes('"type":"tool_use"'), 'F-01C OpenAI->Anthropic stream discards aborted partial tool_use');
  ok(!f01cAnthropicText.includes('"stop_reason":"tool_use"'), 'F-01C OpenAI->Anthropic stream does not emit tool_use stop_reason');

  // Ensure Anthropic->OpenAI stream adapter does not emit finish_reason: "tool_calls" on truncated input_json_delta
  const anthTruncated = [
    'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_trunc","type":"message","role":"assistant","model":"claude-mock","content":[],"usage":{"input_tokens":10,"output_tokens":0}}}',
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_trunc","name":"file_write","input":{}}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"out.txt\\",\\"con"}}'
  ].join('\n\n') + '\n\n';
  const anthTruncatedOaiText = await anthropicStreamToOpenAIStream(sseResponseFromText(anthTruncated), 'gpt-mock').text();
  ok(!anthTruncatedOaiText.includes('"finish_reason":"tool_calls"'), 'Anthropic->OpenAI truncated stream does not finalize with tool_calls');
  const anthTruncatedCanon = consumeSseToCanonical(anthTruncated, 'anthropic');
  eq(anthTruncatedCanon.complete, false, 'Anthropic truncated stream detected incomplete by buffer');
  eq(anthTruncatedCanon.completeToolCalls.length, 0, 'Anthropic truncated stream discards partial tool_use');
  eq(anthTruncatedCanon.discardedToolCalls.length, 1, 'Anthropic truncated stream records discarded tool_use');

  // Abrupt EOF even when buffered JSON happens to be syntactically valid but block/stream never closed
  const bufAbrupt = new StreamingToolDeltaBuffer('openai');
  bufAbrupt.pushOpenAIChunk({
    choices: [{
      index: 0,
      delta: {
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_abrupt_1', type: 'function', function: { name: 'file_write', arguments: '{"path":"a.txt"}' } }]
      },
      finish_reason: null
    }]
  });
  const abruptRes = bufAbrupt.finalize({ aborted: true });
  eq(abruptRes.complete, false, 'aborted stream marks incomplete even if partial string parsed');
  eq(abruptRes.completeToolCalls.length, 0, 'aborted stream discards unconfirmed tool call');
  eq(abruptRes.discardedToolCalls.length, 1, 'aborted stream records discarded call');
}

// =========================================================================
// 3. Fixture F-03A/B: Gemini thoughtSignature & Anthropic thinking preservation / stripping
// =========================================================================
function testFixturesF03() {
  // F-03A: Gemini response with thought + functionCall + thoughtSignature
  const f03aGemResponse = {
    candidates: [{
      content: {
        role: 'model',
        parts: [
          { thought: true, text: 'Need to inspect gateway/src/core/router.js first.' },
          {
            functionCall: { name: 'file_read', args: { path: 'gateway/src/core/router.js' } },
            thoughtSignature: 'GEM_THOUGHT_SIG_MOCK_BASE64_AAA111'
          }
        ]
      },
      finishReason: 'STOP'
    }],
    usageMetadata: { promptTokenCount: 210, candidatesTokenCount: 48, totalTokenCount: 258 }
  };

  const canonA = canonicalResponseFromGemini(f03aGemResponse, 'gemini-3-pro');
  eq(canonA.message.parts.length, 2, 'F-03A parsed reasoning + tool_call');
  eq(canonA.message.parts[0].type, 'reasoning', 'F-03A part 0 is reasoning');
  eq(canonA.message.parts[0].originProvider, 'gemini', 'F-03A reasoning originProvider is gemini');
  eq(canonA.message.parts[1].type, 'tool_call', 'F-03A part 1 is tool_call');
  eq(canonA.message.parts[1].thoughtSignature, 'GEM_THOUGHT_SIG_MOCK_BASE64_AAA111', 'F-03A thoughtSignature preserved');

  // Round-trip through OpenAI response format preserves thought_signature for Gemini retry,
  // while buildProviderRequest strips it when targeting OpenAI or Anthropic.
  const oaiFromGem = geminiToOpenAIResponse(f03aGemResponse, 'gemini-3-pro');
  eq(
    oaiFromGem.choices[0].message.tool_calls[0].extra_content?.google?.thought_signature,
    'GEM_THOUGHT_SIG_MOCK_BASE64_AAA111',
    'geminiToOpenAIResponse retains thought_signature in extra_content'
  );

  // F-03B: Turn history in CanonicalMessage IR (supporting `content` as in eval-fixtures.md)
  const turnHistoryCanonical = [
    { role: 'user', content: [{ type: 'text', text: 'Inspect router.js and explain failover.' }] },
    {
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'Need to inspect gateway/src/core/router.js first.', originProvider: 'gemini', signature: 'GEM_THOUGHT_SIG_MOCK_BASE64_AAA111' },
        { type: 'tool_call', callId: 'call_9f8e7d6c', name: 'file_read', argsJson: '{"path":"gateway/src/core/router.js"}', thoughtSignature: 'GEM_THOUGHT_SIG_MOCK_BASE64_AAA111' }
      ]
    },
    {
      role: 'tool',
      content: [{ type: 'tool_result', callId: 'call_9f8e7d6c', name: 'file_read', content: 'export async function routeChat() { ... }', isError: false }]
    }
  ];

  // 3B.1 Same-family Gemini retry
  const gemOut = canonicalToGeminiContents(turnHistoryCanonical, { model: 'gemini-3-pro' });
  eq(
    gemOut.contents[1].parts[1].thoughtSignature,
    'GEM_THOUGHT_SIG_MOCK_BASE64_AAA111',
    'F-03B same-family Gemini retry preserves thoughtSignature verbatim'
  );
  eq(gemOut.contents[1].parts[0].thought, true, 'F-03B Gemini thought part preserved');
  eq(gemOut.contents[2].parts[0].functionResponse.name, 'file_read', 'F-03B functionResponse matches tool name');

  // 3B.2 Cross-family to Anthropic
  const anthOut = canonicalToAnthropicMessages(turnHistoryCanonical);
  const anthStr = JSON.stringify(anthOut);
  ok(!anthStr.includes('thoughtSignature'), 'F-03B cross-family Anthropic strips thoughtSignature');
  ok(!anthStr.includes('GEM_THOUGHT_SIG_MOCK_BASE64_AAA111'), 'F-03B cross-family Anthropic strips Gemini signature value');
  ok(!anthStr.includes('"type":"thinking"'), 'F-03B cross-family Anthropic strips foreign thinking blocks');
  eq(anthOut.messages[1].role, 'assistant', 'F-03B Anthropic assistant turn');
  eq(anthOut.messages[1].content[0].type, 'tool_use', 'F-03B Anthropic tool_use');
  eq(anthOut.messages[1].content[0].id, 'call_9f8e7d6c', 'F-03B Anthropic tool_use id is call_9f8e7d6c');
  eq(anthOut.messages[2].role, 'user', 'F-03B Anthropic assistant(tool_use) followed immediately by user(tool_result)');
  eq(anthOut.messages[2].content[0].type, 'tool_result', 'F-03B Anthropic user block 0 is tool_result');
  eq(anthOut.messages[2].content[0].tool_use_id, 'call_9f8e7d6c', 'F-03B Anthropic tool_result matches tool_use_id');

  // 3B.3 Cross-family to OpenAI
  const oaiMsgs = canonicalToOpenAIMessages(turnHistoryCanonical);
  const oaiStr = JSON.stringify(oaiMsgs);
  ok(!oaiStr.includes('thoughtSignature'), 'F-03B cross-family OpenAI strips thoughtSignature');
  ok(!oaiStr.includes('GEM_THOUGHT_SIG_MOCK_BASE64_AAA111'), 'F-03B cross-family OpenAI strips signature value');
  ok(!oaiStr.includes('extra_content'), 'F-03B cross-family OpenAI strips extra_content');
  ok(oaiMsgs[1].tool_calls[0].id.length <= MAX_TOOL_CALL_ID_LENGTH, 'F-03B OpenAI tool_call id <= 40 chars');
  match(oaiMsgs[1].tool_calls[0].id, /^call_[a-f0-9]{8}$/, 'F-03B OpenAI tool_call id matches ^call_[a-f0-9]{8}$');

  // Verify buildProviderRequest strips Gemini extra_content when targeting OpenAI or Anthropic
  const oaiProviderPayload = buildProviderRequest(
    { protocol: 'openai', baseUrl: 'https://mock.invalid/v1' },
    { secret: 'sk-test' },
    {
      modelId: 'gpt-mock',
      stream: false,
      body: {
        messages: [
          { role: 'user', content: 'hi' },
          oaiFromGem.choices[0].message,
          { role: 'tool', tool_call_id: oaiFromGem.choices[0].message.tool_calls[0].id, content: 'ok' }
        ]
      }
    }
  ).payload;
  ok(!JSON.stringify(oaiProviderPayload).includes('thought_signature'), 'buildProviderRequest(openai) strips Gemini thought_signature');
  ok(!JSON.stringify(oaiProviderPayload).includes('extra_content'), 'buildProviderRequest(openai) strips extra_content');
}

// =========================================================================
// 4. Anthropic Thinking + Redacted Thinking Verbatim Order & Stripping
// =========================================================================
function testAnthropicThinkingAndMerging() {
  const anthReq = {
    model: 'claude-sonnet-5',
    max_tokens: 2048,
    thinking: { type: 'adaptive' },
    system: 'Be exact.',
    messages: [
      { role: 'user', content: 'Read a.txt and b.txt' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Step 1 think', signature: 'SIG_ANTH_111' },
          { type: 'redacted_thinking', data: 'REDACTED_BLOB_222' },
          { type: 'text', text: 'Checking files.' },
          { type: 'tool_use', id: 'toolu_anth_first', name: 'file_read', input: { path: 'a.txt' } },
          { type: 'tool_use', id: 'toolu_anth_second', name: 'file_read', input: { path: 'b.txt' } }
        ]
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Note: ignore this order if out of order' },
          { type: 'tool_result', tool_use_id: 'toolu_anth_first', content: 'contents A' },
          { type: 'tool_result', tool_use_id: 'toolu_anth_second', content: 'contents B', is_error: true }
        ]
      }
    ]
  };

  // Same-family Anthropic -> OpenAI IR -> Anthropic (simulating worker.js -> router.js -> buildProviderRequest)
  const intermediateOai = anthropicToOpenAIRequest(anthReq);
  ok(!JSON.stringify(intermediateOai.messages).includes('SIG_ANTH_111'), 'intermediate OpenAI messages do not expose Anthropic signature');
  ok(!JSON.stringify(intermediateOai.messages).includes('REDACTED_BLOB_222'), 'intermediate OpenAI messages do not expose redacted_thinking');

  const sameFamilyBuilt = buildProviderRequest(
    { protocol: 'anthropic', baseUrl: 'https://mock.invalid/v1' },
    { secret: 'sk-ant-test' },
    { modelId: 'claude-sonnet-5', stream: false, body: intermediateOai }
  ).payload;

  const assistantBlocks = sameFamilyBuilt.messages[1].content;
  eq(assistantBlocks[0], { type: 'thinking', thinking: 'Step 1 think', signature: 'SIG_ANTH_111' }, 'thinking block preserved verbatim at index 0');
  eq(assistantBlocks[1], { type: 'redacted_thinking', data: 'REDACTED_BLOB_222' }, 'redacted_thinking block preserved verbatim at index 1');
  eq(assistantBlocks[2], { type: 'text', text: 'Checking files.' }, 'text block preserved at index 2');
  eq(assistantBlocks[3].id, 'toolu_anth_first', 'native toolu_ ID preserved on same-family Anthropic');
  eq(assistantBlocks[4].id, 'toolu_anth_second', 'second native toolu_ ID preserved');
  eq(sameFamilyBuilt.thinking, { type: 'adaptive' }, 'thinking config preserved on same-family Anthropic');

  // Verify ALL tool_result blocks appear BEFORE any text block in user message
  const userBlocks = sameFamilyBuilt.messages[2].content;
  eq(userBlocks[0].type, 'tool_result', 'user block 0 is tool_result');
  eq(userBlocks[1].type, 'tool_result', 'user block 1 is tool_result');
  eq(userBlocks[1].is_error, true, 'tool_result is_error preserved');
  eq(userBlocks[2].type, 'text', 'user text moved AFTER all tool_result blocks');

  // OpenAI -> Anthropic merging adjacent tool messages + user text
  const oaiParallelToAnth = openAIToAnthropicRequest({
    messages: [
      { role: 'user', content: 'run two' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'very_long_id_' + 'a'.repeat(45), type: 'function', function: { name: 't1', arguments: '{}' } },
          { id: 'very_long_id_' + 'b'.repeat(45), type: 'function', function: { name: 't2', arguments: '{}' } }
        ]
      },
      { role: 'tool', tool_call_id: 'very_long_id_' + 'a'.repeat(45), content: 'r1' },
      { role: 'tool', tool_call_id: 'very_long_id_' + 'b'.repeat(45), content: 'r2' },
      { role: 'user', content: 'follow-up question' }
    ]
  }, 'claude-sonnet');
  const mergedUser = oaiParallelToAnth.messages[2];
  eq(mergedUser.role, 'user', 'adjacent tool + user messages merged into 1 user turn');
  eq(mergedUser.content.length, 3, 'merged user turn has 2 tool_results + 1 text');
  eq(mergedUser.content[0].type, 'tool_result', 'merged block 0 tool_result');
  eq(mergedUser.content[1].type, 'tool_result', 'merged block 1 tool_result');
  eq(mergedUser.content[2], { type: 'text', text: 'follow-up question' }, 'merged block 2 text after tool_results');
  ok(mergedUser.content[0].tool_use_id.length <= 40, 'normalized tool_use_id <= 40 chars');
  eq(mergedUser.content[0].tool_use_id, oaiParallelToAnth.messages[1].content[0].id, 'tool_use and tool_result IDs match');

  // Cross-family Anthropic -> OpenAI & Anthropic -> Gemini MUST strip Anthropic signatures & thinking config
  const oaiFailover = buildProviderRequest(
    { protocol: 'openai', baseUrl: 'https://mock.invalid/v1' },
    { secret: 'sk-test' },
    { modelId: 'gpt-mock', stream: false, body: intermediateOai }
  ).payload;
  const oaiFailStr = JSON.stringify(oaiFailover);
  ok(!oaiFailStr.includes('SIG_ANTH_111'), 'Anthropic->OpenAI strips thinking signature');
  ok(!oaiFailStr.includes('REDACTED_BLOB_222'), 'Anthropic->OpenAI strips redacted_thinking');
  ok(!oaiFailStr.includes('_canonical'), 'Anthropic->OpenAI strips _canonical metadata');
  ok(oaiFailover.thinking === undefined, 'Anthropic->OpenAI strips thinking config');

  const gemFailover = buildProviderRequest(
    { protocol: 'gemini', baseUrl: 'https://mock.invalid/v1beta' },
    { secret: 'AIzaTest' },
    { modelId: 'gemini-3-pro', stream: false, body: intermediateOai }
  ).payload;
  const gemFailStr = JSON.stringify(gemFailover);
  ok(!gemFailStr.includes('SIG_ANTH_111'), 'Anthropic->Gemini strips Anthropic signature');
  ok(!gemFailStr.includes('REDACTED_BLOB_222'), 'Anthropic->Gemini strips redacted_thinking');
  // Migrating foreign Anthropic history into Gemini 3+ tool turn injects skip_thought_signature_validator on first FC
  eq(gemFailover.contents[1].parts[1].thoughtSignature, SKIP_THOUGHT_SIGNATURE_VALIDATOR, 'Gemini 3+ foreign tool migration injects skip_thought_signature_validator on first FC');
  eq(gemFailover.contents[1].parts[2].thoughtSignature, undefined, 'Gemini 3+ parallel second FC omits duplicate validator');
  // Parallel Gemini functionResponses merged into single user turn
  eq(gemFailover.contents[2].role, 'user', 'Gemini merged parallel tool responses into single user turn');
  eq(gemFailover.contents[2].parts.length, 2, 'Gemini merged user turn holds both functionResponses');
  eq(gemFailover.contents[2].parts[0].functionResponse.name, 'file_read', 'FR 0 name resolved');
  eq(gemFailover.contents[2].parts[1].functionResponse.name, 'file_read', 'FR 1 name resolved');

  // Non-Gemini-3+ model does NOT inject skip_thought_signature_validator
  const gem25 = openAIToGeminiRequest({
    messages: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 't1', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: 'ok' }
    ]
  }, 'gemini-2.5-flash');
  ok(!isGemini3PlusModel('gemini-2.5-flash'), 'gemini-2.5-flash is not Gemini 3+');
  ok(isGemini3PlusModel('gemini-3-pro'), 'gemini-3-pro is Gemini 3+');
  ok(isGemini3PlusModel('gemini-3.6-flash'), 'gemini-3.6-flash is Gemini 3+');
  eq(gem25.contents[1].parts[0].thoughtSignature, undefined, 'non-Gemini-3+ does not inject skip_thought_signature_validator');

  // Anthropic response -> OpenAI response -> Anthropic request preserves thinking blocks
  const anthResp = {
    id: 'msg_anth_resp',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5',
    content: [
      { type: 'thinking', thinking: 'Reasoning step', signature: 'SIG_RESP_999' },
      { type: 'redacted_thinking', data: 'RED_RESP_888' },
      { type: 'tool_use', id: 'toolu_resp_1', name: 'web_search', input: { query: 'test' } }
    ],
    stop_reason: 'tool_use',
    usage: { input_tokens: 10, output_tokens: 20 }
  };
  const oaiResp = anthropicToOpenAIResponse(anthResp, 'claude-sonnet-5');
  const anthReplay = openAIToAnthropicRequest({
    messages: [
      { role: 'user', content: 'search' },
      oaiResp.choices[0].message,
      { role: 'tool', tool_call_id: oaiResp.choices[0].message.tool_calls[0].id, content: 'found' }
    ]
  }, 'claude-sonnet-5');
  eq(anthReplay.messages[1].content[0], { type: 'thinking', thinking: 'Reasoning step', signature: 'SIG_RESP_999' }, 'anthropicToOpenAIResponse -> openAIToAnthropicRequest preserves thinking');
  eq(anthReplay.messages[1].content[1], { type: 'redacted_thinking', data: 'RED_RESP_888' }, 'anthropicToOpenAIResponse -> openAIToAnthropicRequest preserves redacted_thinking');
}

// =========================================================================
// 5. Gemini Stream thoughtSignature & Non-Thought Filtering
// =========================================================================
async function testGeminiStreamThoughtSignature() {
  const gemSse = [
    'data: {"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":"Internal reasoning"}]}}]}',
    'data: {"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"file_read","args":{"path":"a.txt"}},"thoughtSignature":"GEM_SIG_STREAM_777"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":5,"totalTokenCount":15}}'
  ].join('\n\n') + '\n\n';

  const oaiStreamText = await geminiStreamToOpenAIStream(sseResponseFromText(gemSse), 'gemini-3-pro').text();
  ok(!oaiStreamText.includes('Internal reasoning'), 'Gemini stream does not leak thought text into delta.content');
  ok(oaiStreamText.includes('GEM_SIG_STREAM_777'), 'Gemini stream preserves thoughtSignature in extra_content');
  ok(oaiStreamText.includes('"finish_reason":"tool_calls"'), 'Gemini stream sets finish_reason tool_calls');

  const canonGemStream = consumeSseToCanonical(gemSse, 'gemini');
  eq(canonGemStream.complete, true, 'Gemini stream canonical complete');
  eq(canonGemStream.reasoning[0].text, 'Internal reasoning', 'Gemini stream captured thought reasoning');
  eq(canonGemStream.completeToolCalls[0].thoughtSignature, 'GEM_SIG_STREAM_777', 'Gemini stream captured thoughtSignature');
}

// =========================================================================
// 6. Strict JSON Schema Normalization & Downgrade
// =========================================================================
function testSchemaDowngrade() {
  // OpenAI strict: adds additionalProperties: false, makes optional fields nullable+required, downgrades allOf/not/if
  const oaiClean = downgradeStrictSchema({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      city: { type: 'string' },
      units: { type: 'string', nullable: true }
    },
    required: ['city']
  }, 'openai', { strict: true });
  eq(oaiClean.strict, true, 'clean schema remains strict for OpenAI');
  eq(oaiClean.downgraded, false, 'clean schema not marked downgraded');
  eq(oaiClean.schema.$schema, undefined, '$schema stripped');
  eq(oaiClean.schema.additionalProperties, false, 'OpenAI strict sets additionalProperties: false');
  eq(oaiClean.schema.required, ['city', 'units'], 'OpenAI strict requires all property keys');
  eq(oaiClean.schema.properties.units.type, ['string', 'null'], 'nullable optional field converted to ["string","null"]');

  const oaiUnsupported = downgradeStrictSchema({
    type: 'object',
    properties: { x: { oneOf: [{ type: 'string' }, { type: 'number' }] } },
    allOf: [{ required: ['x'] }]
  }, 'openai', { strict: true });
  eq(oaiUnsupported.downgraded, true, 'allOf marks OpenAI strict schema downgraded');
  eq(oaiUnsupported.strict, false, 'OpenAI strict drops strict=true when unsupported keywords stripped');
  eq(oaiUnsupported.schema.allOf, undefined, 'allOf stripped');
  ok(Array.isArray(oaiUnsupported.schema.properties.x.anyOf), 'oneOf converted to anyOf');

  // Anthropic strict: strips minimum/maximum/multipleOf/maxItems/nullable/x-order, converts oneOf -> anyOf, detects recursive $defs
  const anthSchema = downgradeStrictSchema({
    type: 'object',
    'x-order': 1,
    properties: {
      count: { type: 'integer', minimum: 1, maximum: 100, multipleOf: 2 },
      tags: { type: 'array', items: { type: 'string' }, minItems: 3, maxItems: 10 },
      mode: { oneOf: [{ type: 'string' }, { type: 'integer' }] }
    }
  }, 'anthropic', { strict: true });
  eq(anthSchema.schema['x-order'], undefined, 'Anthropic strips x-*');
  eq(anthSchema.schema.properties.count.minimum, undefined, 'Anthropic strips minimum');
  eq(anthSchema.schema.properties.count.maximum, undefined, 'Anthropic strips maximum');
  eq(anthSchema.schema.properties.count.multipleOf, undefined, 'Anthropic strips multipleOf');
  eq(anthSchema.schema.properties.tags.minItems, undefined, 'Anthropic strips minItems > 1');
  eq(anthSchema.schema.properties.tags.maxItems, undefined, 'Anthropic strips maxItems');
  ok(Array.isArray(anthSchema.schema.properties.mode.anyOf), 'Anthropic converts oneOf -> anyOf');
  eq(anthSchema.schema.additionalProperties, false, 'Anthropic strict sets additionalProperties: false');

  const anthRecursive = downgradeStrictSchema({
    $defs: { Node: { type: 'object', properties: { next: { $ref: '#/$defs/Node' } } } },
    $ref: '#/$defs/Node'
  }, 'anthropic', { strict: true });
  eq(anthRecursive.downgraded, true, 'Anthropic recursive $defs detected and downgraded');
  eq(anthRecursive.strict, false, 'Anthropic strict disabled for recursive $defs');

  // Anthropic max 256 strict tools cap
  const manyTools = Array.from({ length: ANTHROPIC_MAX_STRICT_TOOLS + 5 }, (_, i) => ({
    type: 'function',
    function: {
      name: `tool_${i}`,
      strict: true,
      parameters: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }
    }
  }));
  const anthMany = openAIToAnthropicRequest({ messages: [{ role: 'user', content: 'hi' }], tools: manyTools }, 'claude-sonnet');
  const strictToolsCount = anthMany.tools.filter(t => t.strict === true).length;
  eq(strictToolsCount, ANTHROPIC_MAX_STRICT_TOOLS, 'Anthropic strict tools capped at 256');

  // Gemini OpenAPI mode strips additionalProperties & $defs
  const gemOpenApi = downgradeStrictSchema({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    properties: { a: { type: 'string' } }
  }, 'gemini', { geminiMode: 'openapi' });
  eq(gemOpenApi.schema.additionalProperties, undefined, 'Gemini OpenAPI mode strips additionalProperties');
  eq(gemOpenApi.schema.$schema, undefined, 'Gemini strips $schema');
}

// =========================================================================
// 7. Workers Compatibility & Bundle Safety Check
// =========================================================================
function testWorkersCompatibility() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const coreDir = path.resolve(here, '..', 'src', 'core');
  for (const file of ['canonical.js', 'adapters.js']) {
    const src = fs.readFileSync(path.join(coreDir, file), 'utf8');
    ok(!/from\s+['"]node:/.test(src), `${file} has zero node:* imports`);
    ok(!/\brequire\s*\(/.test(src), `${file} has zero CommonJS require()`);
    ok(!/\bBuffer\./.test(src), `${file} has zero Node Buffer references`);
    ok(!/\bprocess\./.test(src), `${file} has zero Node process references`);
  }

  // Verify no duplicate top-level declarations between canonical.js and adapters.js
  // when bundle.mjs concatenates them into a single file scope.
  const declRe = /^(?:export\s+)?(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm;
  const canonicalSrc = fs.readFileSync(path.join(coreDir, 'canonical.js'), 'utf8');
  const adaptersSrc = fs.readFileSync(path.join(coreDir, 'adapters.js'), 'utf8');
  const canonicalNames = new Set([...canonicalSrc.matchAll(declRe)].map(m => m[1]));
  const collisions = [...adaptersSrc.matchAll(declRe)]
    .map(m => m[1])
    .filter(name => canonicalNames.has(name));
  eq(collisions, [], 'zero top-level identifier collisions between canonical.js and adapters.js for bundle.mjs');
}

// Run all tests
testToolIdsAndNames();
console.log('  ✓ tool ID normalization, reverse lookup & name validation');
await testFixturesF01();
console.log('  ✓ F-01A/B/C streaming partial JSON buffer & abort recovery');
testFixturesF03();
console.log('  ✓ F-03A/B Gemini thoughtSignature preservation & cross-family stripping');
testAnthropicThinkingAndMerging();
console.log('  ✓ Anthropic thinking/redacted_thinking preservation, merging & cross-family failover');
await testGeminiStreamThoughtSignature();
console.log('  ✓ Gemini stream thoughtSignature & thought filtering');
testSchemaDowngrade();
console.log('  ✓ strict JSON Schema normalization & downgrade');
testWorkersCompatibility();
console.log('  ✓ Cloudflare Workers compatibility & bundle collision check');

console.log(`\nAll canonical tests passed (${passed} assertions).`);
