export const SOURCE_REQUEST_RE = /\b(?:with sources?|show sources?|sources? please|references?|citations?|cite|source links?|what are your sources)\b/i;

export function contentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(part => String(part?.text || part?.content || part?.value || ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

export function wantsSourceOutput(text) {
  return SOURCE_REQUEST_RE.test(contentText(text));
}

export function wantsSourceOutputFromMessages(messages = []) {
  const userTurns = (Array.isArray(messages) ? messages : [])
    .filter(message => message?.role === 'user')
    .map(message => contentText(message.content).trim())
    .filter(Boolean);
  return userTurns.length ? wantsSourceOutput(userTurns[userTurns.length - 1]) : false;
}

// Minimal formatting - just basic cleanup, preserve original format
function simpleFormat(text) {
  // Normalize whitespace
  text = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // Split into lines, trim each line, rejoin
  const lines = text.split('\n');
  const trimmedLines = lines.map(line => line.trim());
  // Remove empty lines at start/end, but preserve internal structure
  // Just rejoin with newlines
  return trimmedLines.join('\n');
}

export function conciseReply(rawReply, allowSources = false) {
  let text = String(rawReply || '').trim();
  if (!text) return '';

  if (!allowSources) {
    const outputLines = [];
    for (const line of text.replace(/\r/g, '').split('\n')) {
      const normalized = line
        .trim()
        .replace(/^[#>\s]+/, '')
        .replace(/[*_]/g, '')
        .trim()
        .toLowerCase();
      if (
        normalized === 'sources' || normalized === 'source' ||
        normalized === 'sources:' || normalized === 'source:' ||
        normalized === 'references' || normalized === 'reference' ||
        normalized === 'references:' || normalized === 'reference:' ||
        normalized === 'citations' || normalized === 'citation' ||
        normalized === 'citations:' || normalized === 'citation:' ||
        normalized.startsWith('sources:') || normalized.startsWith('source:') ||
        normalized.startsWith('references:') || normalized.startsWith('reference:') ||
        normalized.startsWith('citations:') || normalized.startsWith('citation:')
      ) break;
      outputLines.push(line);
    }
    text = outputLines.join('\n').trim();

    text = simpleFormat(text);
  } else {
    text = simpleFormat(text);
  }

  // Remove generated provider/model/tool-count trailer regardless of output style.
  text = text
    .replace(/\n*\[[a-zA-Z0-9_.\/-]+\/[a-zA-Z0-9_.\/-]+(?:\s*·\s*\d+\s+tool\(s\))?\]\s*$/i, '')
    .replace(/\n*\[[a-zA-Z0-9_.\/-]+\s*·\s*\d+\s+tool\(s\)\]\s*$/i, '')
    .replace(/\n*\[[a-zA-Z0-9_.\/-]+\/[a-zA-Z0-9_.\/-]+\s+\d+ms\]\s*$/i, '')
    .replace(/\s*✿\s*/g, ' ')
    .replace(/\s*(?:ehehe~|ooh nice!)\s*/gi, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}
