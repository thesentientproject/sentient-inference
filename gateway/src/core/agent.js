/**
 * Local agent loop: model -> tool calls -> bounded tool execution -> model,
 * with a JSON tool-call fallback for providers that ignore native tool calls.
 * The loop always routes through the existing router so free/paid failover,
 * key stacking, quotas and provider adapters still apply.
 */
import {
  AGENT_TOOL_DEFINITIONS,
  agentRuntimePolicy,
  createToolRuntime,
  normalizeNativeCall,
  newToolCallId,
  parseJsonToolCall,
  runToolCall,
  truncateText
} from './agent-tools.js';
import { openAIToAnthropicResponse } from './adapters.js';
import { collectRuntimeSecrets, errorResponse, jsonResponse, redactSecrets } from './http.js';
import { routeChat } from './router.js';

export const AGENT_SYSTEM_PROMPT = [
  'You are running in Sentient Inference agent mode.',
  'You have tools for live web search and page fetching, confined file read/write/edit/list/move/delete in a workspace, key/value storage, and (on local runtimes) allowlisted CLI execution.',
  'Use web_search for anything current or that may not be in your training data, and web_fetch to read the actual page. Cite source URLs in your final answer when you used them.',
  'Use file tools to create and edit files instead of claiming you did. Use store tools for small facts that should survive the request.',
  'If native tool calling is supported by the model, use it. If not, reply with ONLY one JSON object and nothing else: {"tool":"TOOL_NAME","arguments":{"arg":"value"}} or, for several calls, {"tools":[{"tool":"TOOL_NAME","arguments":{...}}]}. Never invent tool results or skip a tool that the task clearly needs.',
  'Do not expose credentials, secrets, or paths outside the workspace. Keep outputs concise but complete.'
].join('\n');

export const READ_ONLY_AGENT_SYSTEM_PROMPT = [
  'You are running in Sentient Inference agent mode with read-only tools.',
  'You have web search/fetch, confined file read/list, and key/value read tools. There are no write, edit, delete, move, store-write, or exec tools in this mode.',
  'Use web_search for anything current or that may not be in your training data, and web_fetch to read the actual page. Cite source URLs in your final answer when you used them.',
  'Use file_read/file_list and store_get to inspect information instead of claiming you changed anything.',
  'If the task needs a write or command execution, say so in your final answer; do not attempt the unavailable tool.',
  'If native tool calling is supported by the model, use it. If not, reply with ONLY one JSON object and nothing else: {"tool":"TOOL_NAME","arguments":{"arg":"value"}} or, for several calls, {"tools":[{"tool":"TOOL_NAME","arguments":{...}}]}. Never invent tool results or skip a tool that the task clearly needs.',
  'Do not expose credentials, secrets, or paths outside the workspace. Keep outputs concise but complete.'
].join('\n');

function safeParseArguments(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try { const parsed = JSON.parse(raw); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}; }
    catch { return {}; }
  }
  return {};
}

async function executeTool(runtime, call, policy) {
  if (!AGENT_TOOL_DEFINITIONS.some(tool => tool.function.name === call.name)) {
    return { ok: false, error: `Unknown tool: ${call.name}` };
  }
  const result = await runToolCall(runtime, call.name, call.args || {}, {
    maxOutput: policy.maxToolOutputChars,
    fetchTimeoutMs: policy.fetchTimeoutMs
  });
  return result;
}

function recordEvent(events, call, result, secrets = []) {
  events.push({
    name: call.name,
    args: redactSecrets(truncateText(JSON.stringify(call.args || {}), 1000), secrets),
    ok: Boolean(result.ok),
    output: redactSecrets(result.ok ? truncateText(result.output, 1200) : truncateText(result.error, 1200), secrets)
  });
}

