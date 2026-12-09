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
  return markdownTablesToBullets(text)
    .replace(/```(?:[a-zA-Z0-9_-]+)?\n?[\s\S]*?```/g, '$1')
    .replace(/```[\s\S]*?```/g, '$1')
    .replace(/^\s*>?\s?/gm, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*\*\s+/gm, '• ')
    .replace(/^\s*[-+]\s+/gm, '• ')
    .replace(/^\s*\d+[.)]\s+/gm, '• ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/\*([^\n\*]+)\*(?!\*)/g, '$1')
    .replace(/_([^_\n]+)_(?!_)/g, '$1')
    .replace(/`([^\n`]+)`/g, '$1');
}

function formatBeautifulReply(text) {
  // Normalize line endings and collapse over-wide lines
  text = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  
  // Split into paragraphs (groups of non-empty lines separated by blank lines)
  const paragraphs = text.split(/\n\n+/);
  
  const out = [];
  for (const para of paragraphs) {
    const lines = para.split('\n');
    const processedLines = [];
    
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        // Add a single blank line paragraph separator
        if (processedLines.length > 0 && processedLines[processedLines.length - 1] !== '') {
          processedLines.push('');
        }
        continue;
      }
      
      // Handle bullet points - ensure they start with • and have consistent spacing
      let processed = trimmed;
      
      // Convert various list markers to • bullets
      processed = processed
        .replace(/^\s*\*\s+/gm, '• ')
        .replace(/^\s*[-+]\s+/gm, '• ')
        .replace(/^\s*\d+[.)]\s+/gm, '• ')
        .replace(/^•\s+/g, '• ');
      
      // Strip any remaining Markdown formatting for clean look
      processed = processed
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/__([^_\n]+)__/g, '$1')
        .replace(/~~([^~\n]+)~~/g, '$1')
        .replace(/^\s*\*([^\n\*]+)\*/g, '$1')
        .replace(/^\s*_([^_\n]+)_/g, '$1')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/^#+\s+/gm, '')
        .replace(/^>\s?/gm, '')
        .trim();
      
      // Capitalize first letter if lowercase
      if (processed && processed.length > 0) {
        processed = processed.charAt(0).toUpperCase() + processed.slice(1);
      }
      
      processedLines.push(processed);
    }
    
    // Join lines within paragraph
    const paragraphText = processedLines.join(' ');
    if (paragraphText.trim()) {
      out.push(paragraphText.trim());
    }
  }
  
  // Join paragraphs with double newlines, but ensure max 2 blank lines between sections
  let result = out.join('\n\n');
  
  // Ensure no more than 2 consecutive blank lines
  result = result.replace(/\n{3,}/g, '\n\n');
  
  return result.trim();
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

  // Format into beautiful reply
  text = formatBeautifulReply(text);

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
