/**
 * Bidirectional Anthropic Messages API (/v1/messages) <-> OpenAI Chat Completions translator.
 * Allows standard Claude Code and Anthropic SDKs to target this gateway seamlessly.
 */

export function anthropicToOpenAI(body, resolvedModel) {
  const messages = [];

  if (body.system) {
    const sysText = Array.isArray(body.system)
      ? body.system.map(b => (typeof b === 'string' ? b : b.text || '')).filter(Boolean).join('\n\n')
      : String(body.system);
    if (sysText) {
      messages.push({ role: 'system', content: sysText });
    }
  }

  for (const msg of body.messages || []) {
    if (typeof msg.content === 'string') {
      messages.push({ role: msg.role, content: msg.content });
      continue;
    }

    if (!Array.isArray(msg.content)) {
      messages.push({ role: msg.role, content: String(msg.content ?? '') });
      continue;
    }

    if (msg.role === 'assistant') {
      const textParts = [];
      const toolCalls = [];
      for (const block of msg.content) {
        if (block.type === 'text' && block.text) {
          textParts.push(block.text);
        } else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id || `call_${Math.random().toString(36).slice(2, 10)}`,
            type: 'function',
            function: {
              name: block.name,
              arguments: typeof block.input === 'string' ? block.input : JSON.stringify(block.input || {})
            }
          });
        }
      }
      if (textParts.length || toolCalls.length) {
        const out = {
          role: 'assistant',
          content: textParts.length ? textParts.join('\n') : null
        };
        if (toolCalls.length) out.tool_calls = toolCalls;
        messages.push(out);
      }
    } else {
      // User message may contain text, images, and tool_result blocks
      const userParts = [];
      const toolResults = [];
      for (const block of msg.content) {
        if (block.type === 'text') {
          userParts.push({ type: 'text', text: block.text || '' });
        } else if (block.type === 'image' && block.source) {
          const url = block.source.type === 'base64'
            ? `data:${block.source.media_type || 'image/png'};base64,${block.source.data}`
            : block.source.url;
          if (url) userParts.push({ type: 'image_url', image_url: { url } });
        } else if (block.type === 'tool_result') {
          const contentStr = Array.isArray(block.content)
            ? block.content.map(c => (typeof c === 'string' ? c : c.text || JSON.stringify(c))).join('\n')
            : (typeof block.content === 'string' ? block.content : JSON.stringify(block.content ?? ''));
          toolResults.push({
            role: 'tool',
            tool_call_id: block.tool_use_id,
            content: contentStr || (block.is_error ? '[Tool error]' : '[ok]')
          });
        }
      }
      for (const tr of toolResults) messages.push(tr);
      if (userParts.length === 1 && userParts[0].type === 'text') {
        messages.push({ role: 'user', content: userParts[0].text });
      } else if (userParts.length > 0) {
        messages.push({ role: 'user', content: userParts });
      }
    }
  }

  const openaiReq = {
    model: resolvedModel || body.model || 'coding',
    messages,
    max_tokens: body.max_tokens ?? body.max_output_tokens ?? body.max_completion_tokens ?? 4096,
    stream: Boolean(body.stream)
  };

  if (body.temperature !== undefined) openaiReq.temperature = body.temperature;
  if (body.top_p !== undefined) openaiReq.top_p = body.top_p;
  if (body.metadata?.user_id) openaiReq.user = String(body.metadata.user_id);
  if (body.thinking?.type === 'enabled') {
    const budget = Number(body.thinking.budget_tokens || 0);
    openaiReq.reasoning_effort = budget >= 8192 ? 'high' : (budget >= 2048 ? 'medium' : 'low');
  }
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length) {
    openaiReq.stop = body.stop_sequences;
  }

  if (Array.isArray(body.tools) && body.tools.length) {
    openaiReq.tools = body.tools.map(t => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: t.input_schema || { type: 'object', properties: {} }
      }
    }));
  }

  if (body.tool_choice) {
    if (body.tool_choice.type === 'auto') openaiReq.tool_choice = 'auto';
    else if (body.tool_choice.type === 'none') openaiReq.tool_choice = 'none';
    else if (body.tool_choice.type === 'any') openaiReq.tool_choice = 'required';
    else if (body.tool_choice.type === 'tool' && body.tool_choice.name) {
      openaiReq.tool_choice = { type: 'function', function: { name: body.tool_choice.name } };
    }
  }

  return openaiReq;
}

