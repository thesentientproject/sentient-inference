import {
  routeImageGeneration,
  routeEmbeddings
} from './router.js';
import { executeStructuredJson } from './structured.js';
import {
  getStatusSnapshot,
  getServerManagerConfig,
  updateServerManagerConfig,
  runServerManagerAction,
  getEvolutionSnapshot,
  runServerEvolutionCycle,
  rollbackEvolution,
  getSoulPlan
} from './state.js';
import { listSkills, getSkill, listRemoteMcps } from './skills.js';
import { webSearch } from './websearch.js';
import { conciseReply, wantsSourceOutput } from './output.js';
import {
  getMemory,
  setMemory,
  deleteMemory,
  normalizeMemoryScope,
  validateMemoryContent,
  injectMemoryMessage
} from './memory.js';
import {
  runGatewayAgentLoop,
  runSubagentTask,
  listPipelines,
  runSmartPipeline,
  synthesizeEvolutionFeature,
  applyEvolutionProposalDecision,
  planSoulWorkflow,
  runSoulPlanExecution,
  decideSoulPlanApproval,
  cancelSoulPlan,
  generatePlanClarifyingQuestions
} from './agent.js';
import { runDeepResearch } from './research.js';
import { buildRepoMap } from './repomap.js';

const MCP_TOOLS = [
  {
    name: 'websearch',
    description: 'Web search with dates and freshness filtering. Uses keyed backends when configured (TAVILY_API_KEY / BRAVE_SEARCH_API_KEY / SERPER_API_KEY / EXA_API_KEY) plus keyless Bing news RSS/HTML, DuckDuckGo, SearXNG, and GitHub for code queries; returns { query, results: normalized { title, url, snippet, source, publishedAt? }[], freshness, latestPublishedAt, sourcesTried, count }.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
        limit: { type: 'integer', default: 8, minimum: 1, maximum: 20 },
        freshness: { type: 'string', enum: ['day', 'week', 'month', 'year'], description: 'Recency window; drops dated results older than the window.' },
        news: { type: 'boolean', description: 'Prefer dated news sources (Bing News RSS, Tavily/Serper news).' },
        sources: { type: 'array', items: { type: 'string', enum: ['brave', 'tavily', 'serper', 'exa', 'searxng', 'github', 'duckduckgo', 'bing'] }, description: 'Backends to query; default all enabled (keyed backends only when their env key is set).' }
      },
      required: ['query']
    }
  },
  {
    name: 'gateway_chat',
    description: 'Send a prompt to any Unified AI Gateway group (coding, agent, assistant, text) with automatic failover.',
    inputSchema: {
      type: 'object',
      properties: {
        group: { type: 'string', enum: ['coding', 'agent', 'assistant', 'text'], default: 'coding' },
        prompt: { type: 'string' },
        system: { type: 'string' },
        skill: { type: 'string', description: 'Optional cloud skill id (e.g. code-review, bug-hunt, refactor)' },
        race: { type: 'boolean', description: 'Race 2 providers in parallel and return the fastest response' }
      },
      required: ['prompt']
    }
  },
  {
    name: 'gateway_agent_run',
    description: 'Execute an autonomous multi-step agent loop using cloud skills and registered remote MCP servers.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        skill: { type: 'string', description: 'Optional skill id to guide the agent' },
        group: { type: 'string', enum: ['coding', 'agent', 'assistant'], default: 'agent' },
        useMcps: { type: 'array', items: { type: 'string' }, description: 'Optional list of remote MCP server ids' },
        maxSteps: { type: 'integer', default: 4 }
      },
      required: ['prompt']
    }
  },
  {
    name: 'gateway_list_skills',
    description: 'List all cloud coding/agent skills and registered remote MCP servers.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'gateway_run_skill',
    description: 'Run a named cloud skill (e.g. code-review, bug-hunt, security-audit) against provided code or context.',
    inputSchema: {
      type: 'object',
      properties: {
        skill: { type: 'string' },
        input: { type: 'string' }
      },
      required: ['skill', 'input']
    }
  },
  {
    name: 'gateway_generate_image',
    description: 'Generate an image via Cloudflare Workers AI FLUX / Gemini Image / Pollinations.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        size: { type: 'string', default: '1024x1024' }
      },
      required: ['prompt']
    }
  },
  {
    name: 'gateway_embed',
    description: 'Generate vector embeddings using Cloudflare Workers AI BGE-M3 or Gemini Embedding.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' }
      },
      required: ['text']
    }
  },
  {
    name: 'gateway_structured_json',
    description: 'Generate guaranteed valid JSON matching an optional JSON schema.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        schema: { type: 'object' }
      },
      required: ['prompt']
    }
  },
  {
    name: 'gateway_status',
    description: 'Check live provider health, telemetry, Workers AI / KV bindings, quota usage, and auto-updated free model counts.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'gateway_manage_server',
    description: 'Whole-server manager: inspect or update global server policy (maintenanceMode, routingMode, disabledProviders, providerPriority, enabledEndpoints, edgeCacheEnabled, globalRpmLimit) or trigger server actions (clear_cooldowns, clear_dead_models, clear_sticky_sessions, flush_cache, reset_telemetry).',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['get', 'update', 'action'], default: 'get' },
        config: { type: 'object', description: 'Manager settings patch when mode=update' },
        action: { type: 'string', description: 'Action name when mode=action' },
        params: { type: 'object', description: 'Optional action parameters' }
      }
    }
  },
  {
    name: 'gateway_run_pipeline',
    description: 'List or execute a multi-stage Smart Pipeline (e.g. code-audit-fix, deep-intent-research, spec-to-build, smart-content-polish) persisted in Cloudflare KV.',
    inputSchema: {
      type: 'object',
      properties: {
        pipelineId: { type: 'string', description: 'Pipeline ID (leave blank or set list=true to list available pipelines)' },
        input: { type: 'string', description: 'Input prompt or payload for stage 1' },
        vars: { type: 'object', description: 'Optional template variables' },
        list: { type: 'boolean', description: 'Set true to list all pipelines' }
      }
    }
  },
  {
    name: 'gateway_evolve',
    description: 'Server Evolution & Synthesis Engine: inspect evolution state, trigger telemetry-driven tool promotion/quarantine cycle, synthesize new Skills or Pipelines into staging, approve/reject proposals, or roll back.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['status', 'cycle', 'synthesize', 'approve', 'reject', 'rollback'], default: 'status' },
        goal: { type: 'string', description: 'Feature/gap goal when mode=synthesize' },
        kind: { type: 'string', enum: ['auto', 'skill', 'pipeline'], default: 'auto' },
        proposalId: { type: 'string', description: 'Staged proposal id for approve/reject' }
      }
    }
  },
  {
    name: 'gateway_plan',
    description: 'Plan Mode over the SOUL engine: create an editable step DAG from a goal (optionally with clarifying questions first), inspect it, approve/deny Level-3 steps, edit steps, execute, or cancel.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'get', 'execute', 'decide', 'edit', 'cancel'], default: 'create' },
        goal: { type: 'string', description: 'Goal text when action=create' },
        prompt: { type: 'string', description: 'Alias for goal' },
        context: { type: 'string' },
        skill: { type: 'string', description: 'Optional skill id to guide planning' },
        clarify: { type: 'boolean', description: 'When true, generate clarifying questions before planning' },
        answers: { type: 'object', description: 'Answers to clarifying questions, folded into plan context' },
        steps: { type: 'array', items: { type: 'object' }, description: 'Explicit steps for create, or replacement steps for edit' },
        executeNow: { type: 'boolean', description: 'Execute immediately after creating (create only)' },
        planId: { type: 'string' },
        stepId: { type: 'string', description: 'Step to decide (defaults to the awaiting-approval step)' },
        decision: { type: 'string', enum: ['approve', 'deny'] },
        editedArgs: { type: 'object', description: 'Replacement args for the approved step' },
        useMcps: { type: 'array', items: { type: 'string' } }
      },
      required: ['action']
    }
  },
  {
    name: 'gateway_memory',
    description: 'Persistent memory files (AGENTS.md-style markdown per scope, KV-backed): get, set, or delete the memory that is auto-injected into chat/agent system prompts. Scope defaults to your token scope or shared.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'set', 'delete'], default: 'get' },
        scope: { type: 'string', description: 'Memory scope: "shared" or a virtual-token id' },
        content: { type: 'string', description: 'Markdown content when action=set (max 100k chars)' }
      },
      required: ['action']
    }
  },
  {
    name: 'gateway_subagent',
    description: 'Spawn an isolated child agent (or architect/editor pair) to complete a focused task and return a concise report.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Focused subtask description' },
        mode: { type: 'string', enum: ['default', 'architect_editor'], default: 'default' },
        group: { type: 'string', enum: ['coding', 'agent', 'assistant', 'text'], default: 'agent' },
        skill: { type: 'string' },
        maxSteps: { type: 'integer', default: 3, minimum: 1, maximum: 4 }
      },
      required: ['task']
    }
  },
  {
    name: 'gateway_spec_run',
    description: 'Run a spec-driven development pipeline (kiro-spec: requirements->design->tasks, bugfix-spec: root_cause->patch->regression_checklist, or spec-to-build).',
    inputSchema: {
      type: 'object',
      properties: {
        template: { type: 'string', enum: ['kiro-spec', 'bugfix-spec', 'spec-to-build'], default: 'kiro-spec' },
        input: { type: 'string', description: 'Feature description or bug report' }
      },
      required: ['input']
    }
  },
  {
    name: 'gateway_research',
    description: 'Run iterative Deep Research (query planning -> BM25 web search -> webpage fetch -> cited structured synthesis).',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        maxRounds: { type: 'integer', default: 2, minimum: 1, maximum: 3 },
        sourcesPerRound: { type: 'integer', default: 4, minimum: 2, maximum: 6 }
      },
      required: ['question']
    }
  },
  {
    name: 'gateway_context_outline',
    description: 'Build a compact codebase repo-map of symbol outlines (JS/TS, Python, Go, Rust, Markdown) with secret redaction.',
    inputSchema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, content: { type: 'string' } },
            required: ['path', 'content']
          }
        },
        maxChars: { type: 'integer', default: 12000 }
      },
      required: ['files']
    }
  }
];

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

