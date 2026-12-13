/**
 * Outbound safety guardrails for coding agents:
 * 1. Masks accidental leaked credentials before forwarding to external free-tier providers.
 * 2. Detects repetitive identical tool-call loops in conversation history and nudges recovery.
 */

const SECRET_PATTERNS = [
  { name: 'GITHUB_TOKEN', re: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g },
  { name: 'AWS_ACCESS_KEY', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'GOOGLE_API_KEY', re: /\bAIza[0-9A-Za-z\-_]{30,}\b/g },
  { name: 'GROQ_KEY', re: /\bgsk_[A-Za-z0-9]{20,}\b/g },
  { name: 'OPENROUTER_KEY', re: /\bsk-or-v1-[0-9a-f]{32,}\b/gi },
  { name: 'ANTHROPIC_OR_OPENAI_KEY', re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9\-_]{24,}\b/g },
  { name: 'PRIVATE_KEY_BLOCK', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g }
];

const SECRET_FAST_HINT_RE = /(?:gh[pousr]_|AKIA|AIza|gsk_|sk-|-----BEGIN)/;

export function scrubText(text) {
  if (typeof text !== 'string' || text.length < 16) return { text, redacted: 0 };
  if (!SECRET_FAST_HINT_RE.test(text)) return { text, redacted: 0 };
  let out = text;
  let count = 0;
  for (const { name, re } of SECRET_PATTERNS) {
    out = out.replace(re, () => {
      count += 1;
      return `[REDACTED_${name}]`;
    });
  }
  return { text: out, redacted: count };
}

export function scrubPayloadSecrets(payload) {
  if (!Array.isArray(payload?.messages)) return { payload, redactedCount: 0 };
  let redactedCount = 0;
  const messages = payload.messages.map(m => {
    if (typeof m.content === 'string') {
      const r = scrubText(m.content);
      redactedCount += r.redacted;
      return r.redacted ? { ...m, content: r.text } : m;
    }
    if (Array.isArray(m.content)) {
      let changed = false;
      const parts = m.content.map(p => {
        if (p?.type === 'text' && typeof p.text === 'string') {
          const r = scrubText(p.text);
          if (r.redacted) {
            redactedCount += r.redacted;
            changed = true;
            return { ...p, text: r.text };
          }
        }
        return p;
      });
      return changed ? { ...m, content: parts } : m;
    }
    return m;
  });

  return redactedCount > 0
    ? { payload: { ...payload, messages }, redactedCount }
    : { payload, redactedCount: 0 };
}

export function applyLoopGuard(payload) {
  const msgs = Array.isArray(payload?.messages) ? payload.messages : [];
  const assistantToolSigs = [];

  for (let i = msgs.length - 1; i >= 0 && assistantToolSigs.length < 3; i--) {
    const m = msgs[i];
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const sig = m.tool_calls
        .map(tc => `${tc.function?.name || ''}:${tc.function?.arguments || ''}`)
        .join('|');
      assistantToolSigs.push(sig);
    }
  }

  if (
    assistantToolSigs.length === 3 &&
    assistantToolSigs[0] === assistantToolSigs[1] &&
    assistantToolSigs[1] === assistantToolSigs[2]
  ) {
    return {
      loopDetected: true,
      payload: {
        ...payload,
        messages: [
          ...msgs,
          {
            role: 'system',
            content: '[Gateway Loop Guard] Notice: the last 3 assistant turns invoked the exact same tool call with identical arguments. Do not repeat the same call again; inspect what changed or try a different approach/tool.'
          }
        ]
      }
    };
  }

  return { loopDetected: false, payload };
}