function mapFinishReason(reason) {
  if (reason === 'tool_calls') return 'tool_use';
  if (reason === 'length') return 'max_tokens';
  return 'end_turn';
}

export function openAIToAnthropicResponse(oai, requestedModel) {
  const choice = oai?.choices?.[0] || {};
  const msg = choice.message || {};
  const content = [];

  if (msg.content) {
    content.push({ type: 'text', text: msg.content });
  }
  if (Array.isArray(msg.tool_calls)) {
    for (const tc of msg.tool_calls) {
      let parsedInput = {};
      try {
        parsedInput = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedInput = { raw: tc.function?.arguments || '' };
      }
      content.push({
        type: 'tool_use',
        id: tc.id || `toolu_${Math.random().toString(36).slice(2, 10)}`,
        name: tc.function?.name || 'unknown',
        input: parsedInput
      });
    }
  }
  if (!content.length) {
    content.push({ type: 'text', text: '' });
  }

  return {
    id: oai.id ? `msg_${String(oai.id).replace(/[^a-zA-Z0-9_-]/g, '')}` : `msg_${Date.now()}`,
    type: 'message',
    role: 'assistant',
    model: requestedModel || oai.model || 'coding',
    content,
    stop_reason: mapFinishReason(choice.finish_reason),
    stop_sequence: null,
    usage: {
      input_tokens: oai.usage?.prompt_tokens || 0,
      output_tokens: oai.usage?.completion_tokens || 0
    }
  };
}