// Minimal memory resolution for MCP tools (mirrors worker.js rules):
// explicit scope → owning token id → 'shared'; non-admins read own/shared.
async function mcpMemoryMessages(env, authCtx, args, messages) {
  if (args?.noMemory) return messages;
  const candidates = [args?.memoryScope, authCtx && !authCtx.isAdmin ? authCtx.id : null, 'shared'];
  for (const cand of candidates) {
    const scope = normalizeMemoryScope(cand);
    if (!scope) continue;
    if (authCtx && !authCtx.isAdmin && scope !== 'shared' && scope !== String(authCtx.id || '').toLowerCase()) continue;
    const mem = await getMemory(env, scope);
    if (mem?.content?.trim()) return injectMemoryMessage(messages, scope, mem.content).messages;
  }
  return messages;
}

export async function handleMCPRequest(request, env, ctx, authCtx, routeChatFn) {
  let msg;
  try {
    msg = await request.json();
  } catch {
    return rpcError(null, -32700, 'Parse error');
  }

  const { id, method, params } = msg || {};

  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {}, resources: {}, prompts: {} },
      serverInfo: { name: 'unified-ai-gateway', version: '2.1.0' }
    });
  }

  if (method === 'notifications/initialized') {
    return { ok: true, notification: true };
  }

  if (method === 'ping') {
    return rpcResult(id, {});
  }

  if (method === 'resources/list') {
    const resources = listSkills().map(s => ({
      uri: `skill://${s.id}`,
      name: s.name,
      description: s.description,
      mimeType: 'text/markdown'
    }));
    return rpcResult(id, { resources });
  }

  if (method === 'resources/read') {
    const uri = String(params?.uri || '');
    const skillId = uri.startsWith('skill://') ? uri.slice(8) : '';
    const skill = getSkill(skillId);
    if (!skill) return rpcError(id, -32602, `Skill resource not found: ${uri}`);
    return rpcResult(id, {
      contents: [{
        uri,
        mimeType: 'text/markdown',
        text: `# ${skill.name} (${skill.group})\n\n${skill.description}\n\n## Instructions\n${skill.systemPrompt}`
      }]
    });
  }

  if (method === 'prompts/list') {
    const prompts = listSkills().map(s => ({
      name: s.id,
      description: s.description,
      arguments: [{ name: 'input', description: 'Code, logs, or task description', required: true }]
    }));
    return rpcResult(id, { prompts });
  }

  if (method === 'prompts/get') {
    const skill = getSkill(params?.name);
    if (!skill) return rpcError(id, -32602, `Skill prompt not found: ${params?.name}`);
    const userInput = params?.arguments?.input || '';
    return rpcResult(id, {
      description: skill.description,
      messages: [
        { role: 'user', content: { type: 'text', text: `${skill.systemPrompt}\n\n---\n${userInput}` } }
      ]
    });
  }

  if (method === 'tools/list') {
    return rpcResult(id, { tools: MCP_TOOLS });
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments || {};

    if (toolName === 'websearch') {
      const out = await webSearch(args.query, { limit: args.limit, sources: args.sources, freshness: args.freshness, news: args.news }, env);
      return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] });
    }

    if (toolName === 'gateway_status') {
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(getStatusSnapshot(env), null, 2) }]
      });
    }

    if (toolName === 'gateway_list_skills') {
      return rpcResult(id, {
        content: [{
          type: 'text',
          text: JSON.stringify({ skills: listSkills(), remoteMcps: listRemoteMcps() }, null, 2)
        }]
      });
    }

    if (toolName === 'gateway_run_skill') {
      const skill = getSkill(args.skill);
      if (!skill) return rpcError(id, -32602, `Unknown skill: ${args.skill}`);
      const res = await routeChatFn({
        env,
        ctx,
        payload: {
          model: skill.group,
          messages: [
            { role: 'system', content: skill.systemPrompt },
            { role: 'user', content: String(args.input || '') }
          ]
        },
        forcedGroup: skill.group
      });
      if (!res.ok) return rpcError(id, -32000, res.error || 'Upstream error');
      const reply = conciseReply(res.json?.choices?.[0]?.message?.content || '', wantsSourceOutput(args.input));
      return rpcResult(id, { content: [{ type: 'text', text: reply }] });
    }

    if (toolName === 'gateway_agent_run') {
      const grp = args.group || 'agent';
      if (authCtx?.allowedGroups && !authCtx.allowedGroups.includes(grp)) {
        return rpcError(id, -32003, `Token not allowed for group: ${grp}`);
      }
      const res = await runGatewayAgentLoop({
        env,
        ctx,
        messages: await mcpMemoryMessages(env, authCtx, args, [{ role: 'user', content: String(args.prompt || '') }]),
        group: grp,
        skillId: args.skill || null,
        useMcps: args.useMcps || null,
        maxSteps: args.maxSteps || 4,
        conciseOutput: args.conciseOutput !== false
      });
      if (!res.ok) return rpcError(id, -32000, res.error || 'Agent execution failed');
      return rpcResult(id, {
        content: [{
          type: 'text',
          text: JSON.stringify({
            provider: res.provider,
            model: res.model,
            steps: res.steps,
            toolTrace: res.toolTrace,
            reply: res.reply
          }, null, 2)
        }]
      });
    }

    if (toolName === 'gateway_chat') {
      const skill = getSkill(args.skill);
      const grp = skill?.group || args.group || 'coding';
      if (authCtx?.allowedGroups && !authCtx.allowedGroups.includes(grp)) {
        return rpcError(id, -32003, `Token not allowed for group: ${grp}`);
      }
      const messages = [];
      if (skill) messages.push({ role: 'system', content: skill.systemPrompt });
      if (args.system) messages.push({ role: 'system', content: String(args.system) });
      messages.push({ role: 'user', content: String(args.prompt || '') });
      const finalMessages = await mcpMemoryMessages(env, authCtx, args, messages);
      const res = await routeChatFn({
        env,
        ctx,
        payload: { model: grp, messages: finalMessages, race: Boolean(args.race) },
        forcedGroup: grp
      });
      if (!res.ok) return rpcError(id, -32000, res.error || 'Upstream error');
      const rawReply = res.json?.choices?.[0]?.message?.content || '';
      const reply = conciseReply(rawReply, wantsSourceOutput(args.prompt));
      return rpcResult(id, { content: [{ type: 'text', text: reply }] });
    }

    if (toolName === 'gateway_generate_image') {
      const res = await routeImageGeneration({ env, ctx, prompt: String(args.prompt || ''), size: args.size || '1024x1024' });
      if (!res.ok) return rpcError(id, -32000, res.error || 'Image error');
      return rpcResult(id, {
        content: [{
          type: 'text',
          text: JSON.stringify({
            provider: res.provider,
            model: res.model,
            mime_type: res.json?.data?.[0]?.mime_type,
            b64_length: res.json?.data?.[0]?.b64_json?.length || 0,
            b64_preview: (res.json?.data?.[0]?.b64_json || '').slice(0, 80) + '...'
          })
        }]
      });
    }

    if (toolName === 'gateway_embed') {
      const res = await routeEmbeddings({ env, input: String(args.text || '') });
      if (!res.ok) return rpcError(id, -32000, res.error || 'Embedding error');
      const vec = res.json?.data?.[0]?.embedding || [];
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify({ provider: res.provider, model: res.model, dimensions: vec.length, sample: vec.slice(0, 6) }) }]
      });
    }

    if (toolName === 'gateway_structured_json') {
      const res = await executeStructuredJson({
        env,
        ctx,
        payload: { model: 'agent', messages: [{ role: 'user', content: String(args.prompt || '') }] },
        forcedGroup: 'agent',
        schema: args.schema || null
      });
      if (!res.ok) return rpcError(id, -32000, res.error || 'Structured JSON error');
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(res.parsed, null, 2) }]
      });
    }

    if (toolName === 'gateway_manage_server') {
      const mode = String(args.mode || 'get').toLowerCase();
      if (mode === 'get') {
        return rpcResult(id, {
          content: [{ type: 'text', text: JSON.stringify(getServerManagerConfig(), null, 2) }]
        });
      }
      if (!authCtx?.isAdmin) {
        return rpcError(id, -32003, 'Admin master token required to mutate server manager state');
      }
      if (mode === 'update') {
        const updated = await updateServerManagerConfig(env, args.config || {});
        return rpcResult(id, {
          content: [{ type: 'text', text: JSON.stringify({ ok: true, manager: updated }, null, 2) }]
        });
      }
      if (mode === 'action') {
        try {
          const out = await runServerManagerAction(env, args.action, args.params || {});
          return rpcResult(id, {
            content: [{ type: 'text', text: JSON.stringify(out, null, 2) }]
          });
        } catch (err) {
          return rpcError(id, -32602, err.message);
        }
      }
      return rpcError(id, -32602, `Unknown manager mode: ${mode}`);
    }

    if (toolName === 'gateway_run_pipeline') {
      if (args.list || !args.pipelineId) {
        return rpcResult(id, {
          content: [{ type: 'text', text: JSON.stringify({ pipelines: listPipelines() }, null, 2) }]
        });
      }
      const res = await runSmartPipeline({
        env,
        ctx,
        pipelineOrId: String(args.pipelineId),
        input: String(args.input || ''),
        vars: args.vars || {}
      });
      if (!res.ok) return rpcError(id, -32000, res.error || 'Pipeline execution failed');
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
      });
    }

    if (toolName === 'gateway_evolve') {
      const mode = String(args.mode || 'status').toLowerCase();
      if (mode === 'status') {
        return rpcResult(id, {
          content: [{ type: 'text', text: JSON.stringify(getEvolutionSnapshot(), null, 2) }]
        });
      }
      if (!authCtx?.isAdmin) {
        return rpcError(id, -32003, 'Admin master token required for evolution mutations');
      }
      if (mode === 'cycle') {
        const res = await runServerEvolutionCycle(env);
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] });
      }
      if (mode === 'synthesize') {
        const res = await synthesizeEvolutionFeature({ env, ctx, goal: args.goal || 'Reliability helper', kind: args.kind || 'auto' });
        if (!res.ok) return rpcError(id, -32000, res.error || 'Synthesis failed');
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] });
      }
      if (mode === 'approve' || mode === 'reject') {
        const res = await applyEvolutionProposalDecision(env, args.proposalId, mode);
        if (!res.ok) return rpcError(id, -32602, res.error || 'Proposal error');
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] });
      }
      if (mode === 'rollback') {
        const res = await rollbackEvolution(env);
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] });
      }
      return rpcError(id, -32602, `Unknown evolution mode: ${mode}`);
    }

    if (toolName === 'gateway_plan') {
      const action = String(args.action || 'create').toLowerCase();
      try {
        if (action === 'create') {
          let contextText = String(args.context || '');
          let questions = [];
          if (args.clarify === true && !Array.isArray(args.steps)) {
            questions = await generatePlanClarifyingQuestions({ env, ctx, goal: args.goal || args.prompt, context: contextText });
            if (args.answers && typeof args.answers === 'object') {
              contextText = `${contextText}\nClarifying answers: ${JSON.stringify(args.answers).slice(0, 1500)}`.trim();
            }
          }
          const plan = await planSoulWorkflow({
            env, ctx,
            goal: args.goal || args.prompt,
            context: contextText,
            skillId: args.skill || null,
            useMcps: args.useMcps || null,
            explicitSteps: Array.isArray(args.steps) ? args.steps : null
          });
          const resultPlan = args.executeNow === true
            ? await runSoulPlanExecution({ env, ctx, planId: plan.id })
            : plan;
          return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, mode: 'plan', plan: resultPlan, questions }, null, 2) }] });
        }
        if (action === 'get') {
          const plan = await getSoulPlan(env, String(args.planId || ''));
          if (!plan) return rpcError(id, -32602, 'Plan not found');
          return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, plan }, null, 2) }] });
        }
        if (action === 'execute') {
          const plan = await runSoulPlanExecution({ env, ctx, planId: String(args.planId || '') });
          return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, plan }, null, 2) }] });
        }
        if (action === 'decide') {
          if (!authCtx?.isAdmin) return rpcError(id, -32003, 'Admin master token required to decide plan approvals');
          const plan = await decideSoulPlanApproval({
            env, ctx,
            planId: String(args.planId || ''),
            stepId: args.stepId || null,
            decision: args.decision === 'deny' ? 'deny' : 'approve',
            editedArgs: args.editedArgs || null
          });
          return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, plan }, null, 2) }] });
        }
        if (action === 'edit') {
          if (!authCtx?.isAdmin) return rpcError(id, -32003, 'Admin master token required to edit plans');
          if (!Array.isArray(args.steps) || !args.steps.length) return rpcError(id, -32602, 'steps array is required to edit a plan');
          const old = await getSoulPlan(env, String(args.planId || ''));
          if (!old) return rpcError(id, -32602, 'Plan not found');
          if (old.status !== 'planned' && old.status !== 'awaiting_approval') {
            return rpcError(id, -32602, `Cannot edit a plan in status "${old.status}"`);
          }
          const oldId = old.id;
          await cancelSoulPlan({ env, planId: oldId });
          const plan = await planSoulWorkflow({
            env, ctx,
            goal: old.goal,
            context: old.context || '',
            skillId: old.skillId || null,
            useMcps: old.useMcps ?? null,
            explicitSteps: args.steps
          });
          return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, plan, supersedes: oldId }, null, 2) }] });
        }
        if (action === 'cancel') {
          const plan = await cancelSoulPlan({ env, planId: String(args.planId || '') });
          if (!plan) return rpcError(id, -32602, 'Plan not found');
          return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, plan }, null, 2) }] });
        }
        return rpcError(id, -32602, `Unknown plan action: ${action}`);
      } catch (err) {
        return rpcError(id, -32000, err?.message || 'Plan operation failed');
      }
    }

    if (toolName === 'gateway_memory') {
      const action = String(args.action || 'get').toLowerCase();
      const scope = normalizeMemoryScope(args.scope || (!authCtx?.isAdmin ? authCtx?.id : null) || 'shared');
      if (!scope) return rpcError(id, -32602, 'Invalid memory scope');
      const ownScope = String(authCtx?.id || '').toLowerCase();
      const canRead = Boolean(authCtx?.isAdmin) || scope === 'shared' || scope === ownScope;
      const canWrite = Boolean(authCtx?.isAdmin) || scope === ownScope;
      if (action === 'get') {
        if (!canRead) return rpcError(id, -32003, 'Memory scope not readable by this token');
        const mem = await getMemory(env, scope);
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, scope, content: mem?.content || '', updatedAt: mem?.updatedAt || null }, null, 2) }] });
      }
      if (action === 'set') {
        if (!canWrite) return rpcError(id, -32003, 'Memory scope not writable by this token');
        const check = validateMemoryContent(args.content);
        if (!check.ok) return rpcError(id, -32602, check.error);
        const rec = await setMemory(env, scope, args.content);
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, scope, updatedAt: rec.updatedAt, chars: rec.content.length }, null, 2) }] });
      }
      if (action === 'delete') {
        if (!canWrite) return rpcError(id, -32003, 'Memory scope not writable by this token');
        const deleted = await deleteMemory(env, scope);
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, deleted }, null, 2) }] });
      }
      return rpcError(id, -32602, `Unknown memory action: ${action}`);
    }

    if (toolName === 'gateway_subagent') {
      try {
        const res = await runSubagentTask({
          env,
          ctx,
          task: args?.task,
          mode: args?.mode || 'default',
          group: args?.group || 'agent',
          skill: args?.skill || null,
          maxSteps: args?.maxSteps || 3
        });
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] });
      } catch (err) {
        return rpcError(id, -32602, err?.message || 'Subagent execution failed');
      }
    }

    if (toolName === 'gateway_spec_run') {
      const tpl = ['kiro-spec', 'bugfix-spec', 'spec-to-build'].includes(args?.template) ? args.template : 'kiro-spec';
      const res = await runSmartPipeline({ env, ctx, pipelineOrId: tpl, input: String(args?.input || '') });
      if (!res.ok) return rpcError(id, -32000, res.error || 'Spec pipeline failed');
      return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] });
    }

    if (toolName === 'gateway_research') {
      try {
        const res = await runDeepResearch({
          env,
          ctx,
          question: args?.question,
          maxRounds: args?.maxRounds || 2,
          sourcesPerRound: args?.sourcesPerRound || 4
        });
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] });
      } catch (err) {
        return rpcError(id, -32602, err?.message || 'Research failed');
      }
    }

    if (toolName === 'gateway_context_outline') {
      const res = buildRepoMap(args?.files || [], { maxChars: args?.maxChars || 12000 });
      return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] });
    }

    return rpcError(id, -32601, `Unknown tool: ${toolName}`);
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}
