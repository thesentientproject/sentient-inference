/**
 * Read-only core agent runtime: model -> tool calls -> bounded tool execution
 * -> model, with a JSON tool-call fallback for providers that ignore native
 * tool calls.
 *
 * Phase 1 policy: read-only built-in tools plus read-only remote MCP tools.
 * Mutations are withheld from the model and rejected if requested. The loop
 * always routes through the existing router so free/paid failover, key
 * stacking, quotas and provider adapters still apply.
 */
import {
  AGENT_TOOL_DEFINITIONS,
  agentRuntimePolicy,
  createToolRuntime,
  filterReadOnlyAgentTools,
  normalizeNativeCall,
  parseJsonToolCall,
  runToolCall,
  truncateText
} from './agent-tools.js';
import { errorResponse, jsonResponse } from './http.js';
import { routeChat } from './router.js';
import { READ_ONLY_AGENT_SYSTEM_PROMPT } from './agent.js';
import {
  callRemoteMcpTool,
  compileSkillSystemPrompt,
  discoverRemoteMcpTools,
  getSkill,
  hydrateSkillsAndMcpsFromKV,
  listRemoteMcps
} from '../skills.js';

const AGENT_RUN_TIMEOUT_MS = 90_000;
const MAX_STEPS_HARD_CAP = 6;
const MAX_TOOL_CALLS_HARD_CAP = 20;
const DEFAULT_MAX_STEPS = 5;
const DEFAULT_MAX_TOOL_CALLS = 12;
const AGENT_CONTROL_FIELDS = new Set([
  'skill',
  'skillId',
  'use_mcps',
  'useMcps',
  'max_steps',
  'maxToolCalls',
  'max_tool_calls',
  'tools',
  'stream',
  'agentTrace',
  'readOnly',
  'deadlineAt'
]);

function cleanModelBody(body, messages, tools) {
  const clean = {};
  for (const [key, value] of Object.entries(body || {})) {
    if (AGENT_CONTROL_FIELDS.has(key)) continue;
    clean[key] = value;
  }
  clean.messages = messages;
  clean.tools = tools;
  clean.stream = false;
  return clean;
}

function createDeadlineFetch(fetchImpl, deadlineAt, outerSignal) {
  return (url, init = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('agent_timeout')), Math.max(0, deadlineAt - Date.now()));
    const onAbort = () => controller.abort(outerSignal.reason);
    if (outerSignal) {
      if (outerSignal.aborted) onAbort();
      else outerSignal.addEventListener('abort', onAbort, { once: true });
    }
    return Promise.resolve(fetchImpl(url, { ...init, signal: controller.signal })).finally(() => {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
    });
  };
}

