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

function splitTableRow(line) {
  return String(line || '')
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim());
}

function isTableSeparator(line) {
  if (!String(line || '').includes('|')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

function markdownTablesToBullets(text) {
  const lines = String(text || '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(line);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        const cells = splitTableRow(lines[j]);
        if (cells.some(Boolean)) rows.push(cells);
        j++;
      }
      if (rows.length) {
        for (const cells of rows) {
          const parts = cells
            .map((cell, index) => cell ? `${header[index] || `Column ${index + 1}`}: ${cell}` : '')
            .filter(Boolean);
          if (parts.length) out.push(`• ${parts.join('; ')}`);
        }
        i = j - 1;
        continue;
      }
    }
    out.push(line);
  }
  return out.join('\n');
}

function markdownToPlainBullets(text, allowSources = false) {
  let result = markdownTablesToBullets(text)
    .replace(/```(?:[a-zA-Z0-9_-]+)?\n?[\s\S]*?```/g, '$1')
    .replace(/```[\s\S]*?```/g, '$1')
    .replace(/^\s*>?\s?/gm, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*\*\s+/gm, '• ')
    .replace(/^\s*[-+]\s+/gm, '• ')
    // Keep numbered list items with their numbers (change from • to preserve number)
    .replace(/^\s*\d+[.)]\s+/gm, '• $&')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, label, url) => allowSources ? `${label} - ${url}` : label)
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '$1')
    .replace(/(?<!_)_([^_\n]+)_(?!_)/g, '$1')
    .replace(/`([^\n`]+)`/g, '$1');
  
  // Step 1: Remove duplicate "• " at start of lines
  result = result.replace(/^• \s*• /gm, '• ');
  
  // Step 2: Remove orphan "• " on lines by themselves
  result = result.replace(/^• \n/gm, '');
  
  // Step 3: Split into individual bullet/numbered lines
  const lines = result.split('\n');
  const bulletLines = [];
  let currentBullet = '';
  
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('•') || trimmed.match(/^\d+\./)) {
      // This is a bullet or numbered item
      if (currentBullet) {
        bulletLines.push(currentBullet);
        currentBullet = trimmed;
      } else {
        currentBullet = trimmed;
      }
    } else if (trimmed && currentBullet) {
      // Non-bullet text after a bullet/numbered item - add to current
      currentBullet += ' ' + trimmed;
    } else if (trimmed) {
      // Non-bullet text without a current bullet
      bulletLines.push(trimmed);
    }
    if (!trimmed && currentBullet) {
      bulletLines.push(currentBullet);
      currentBullet = '';
    }
  }
  if (currentBullet) bulletLines.push(currentBullet);
  
  // Join ensuring each line starts with • or number
  result = bulletLines.map(l => {
    if (l.startsWith('•') || l.match(/^\d+\./)) return l;
    return '• ' + l;
  }).join('\n');
  
  // Ensure no blank lines between bullets/numbered items, but allow between sections
  result = result.replace(/\n{3,}/g, '\n\n');
  
  result = result.replace(/\n+$/, '');
  
  return result;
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

    text = markdownToPlainBullets(text)
      .replace(/【[^】]+】/g, '')
      .replace(/\s*\[\^[^\]]+\]/g, '')
      .replace(/\s*\[\d+(?:†[^\]]+)?\]/g, '')
      .replace(/\s*\[[a-zA-Z0-9_-]+†[^\]]+\]/g, '')
      .replace(/\s*\[[a-zA-Z0-9_-]+\s*†[^\]]+\]/g, '')
      .trim();
  } else {
    text = markdownToPlainBullets(text);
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
