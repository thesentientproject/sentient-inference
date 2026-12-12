// Source request detection regex
export const SOURCE_REQUEST_RE = /with sources|show sources|sources please|references|citations|cite|source links|what are your sources/i;

// Extract text content from various input types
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

// Check if text requests source output
export function wantsSourceOutput(text) {
  return SOURCE_REQUEST_RE.test(String(text || '').toLowerCase());
}

// Check source output from messages
export function wantsSourceOutputFromMessages(messages = []) {
  const userTurns = (Array.isArray(messages) ? messages : [])
    .filter(message => message?.role === 'user')
    .map(message => contentText(message.content).trim())
    .filter(Boolean);
  return userTurns.length ? wantsSourceOutput(userTurns[userTurns.length - 1]) : false;
}

/**
 * Simple formatting - just normalize whitespace and remove excessive blank lines
 * Preserves the original model output format
 * @param {string} text - The text to format
 * @returns {string} Formatted text
 */
export function simpleFormat(text) {
  // Normalize line endings
  text = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  
  // Split into lines and trim each
  const lines = text.split('\n').map(line => line.trim());
  
  // Find first and last non-empty line indices
  let start = 0;
  while (start < lines.length && lines[start] === '') start++;
  let end = lines.length - 1;
  while (end >= start && lines[end] === '') end--;
  
  // If all lines are empty, return empty string
  if (start > end) return '';
  
  // Return the relevant lines joined with newlines
  return lines.slice(start, end + 1).join('\n');
}

/**
 * Main reply formatting function
 * Preserves original model output format by default
 * @param {string|null|undefined} rawReply - The raw reply from the model
 * @param {boolean} allowSources - Whether to preserve source sections (removed by default)
 * @returns {string} Formatted reply text
 */
export function conciseReply(rawReply, allowSources = false) {
  // Input validation - handle null/undefined gracefully
  if (rawReply === null || rawReply === undefined) return '';
  
  let text = String(rawReply).trim();
  if (!text) return '';
  
  if (!allowSources) {
    // Parse the text line by line
    // Stop processing further lines when we hit a source section request
    const outputLines = [];
    for (const line of text.replace(/\r/g, '').split('\n')) {
      const normalized = line
        .trim()
        .replace(/^[#>\\s]+/, '')  // Remove heading/blockquote prefixes
        .toLowerCase();
      
      // Check if this line is a source section request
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
      ) {
        // Stop processing further lines when we hit a source section
        break;
      }
      
      outputLines.push(line);
    }
    
    text = outputLines.join('\n').trim();
  } else {
    // When allowSources=true, just do basic formatting
    text = simpleFormat(text);
  }
  
  // Remove generated provider/model/tool-count trailers
  // These patterns match things like: [provider/model · N tool(s)] or [provider/model Nms]
  text = text.replace(/\n*\[[a-zA-Z0-9_.\/.-]+\/[a-zA-Z0-9_.\/.-]+(?:·\s*[0-9]+\s+tool\(s\))?\]\s*$/i, '');
  text = text.replace(/\n*\[[a-zA-Z0-9_.\/.-]+\s*·\s*[0-9]+\s+tool\(s\]\]\s*$/i, '');
  text = text.replace(/\n*\[[a-zA-Z0-9_.\/.-]+\/[a-zA-Z0-9_.\/.-]+\s+[0-9]+ms\]\s*$/i, '');
  
  // Remove kawaii decorations
  text = text.replace(/\s*✿\s*/g, ' ').replace(/\s*(?:ehehe~|ooh nice!)\s*/gi, ' ');
  
  // Ensure max 2 blank lines between sections
  text = text.replace(/\n{3,}/g, '\n\n');
  
  // Final trim
  text = text.trim();
  
  return text;
}

/**
 * Checks if a string contains source request magic phrases
 * @param {string} text - The text to check
 * @returns {boolean} True if source phrases are detected
 */
function detectSourcePhrase(text) {
  const lowerText = (text || '').toLowerCase();
  const sourcePhrases = [
    'with sources',
    'show sources',
    'sources please',
    'references',
    'citations',
    'cite',
    'source links',
    'what are your sources'
  ];
  
  return sourcePhrases.some(phrase => lowerText.includes(phrase.toLowerCase()));
}

/**
 * Gets the number of source-related content in a reply
 * @param {string} text - The text to analyze
 * @returns {number} Count of source-related elements
 */
function countSourceElements(text) {
  const lowerText = (text || '').toLowerCase();
  // Count bracketed numbers like [1], [2], etc.
  const bracketMatches = lowerText.match(/\[\d+\]/g);
  const numberMatches = lowerText.match(/[0-9]+/g) || [];
  let count = 0;
  if (bracketMatches) count += bracketMatches.length;
  if (numberMatches) count += numberMatches.length;
  return count;
}

// Export all functions for use across the application.
// NOTE: ESM only — this file is bundled into a Cloudflare Worker ESM module,
// so a CommonJS `module.exports` here would throw `module is not defined`
// at worker startup. Consumers use `import { ... } from './output.js'`.