export function openAIStreamToAnthropicStream(openaiReadable, requestedModel) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const msgId = `msg_${Date.now()}`;

  let buffer = '';
  let started = false;
  let thinkingBlockIndex = -1;
  let textBlockIndex = -1;
  let nextBlockIndex = 0;
  const toolBlocks = new Map(); // oai tool index -> anthropic block index
  let finishReason = 'end_turn';
  let outputTokens = 0;
  let reader = null;

  function sse(event, data) {
    return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  return new ReadableStream({
    async start(controller) {
      reader = openaiReadable.getReader();

      function ensureStarted() {
        if (!started) {
          started = true;
          controller.enqueue(sse('message_start', {
            type: 'message_start',
            message: {
              id: msgId,
              type: 'message',
              role: 'assistant',
              model: requestedModel || 'coding',
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 0, output_tokens: 0 }
            }
          }));
        }
      }

      function closeOpenBlocks() {
        if (thinkingBlockIndex >= 0) {
          controller.enqueue(sse('content_block_stop', { type: 'content_block_stop', index: thinkingBlockIndex }));
          thinkingBlockIndex = -1;
        }
        if (textBlockIndex >= 0) {
          controller.enqueue(sse('content_block_stop', { type: 'content_block_stop', index: textBlockIndex }));
          textBlockIndex = -1;
        }
        for (const [, entry] of toolBlocks.entries()) {
          controller.enqueue(sse('content_block_stop', { type: 'content_block_stop', index: entry.blockIdx }));
        }
        toolBlocks.clear();
      }

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') {
              ensureStarted();
              closeOpenBlocks();
              controller.enqueue(sse('message_delta', {
                type: 'message_delta',
                delta: { stop_reason: finishReason, stop_sequence: null },
                usage: { output_tokens: outputTokens }
              }));
              controller.enqueue(sse('message_stop', { type: 'message_stop' }));
              controller.close();
              return;
            }

            let chunk;
            try { chunk = JSON.parse(payload); } catch { continue; }
            ensureStarted();

            if (chunk.usage?.completion_tokens) outputTokens = chunk.usage.completion_tokens;
            const choice = chunk.choices?.[0];
            if (!choice) continue;
            if (choice.finish_reason) finishReason = mapFinishReason(choice.finish_reason);

            const delta = choice.delta || {};
            const thinkStr = delta.reasoning_content || delta.reasoning;
            if (typeof thinkStr === 'string' && thinkStr.length > 0) {
              if (thinkingBlockIndex < 0) {
                thinkingBlockIndex = nextBlockIndex++;
                controller.enqueue(sse('content_block_start', {
                  type: 'content_block_start',
                  index: thinkingBlockIndex,
                  content_block: { type: 'thinking', thinking: '' }
                }));
              }
              controller.enqueue(sse('content_block_delta', {
                type: 'content_block_delta',
                index: thinkingBlockIndex,
                delta: { type: 'thinking_delta', thinking: thinkStr }
              }));
            }

            if (delta.content) {
              if (thinkingBlockIndex >= 0) {
                controller.enqueue(sse('content_block_stop', { type: 'content_block_stop', index: thinkingBlockIndex }));
                thinkingBlockIndex = -1;
              }
              if (textBlockIndex < 0) {
                textBlockIndex = nextBlockIndex++;
                controller.enqueue(sse('content_block_start', {
                  type: 'content_block_start',
                  index: textBlockIndex,
                  content_block: { type: 'text', text: '' }
                }));
              }
              controller.enqueue(sse('content_block_delta', {
                type: 'content_block_delta',
                index: textBlockIndex,
                delta: { type: 'text_delta', text: delta.content }
              }));
            }

            if (Array.isArray(delta.tool_calls)) {
              if (thinkingBlockIndex >= 0) {
                controller.enqueue(sse('content_block_stop', { type: 'content_block_stop', index: thinkingBlockIndex }));
                thinkingBlockIndex = -1;
              }
              if (textBlockIndex >= 0) {
                controller.enqueue(sse('content_block_stop', { type: 'content_block_stop', index: textBlockIndex }));
                textBlockIndex = -1;
              }
              for (const tc of delta.tool_calls) {
                const tcIdx = tc.index ?? 0;
                const existing = toolBlocks.get(tcIdx);
                if (existing && tc.id && existing.id && tc.id !== existing.id) {
                  controller.enqueue(sse('content_block_stop', { type: 'content_block_stop', index: existing.blockIdx }));
                  toolBlocks.delete(tcIdx);
                }
                if (!toolBlocks.has(tcIdx)) {
                  const blockIdx = nextBlockIndex++;
                  const toolId = tc.id || `toolu_${blockIdx}`;
                  toolBlocks.set(tcIdx, { blockIdx, id: toolId });
                  controller.enqueue(sse('content_block_start', {
                    type: 'content_block_start',
                    index: blockIdx,
                    content_block: {
                      type: 'tool_use',
                      id: toolId,
                      name: tc.function?.name || 'tool',
                      input: {}
                    }
                  }));
                }
                if (tc.function?.arguments) {
                  controller.enqueue(sse('content_block_delta', {
                    type: 'content_block_delta',
                    index: toolBlocks.get(tcIdx).blockIdx,
                    delta: { type: 'input_json_delta', partial_json: tc.function.arguments }
                  }));
                }
              }
            }
          }
        }
        ensureStarted();
        closeOpenBlocks();
        controller.enqueue(sse('message_delta', {
          type: 'message_delta',
          delta: { stop_reason: finishReason, stop_sequence: null },
          usage: { output_tokens: outputTokens }
        }));
        controller.enqueue(sse('message_stop', { type: 'message_stop' }));
        controller.close();
      } catch (err) {
        if (started) {
          closeOpenBlocks();
          controller.enqueue(sse('error', { type: 'error', error: { type: 'api_error', message: err?.message || 'Upstream stream interrupted' } }));
          controller.enqueue(sse('message_delta', {
            type: 'message_delta',
            delta: { stop_reason: 'end_turn', stop_sequence: null },
            usage: { output_tokens: outputTokens }
          }));
          controller.enqueue(sse('message_stop', { type: 'message_stop' }));
          controller.close();
        } else {
          controller.error(err);
        }
      }
    },
    cancel() {
      try { return reader?.cancel(); } catch {}
    }
  });
}

/**
 * Bidirectional OpenAI Responses API (/v1/responses) <-> Chat Completions translator.
 * Supports OpenAI SDK v5+, @ai-sdk/openai v2+, Codex CLI, and Agents SDK seamlessly.
 */