function parseAttempts(response) {
  const raw = response.headers.get('X-Sentient-Attempts');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function metaFrom(response) {
  return {
    provider: response.headers.get('X-Sentient-Provider') || undefined,
    model: response.headers.get('X-Sentient-Model') || undefined,
    attempts: parseAttempts(response)
  };
}

function finalizeData(data, { events, steps, provider, model, attempts }) {
  if (!data || typeof data !== 'object') return data;
  data.gateway_tool_events = events;
  data.gateway_steps = steps;
  if (Array.isArray(attempts)) data.gateway_attempts = attempts;
  if (provider) data.gateway_provider = provider;
  if (model) data.gateway_model = model;
  return data;
}

function errorWithTrace(status, message, code, ctx) {
  return jsonResponse({
    error: { message, type: code, code },
    gateway_tool_events: ctx.events,
    gateway_steps: ctx.steps,
    gateway_attempts: ctx.attempts || []
  }, status);
}

/**
 * Runs one agent turn and returns an OpenAI-compatible chat completion (with
 * gateway_* trace fields) or an error Response. Non-streaming only.
 */
export async function runAgentRuntime({
  env,
  store,
  body,
  clientFormat = 'openai',
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  readOnly = true,
  signal = null,
  deadlineAt = null
} = {}) {
  if (clientFormat !== 'openai') {
    return errorResponse(400, 'Only the OpenAI client format is supported by the phase-1 agent runtime', 'unsupported_client_format');
  }
  if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body', 'bad_request');
  if (Array.isArray(body.tools)) {
    return errorResponse(400, 'Client-supplied tools are not supported in this build', 'client_tools_unsupported');
  }
  if (body.stream) return errorResponse(400, 'Streaming agent runs are not supported in phase 1', 'streaming_unsupported');
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return errorResponse(400, 'Missing messages', 'missing_messages');
  }

  if (env?.GATEWAY_KV) await hydrateSkillsAndMcpsFromKV(env);

  const policy = agentRuntimePolicy(env);
  const runCap = Math.min(90_000, Number(env.AGENT_RUN_TIMEOUT_MS) || AGENT_RUN_TIMEOUT_MS);
  const deadline = deadlineAt != null ? Number(deadlineAt) : Date.now() + runCap;
  const boundedFetch = createDeadlineFetch(fetchImpl, deadline, signal);
  const runtime = await createToolRuntime(env, store, { fetchImpl: boundedFetch, fetchTimeoutMs: policy.fetchTimeoutMs });

  const requestedSteps = Number(body.max_steps);
  const maxSteps = Math.min(MAX_STEPS_HARD_CAP, Math.max(1, Number.isFinite(requestedSteps) && requestedSteps > 0 ? requestedSteps : DEFAULT_MAX_STEPS));
  const requestedToolCalls = Number(body.max_tool_calls ?? body.maxToolCalls);
  const maxToolCalls = Math.min(MAX_TOOL_CALLS_HARD_CAP, Math.max(1, Number.isFinite(requestedToolCalls) && requestedToolCalls > 0 ? requestedToolCalls : DEFAULT_MAX_TOOL_CALLS));

  const skillId = String(body.skill ?? body.skillId ?? '').trim();
  const hasSkill = skillId && skillId.toLowerCase() !== 'auto';
  const skill = hasSkill ? getSkill(skillId) : null;
  if (hasSkill && !skill) return errorResponse(400, `Unknown skill: ${skillId}`, 'unknown_skill');

  const builtIns = readOnly ? filterReadOnlyAgentTools() : AGENT_TOOL_DEFINITIONS;
  let definitions = builtIns;
  if (skill?.requiredTools?.length) {
    const required = skill.requiredTools.map(String);
    const unavailable = required.filter(name => !builtIns.some(tool => tool.function.name === name));
    if (unavailable.length) {
      return errorResponse(400, `Skill requires tools unavailable in this runtime: ${unavailable.join(', ')}`, 'required_tool_unavailable');
    }
    definitions = builtIns.filter(tool => required.includes(tool.function.name));
  }

  const clientMcps = [...new Set((Array.isArray(body.use_mcps) ? body.use_mcps : Array.isArray(body.useMcps) ? body.useMcps : [])
    .map(String).filter(Boolean))];
  const requiredMcps = skill?.requiredMcps ? skill.requiredMcps.map(String) : [];
  const effectiveMcps = [...new Set([...requiredMcps, ...clientMcps])];
  const mcpNamespace = new Map();
  const mcpDefinitions = [];
  if (effectiveMcps.length) {
    const known = listRemoteMcps();
    // Client-listed MCPs: unknown or disabled is a client error (400/409).
    for (const id of clientMcps) {
      const mcp = known.find(item => item.id === id);
      if (!mcp) return errorResponse(400, `Unknown MCP: ${id}`, 'unknown_mcp');
      if (mcp.enabled === false) return errorResponse(409, `Remote MCP is disabled: ${id}`, 'disabled_mcp');
    }
    // Skill-required MCPs: missing or no read tools is a capability error (503).
    const missingRequired = requiredMcps.filter(id => !known.some(item => item.id === id));
    if (missingRequired.length) {
      return errorResponse(503, `Skill requires unavailable MCP: ${missingRequired.join(', ')}`, 'mcp_unavailable');
    }
    const discovered = await discoverRemoteMcpTools(effectiveMcps, env);
    const readTools = discovered.filter(tool => tool.riskLevel === 'read');
    const withoutReads = effectiveMcps.filter(id => !readTools.some(tool => tool.mcpId === id));
    const missingRequiredReads = withoutReads.filter(id => requiredMcps.includes(id));
    if (missingRequiredReads.length) {
      return errorResponse(503, `Remote MCP has no read-only tools: ${missingRequiredReads.join(', ')}`, 'mcp_no_read_tools');
    }
    for (const tool of readTools) {
      mcpNamespace.set(tool.namespacedName, { mcpId: tool.mcpId, toolName: tool.originalName });
      mcpDefinitions.push({
        type: 'function',
        function: {
          name: tool.namespacedName,
          description: tool.description,
          parameters: tool.inputSchema
        }
      });
    }
  }
  const allTools = [...definitions, ...mcpDefinitions];
  const toolNames = new Set(allTools.map(tool => tool.function.name));

  const working = body.messages.map(message => ({
    ...message,
    content: typeof message.content === 'string' ? message.content : (message.content == null ? '' : JSON.stringify(message.content))
  }));
  const systemParts = [skill ? compileSkillSystemPrompt(skill) : '', READ_ONLY_AGENT_SYSTEM_PROMPT].filter(Boolean);
  if (systemParts.length) working.push({ role: 'system', content: systemParts.join('\n\n') });

  const ctx = { events: [], steps: 0, attempts: [], deadline, signal };

  const ask = (messages, tools) => routeChat({
    env,
    store,
    body: cleanModelBody(body, messages, tools),
    clientFormat: 'openai',
    fetchImpl: boundedFetch,
    now,
    allowFallback: true,
    agentTrace: true
  });

  const finishModelResponse = async response => {
    if (!response.ok) {
      if (signal?.aborted) return errorWithTrace(499, 'Agent run cancelled', 'agent_cancelled', ctx);
      if (Date.now() >= deadline) return errorWithTrace(504, 'Agent run exceeded the time limit', 'agent_timeout', ctx);
      let payload = null;
      try { payload = await response.json(); } catch { /* non-JSON upstream error */ }
      const message = payload?.error?.message || `Agent model error: HTTP ${response.status}`;
      const code = payload?.error?.code || 'agent_upstream_failed';
      const attempts = payload?.gateway_attempts || payload?.error?.gateway_attempts || parseAttempts(response);
      return errorWithTrace(response.status, message, code, { ...ctx, attempts });
    }
    let data;
    try { data = await response.json(); } catch {
      return errorWithTrace(502, 'Agent model returned invalid JSON', 'agent_invalid_response', ctx);
    }
    const meta = metaFrom(response);
    ctx.attempts = meta.attempts;
    return jsonResponse(
      finalizeData(data, { events: ctx.events, steps: ctx.steps, ...meta }),
      200,
      { 'X-Sentient-Agent': 'true' }
    );
  };

  const finishWithNotice = async (messages, notice) => {
    if (notice) messages.push({ role: 'user', content: notice });
    return finishModelResponse(await ask(messages, []));
  };

  const executeTool = async (name, args) => {
    if (!toolNames.has(name)) {
      return { ok: false, error: `Tool not available in this agent mode: ${name}` };
    }
    if (mcpNamespace.has(name)) {
      const entry = mcpNamespace.get(name);
      try {
        const output = await callRemoteMcpTool(entry.mcpId, entry.toolName, args || {}, env);
        return { ok: true, output: truncateText(String(output ?? ''), policy.maxToolOutputChars) };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }
    const result = await runToolCall(runtime, name, args || {}, {
      maxOutput: policy.maxToolOutputChars,
      fetchTimeoutMs: policy.fetchTimeoutMs
    });
    return result.ok
      ? { ok: true, output: truncateText(result.output, policy.maxToolOutputChars) }
      : { ok: false, error: result.error || 'Tool failed' };
  };

  while (ctx.steps < maxSteps) {
    if (signal?.aborted) return errorWithTrace(499, 'Agent run cancelled', 'agent_cancelled', ctx);
    if (Date.now() >= deadline) return errorWithTrace(504, 'Agent run exceeded the time limit', 'agent_timeout', ctx);
    ctx.steps += 1;

    const response = await ask(working, allTools);
    if (!response.ok) return finishModelResponse(response);

    let data;
    try { data = await response.json(); } catch {
      return errorWithTrace(502, 'Agent model returned invalid JSON', 'agent_invalid_response', ctx);
    }
    const message = data.choices?.[0]?.message || {};
    const native = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const jsonCalls = native.length ? null : parseJsonToolCall(message.content);
    const calls = native.length ? native.map(normalizeNativeCall) : jsonCalls || [];

    if (!calls.length) {
      const meta = metaFrom(response);
      ctx.attempts = meta.attempts;
      return jsonResponse(
        finalizeData(data, { events: ctx.events, steps: ctx.steps, ...meta }),
        200,
        { 'X-Sentient-Agent': 'true' }
      );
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
    } else {
      working.push({ role: 'assistant', content: message.content ?? null });
    }

    if (ctx.steps >= maxSteps || toolCallsTotal(ctx) + calls.length > maxToolCalls) {
      return finishWithNotice(
        working,
        'Step or tool call limit reached. Stop calling tools and give the final answer now using the results so far.'
      );
    }

    for (const call of calls) {
      if (signal?.aborted) return errorWithTrace(499, 'Agent run cancelled', 'agent_cancelled', ctx);
      if (Date.now() >= deadline) return errorWithTrace(504, 'Agent run exceeded the time limit', 'agent_timeout', ctx);
      const started = Date.now();
      const result = await executeTool(call.name, call.args);
      const durationMs = Date.now() - started;
      ctx.events.push({
        step: ctx.steps,
        tool: call.name,
        args: truncateText(JSON.stringify(call.args || {}), 1000),
        ok: result.ok,
        durationMs,
        outputPreview: truncateText(result.ok ? result.output : result.error, 1200),
        ...(result.ok ? {} : { error: truncateText(result.error, 500) })
      });
      working.push(native.length
        ? { role: 'tool', tool_call_id: call.id, content: result.ok ? result.output : `ERROR: ${result.error}` }
        : { role: 'user', content: `Tool result for ${call.id} (${call.name}):\n${result.ok ? result.output : `ERROR: ${result.error}`}` });
    }
  }

  return errorWithTrace(500, 'Agent loop produced no response', 'agent_no_response', ctx);
}

function toolCallsTotal(ctx) {
  return ctx.events.length;
}