async function finalAnswer({ body, working, tools, env, store, clientFormat, fetchImpl, now, events, steps }) {
  const response = await routeChat({
    env,
    store,
    body: { ...body, messages: working, tools: [] },
    clientFormat: 'openai',
    fetchImpl,
    now,
    allowFallback: true
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    return errorResponse(response.status, `Final model call failed: ${detail.slice(0, 500)}`, 'agent_upstream_failed', { events, steps });
  }
  const data = await response.json();
  return finalize(data, events, steps, clientFormat);
}

function finalize(data, events, steps, clientFormat) {
  if (clientFormat === 'anthropic') {
    const anthropic = openAIToAnthropicResponse(data, data.model);
    anthropic.gateway_tool_events = events;
    anthropic.gateway_steps = steps;
    return anthropic;
  }
  data.gateway_tool_events = events;
  data.gateway_steps = steps;
  return data;
}

/**
 * Returns { ok:true, data } with a canonical OpenAI chat completion
 * (or Anthropic message when clientFormat='anthropic'), or an error Response.
 */
export async function runAgentLoop({
  env,
  store,
  body,
  clientFormat = 'openai',
  fetchImpl = globalThis.fetch,
  now = Date.now()
}) {
  const policy = agentRuntimePolicy(env);
  const runtimeSecrets = collectRuntimeSecrets(env, store);
  const runtime = await createToolRuntime(env, store, { fetchImpl, fetchTimeoutMs: policy.fetchTimeoutMs });

  if (!Array.isArray(body?.messages) || body.messages.length === 0) {
    return errorResponse(400, 'Missing messages', 'missing_messages');
  }

  const clientTools = Array.isArray(body.tools) ? body.tools : [];
  const toolMap = new Map();
  for (const tool of clientTools) {
    const name = tool?.function?.name || tool?.name;
    if (name) toolMap.set(String(name), tool);
  }
  for (const definition of AGENT_TOOL_DEFINITIONS) toolMap.set(definition.function.name, definition);
  const tools = [...toolMap.values()];

  const working = body.messages.map(message => ({
    ...message,
    content: typeof message.content === 'string' ? message.content : (message.content == null ? '' : JSON.stringify(message.content))
  }));
  working.push({ role: 'system', content: AGENT_SYSTEM_PROMPT });

  const events = [];
  let steps = 0;
  let toolCalls = 0;
  let data = null;

  while (steps < policy.maxSteps) {
    steps++;
    const response = await routeChat({
      env,
      store,
      body: { ...body, messages: working, tools, stream: false },
      clientFormat: 'openai',
      fetchImpl,
      now,
      allowFallback: true
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return errorResponse(response.status, `Agent model error: ${detail.slice(0, 500)}`, 'agent_upstream_failed', { events, steps });
    }
    data = await response.json();
    const message = data.choices?.[0]?.message || {};
    const native = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const jsonCalls = native.length ? null : parseJsonToolCall(message.content);
    const calls = native.length ? native.map(normalizeNativeCall) : jsonCalls || [];

    if (!calls.length) break;

    if (toolCalls + calls.length > policy.maxToolCalls) {
      working.push({
        role: 'user',
        content: 'Tool call limit reached. Stop calling tools and give the final answer using the results so far.'
      });
      data = await finalAnswer({ body, working, tools: [], env, store, clientFormat, fetchImpl, now, events, steps });
      break;
    }

    if (native.length) {
      working.push({
        role: 'assistant',
        content: message.content ?? null,
        tool_calls: calls.map(call => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args || {}) }
        }))
      });
      for (const call of calls) {
        const result = await executeTool(runtime, call, policy);
        recordEvent(events, call, result, runtimeSecrets);
        toolCalls++;
        working.push({
          role: 'tool',
          tool_call_id: call.id,
          content: result.ok ? result.output : `ERROR: ${result.error}`
        });
      }
    } else {
      const callIds = calls.map(() => newToolCallId());
      working.push({ role: 'assistant', content: message.content ?? null });
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i];
        const result = await executeTool(runtime, call, policy);
        recordEvent(events, call, result, runtimeSecrets);
        toolCalls++;
        working.push({
          role: 'user',
          content: `Tool result for ${callIds[i]} (${call.name}):\n${result.ok ? result.output : `ERROR: ${result.error}`}`
        });
      }
    }

    if (steps >= policy.maxSteps) {
      if (policy.stepDelayMs) await new Promise(resolve => setTimeout(resolve, policy.stepDelayMs));
      working.push({
        role: 'user',
        content: 'Step limit reached. Stop calling tools and give the final answer now using the results so far.'
      });
      data = await finalAnswer({ body, working, tools: [], env, store, clientFormat, fetchImpl, now, events, steps });
      break;
    }
    if (policy.stepDelayMs) await new Promise(resolve => setTimeout(resolve, policy.stepDelayMs));
  }

  if (!data) {
    return errorResponse(500, 'Agent loop produced no response', 'agent_no_response', { events, steps });
  }
  return jsonResponse(finalize(data, events, steps, clientFormat), 200, { 'X-Sentient-Agent': 'true' });
}

/** Build an SSE response for an agent completion (works for OpenAI + Anthropic clients). */
export function agentSse(data, clientFormat = 'openai') {
  const encoder = new TextEncoder();
  const events = data.gateway_tool_events || [];
  const chunks = [];
  const send = (event, json) => chunks.push(`event: ${event}\ndata: ${JSON.stringify(json)}\n\n`);

  if (clientFormat === 'anthropic') {
    const message = data.content || [];
    const text = message.filter(block => block.type === 'text').map(block => block.text || '').join('');
    const id = data.id || `msg_${Date.now()}`;
    send('message_start', {
      type: 'message_start',
      message: {
        id, type: 'message', role: 'assistant', content: [],
        model: data.model || '',
        usage: { input_tokens: 0, output_tokens: 0 }
      }
    });
    send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    if (text) send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text } });
    send('content_block_stop', { type: 'content_block_stop', index: 0 });
    send('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 0 } });
    send('message_stop', { type: 'message_stop' });
  } else {
    const choice = data.choices?.[0] || {};
    const text = choice.message?.content || '';
    const id = data.id || `chatcmpl-${Date.now()}`;
    const base = { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: data.model || '' };
    send('message', { ...base, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] });
    if (text) send('content', { ...base, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] });
    send('content', { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
  }
  if (events.length) send('gateway_tool_events', { events });
  chunks.push('data: [DONE]\n\n');
  return new Response(encoder.encode(chunks.join('')), {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Sentient-Agent': 'true'
    }
  });
}