export function responsesToOpenAI(body, resolvedModel) {
  const messages = [];
  if (body?.instructions) {
    messages.push({ role: 'system', content: String(body.instructions) });
  }

  const input = body?.input;
  if (typeof input === 'string') {
    messages.push({ role: 'user', content: input });
  } else if (Array.isArray(input)) {
    let pendingCalls = [];
    const flushCalls = () => {
      if (pendingCalls.length) {
        messages.push({ role: 'assistant', content: null, tool_calls: pendingCalls });
        pendingCalls = [];
      }
    };

    for (const item of input) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'function_call') {
        pendingCalls.push({
          id: item.call_id || item.id || `call_${Math.random().toString(36).slice(2, 10)}`,
          type: 'function',
          function: {
            name: item.name || 'tool',
            arguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || {})
          }
        });
        continue;
      }
      flushCalls();
      if (item.type === 'reasoning' || item.type === 'item_reference') {
        continue;
      }
      if (item.type === 'input_text' || item.type === 'text') {
        if (item.text) messages.push({ role: item.role || 'user', content: String(item.text) });
        continue;
      }
      if (item.type === 'function_call_output') {
        const outStr = Array.isArray(item.output)
          ? item.output.map(p => (typeof p === 'string' ? p : (p?.text ?? JSON.stringify(p)))).join('\n')
          : (typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? ''));
        messages.push({
          role: 'tool',
          tool_call_id: item.call_id || item.id || '',
          content: outStr
        });
        continue;
      }
      const role = item.role || 'user';
      if (typeof item.content === 'string') {
        messages.push({ role, content: item.content });
      } else if (Array.isArray(item.content)) {
        const parts = [];
        for (const p of item.content) {
          if (!p) continue;
          if (typeof p === 'string') { parts.push({ type: 'text', text: p }); continue; }
          if ((p.type === 'input_text' || p.type === 'output_text' || p.type === 'text') && p.text !== undefined) {
            parts.push({ type: 'text', text: String(p.text) });
          } else if (p.type === 'input_image' && (p.image_url || p.url)) {
            const url = typeof p.image_url === 'string' ? p.image_url : (p.image_url?.url || p.url);
            if (url) parts.push({ type: 'image_url', image_url: { url } });
          } else if (p.type === 'image_url' && p.image_url) {
            const url = typeof p.image_url === 'string' ? p.image_url : p.image_url.url;
            if (url) parts.push({ type: 'image_url', image_url: { url } });
          }
        }
        if (parts.length === 1 && parts[0].type === 'text') {
          messages.push({ role, content: parts[0].text });
        } else if (parts.length > 0) {
          messages.push({ role, content: parts });
        }
      }
    }
    flushCalls();
  }

  const out = {
    model: resolvedModel || body?.model || 'auto',
    messages: messages.length ? messages : [{ role: 'user', content: '' }],
    stream: Boolean(body?.stream)
  };
  const effMax = body?.max_output_tokens ?? body?.max_tokens ?? body?.max_completion_tokens;
  if (effMax !== undefined) out.max_tokens = effMax;
  if (body?.temperature !== undefined) out.temperature = body.temperature;
  if (body?.top_p !== undefined) out.top_p = body.top_p;
  if (body?.reasoning?.effort) out.reasoning_effort = body.reasoning.effort;
  if (body?.prompt_cache_key) out.prompt_cache_key = body.prompt_cache_key;
  if (body?.user) out.user = body.user;
  if (body?.text?.format && typeof body.text.format === 'object') {
    const fmt = body.text.format;
    if (fmt.type === 'json_object') out.response_format = { type: 'json_object' };
    else if (fmt.type === 'json_schema' && fmt.schema) {
      out.response_format = { type: 'json_schema', json_schema: { name: fmt.name || 'schema', schema: fmt.schema } };
    }
  }
  if (Array.isArray(body?.tools) && body.tools.length) {
    out.tools = body.tools.map(t => {
      if (t.function) return t;
      return {
        type: 'function',
        function: {
          name: t.name,
          description: t.description || '',
          parameters: t.parameters || { type: 'object', properties: {} }
        }
      };
    });
  }
  if (body?.tool_choice !== undefined) {
    if (body.tool_choice?.type === 'function' && body.tool_choice?.name && !body.tool_choice.function) {
      out.tool_choice = { type: 'function', function: { name: body.tool_choice.name } };
    } else {
      out.tool_choice = body.tool_choice;
    }
  }
  return out;
}

