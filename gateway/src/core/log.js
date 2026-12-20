/**
 * Structured JSON logger for Cloudflare Workers Logs & Traces.
 * Emits single-line JSON so `observability.logs` indexes event, level, and scope cleanly.
 */
function emit(level, scope, event, meta = {}) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    scope,
    event,
    ...meta
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
  return entry;
}

export const logInfo = (scope, event, meta) => emit('info', scope, event, meta);
export const logWarn = (scope, event, meta) => emit('warn', scope, event, meta);
export const logError = (scope, event, err, meta = {}) => emit('error', scope, event, {
  ...meta,
  error: err instanceof Error ? err.message : String(err ?? 'unknown')
});