export function openAIToResponsesResponse(oai, requestedModel) {
  const ch = oai?.choices?.[0] || {};
  const msg = ch.message || {};
  const output = [];
  const respId = oai?.id ? `resp_${String(oai.id).replace(/[^a-zA-Z0-9_-]/g, '')}` : `resp_${Date.now()}`;

  const fallbackReasoning = !msg.content && !msg.tool_calls?.length
    ? (typeof msg.reasoning === 'string' && msg.reasoning.trim() ? msg.reasoning : (typeof msg.reasoning_content === 'string' ? msg.reasoning_content : ''))
    : '';
  const visibleContent = (typeof msg.content === 'string' && msg.content.length > 0) ? msg.content : fallbackReasoning;

  if (typeof visibleContent === 'string' && visibleContent.length > 0) {
    output.push({
      id: `msg_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: visibleContent, annotations: [] }]
    });
  }
  if (Array.isArray(msg.tool_calls)) {
    for (let i = 0; i < msg.tool_calls.length; i++) {
      const tc = msg.tool_calls[i];
      output.push({
        id: `fc_${Date.now()}_${i}`,
        type: 'function_call',
        status: 'completed',
        call_id: tc.id || `call_${i}`,
        name: tc.function?.name || 'tool',
        arguments: typeof tc.function?.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function?.arguments || {})
      });
    }
  }
  if (!output.length) {
    output.push({
      id: `msg_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: '', annotations: [] }]
    });
  }

  const isIncomplete = ch.finish_reason === 'length';
  return {
    id: respId,
    object: 'response',
    created_at: oai?.created || Math.floor(Date.now() / 1000),
    status: isIncomplete ? 'incomplete' : 'completed',
    incomplete_details: isIncomplete ? { reason: 'max_output_tokens' } : null,
    model: requestedModel || oai?.model || 'auto',
    output,
    output_text: visibleContent,
    usage: {
      input_tokens: oai?.usage?.prompt_tokens || 0,
      output_tokens: oai?.usage?.completion_tokens || 0,
      total_tokens: oai?.usage?.total_tokens || ((oai?.usage?.prompt_tokens || 0) + (oai?.usage?.completion_tokens || 0))
    }
  };
}

export function openAIStreamToResponsesStream(openaiReadable, requestedModel) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const respId = `resp_${Date.now()}`;
  const msgItemId = `msg_${Date.now()}`;
  let buffer = '';
  let textOpened = false;
  let msgOutputIdx = null;
  let fullText = '';
  let reasoningText = '';
  const toolItems = new Map();
  let outputIndex = 0;
  let finishReason = null;
  let usage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  let reader = null;
  let seq = 0;

  const sse = (event, data) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify({ ...data, sequence_number: seq++ })}\n\n`);

  const ensureTextItemOpened = (controller) => {
    if (textOpened) return;
    textOpened = true;
    msgOutputIdx = outputIndex++;
    controller.enqueue(sse('response.output_item.added', {
      type: 'response.output_item.added',
      output_index: msgOutputIdx,
      item: { id: msgItemId, type: 'message', role: 'assistant', status: 'in_progress', content: [] }
    }));
    controller.enqueue(sse('response.content_part.added', {
      type: 'response.content_part.added',
      item_id: msgItemId,
      output_index: msgOutputIdx,
      content_index: 0,
      part: { type: 'output_text', text: '', annotations: [] }
    }));
  };

  return new ReadableStream({
    async start(controller) {
      reader = openaiReadable.getReader();
      let closed = false;
      const emitCompleted = () => {
        if (closed) return;
        closed = true;
        // If a reasoning model emitted only reasoning and zero visible content/tools,
        // emit reasoningText as output_text so strict Responses clients never show a blank bubble.
        if (!textOpened && toolItems.size === 0 && reasoningText.trim()) {
          ensureTextItemOpened(controller);
          fullText = reasoningText;
          controller.enqueue(sse('response.output_text.delta', {
            type: 'response.output_text.delta',
            item_id: msgItemId,
            output_index: msgOutputIdx,
            content_index: 0,
            delta: reasoningText
          }));
        }
        const indexedOutput = [];
        if (textOpened) {
          controller.enqueue(sse('response.output_text.done', {
            type: 'response.output_text.done',
            item_id: msgItemId,
            output_index: msgOutputIdx,
            content_index: 0,
            text: fullText
          }));
          const textPart = { type: 'output_text', text: fullText, annotations: [] };
          controller.enqueue(sse('response.content_part.done', {
            type: 'response.content_part.done',
            item_id: msgItemId,
            output_index: msgOutputIdx,
            content_index: 0,
            part: textPart
          }));
          const msgItem = {
            id: msgItemId,
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [textPart]
          };
          controller.enqueue(sse('response.output_item.done', { type: 'response.output_item.done', output_index: msgOutputIdx, item: msgItem }));
          indexedOutput.push({ idx: msgOutputIdx, item: msgItem });
        }
        for (const [, ti] of toolItems.entries()) {
          const fcItem = {
            id: ti.itemId,
            type: 'function_call',
            status: 'completed',
            call_id: ti.callId,
            name: ti.name,
            arguments: ti.args
          };
          controller.enqueue(sse('response.function_call_arguments.done', {
            type: 'response.function_call_arguments.done',
            item_id: ti.itemId,
            output_index: ti.outputIdx,
            arguments: ti.args
          }));
          controller.enqueue(sse('response.output_item.done', { type: 'response.output_item.done', output_index: ti.outputIdx, item: fcItem }));
          indexedOutput.push({ idx: ti.outputIdx, item: fcItem });
        }
        indexedOutput.sort((a, b) => a.idx - b.idx);
        const output = indexedOutput.map(x => x.item);
        const isIncomplete = finishReason === 'length';
        controller.enqueue(sse(isIncomplete ? 'response.incomplete' : 'response.completed', {
          type: isIncomplete ? 'response.incomplete' : 'response.completed',
          response: {
            id: respId,
            object: 'response',
            created_at: Math.floor(Date.now() / 1000),
            status: isIncomplete ? 'incomplete' : 'completed',
            incomplete_details: isIncomplete ? { reason: 'max_output_tokens' } : null,
            model: requestedModel || 'auto',
            output,
            output_text: fullText,
            usage
          }
        }));
        controller.close();
      };

      try {
        controller.enqueue(sse('response.created', {
          type: 'response.created',
          response: { id: respId, object: 'response', status: 'in_progress', model: requestedModel || 'auto', output: [] }
        }));

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') {
              emitCompleted();
              return;
            }
            let chunk;
            try { chunk = JSON.parse(payload); } catch { continue; }
            if (chunk.usage) {
              usage = {
                input_tokens: chunk.usage.prompt_tokens || 0,
                output_tokens: chunk.usage.completion_tokens || 0,
                total_tokens: chunk.usage.total_tokens || 0
              };
            }
            const choice = chunk.choices?.[0];
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            const delta = choice?.delta;
            if (!delta) continue;
            const rDelta = typeof delta.reasoning === 'string' && delta.reasoning.length > 0
              ? delta.reasoning
              : (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0 ? delta.reasoning_content : '');
            if (rDelta) {
              reasoningText += rDelta;
            }
            if (typeof delta.content === 'string' && delta.content.length > 0) {
              ensureTextItemOpened(controller);
              fullText += delta.content;
              controller.enqueue(sse('response.output_text.delta', {
                type: 'response.output_text.delta',
                item_id: msgItemId,
                output_index: msgOutputIdx,
                content_index: 0,
                delta: delta.content
              }));
            }
            if (Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0;
                if (!toolItems.has(idx)) {
                  const ti = {
                    itemId: `fc_${Date.now()}_${idx}`,
                    callId: tc.id || `call_${idx}`,
                    name: tc.function?.name || 'tool',
                    args: '',
                    outputIdx: outputIndex++
                  };
                  toolItems.set(idx, ti);
                  controller.enqueue(sse('response.output_item.added', {
                    type: 'response.output_item.added',
                    output_index: ti.outputIdx,
                    item: { id: ti.itemId, type: 'function_call', status: 'in_progress', call_id: ti.callId, name: ti.name, arguments: '' }
                  }));
                }
                if (tc.function?.arguments) {
                  const ti = toolItems.get(idx);
                  ti.args += tc.function.arguments;
                  controller.enqueue(sse('response.function_call_arguments.delta', {
                    type: 'response.function_call_arguments.delta',
                    item_id: ti.itemId,
                    output_index: ti.outputIdx,
                    delta: tc.function.arguments
                  }));
                }
              }
            }
          }
        }
        emitCompleted();
      } catch (err) {
        if (!closed) {
          controller.enqueue(sse('error', { type: 'error', message: err?.message || 'Stream interrupted' }));
          emitCompleted();
        }
      }
    },
    cancel() {
      try { return reader?.cancel(); } catch {}
    }
  });
}
