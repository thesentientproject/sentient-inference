/**
 * NoveLand AI Companion - Main Worker Script
 * Cloudflare Worker that integrates NVIDIA AI models with NoveLand workflow
 * 
 * Features:
 * - Chapter continuation via NVIDIA Nemotron
 * - Character consistency audit across chapters
 * - Worldbuilding expansion for your 6 realms
 * - Metadata generation for NoveLand episodes
 * - Style profile extraction
 * - Illustration prompt generation
 */

import { NOVE_CONFIG } from './nove-ai-config.js';

/**
 * Route chat completion through your Cloudflare Gateway with NVIDIA
 * @param {Object} ctx - Cloudflare Worker execution context
 * @param {Object} options - Request options
 * @param {string} options.model - NVIDIA model name (e.g., "nvidia/nemotron-3.5-super-vl-120b-a12b")
 * @param {Array} options.messages - Chat message history
 * @param {Object} [options.worldContext] - Your novel's worldbuilding for consistency
 * @returns {Promise<Object>} AI response
 */
async function routeNVIDIACompletion(ctx, { model = NOVE_CONFIG.models.continuation, messages, worldContext } = {}) {
  const url = `${NOVE_CONFIG.gatewayUrl}/v1/chat/completions`;
  
  const payload = {
    model,
    messages: [
      ...messages,
      ...(worldContext ? [{ role: "system", content: worldContext }] : [])
    ]
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${NOVE_CONFIG.gatewayToken}`
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`NVIDIA Gateway error: ${response.status} - ${error}`);
  }

  return response.json();
}

/**
 * Continue a chapter using NVIDIA Nemotron
 * Maintains your style, characters, and worldbuilding consistency
 * @param {string} lastChapterText - The last chapter's HTML/text content
 * @param {number} chapterNumber - The chapter number to continue
 * @param {Object} options - Continuation options
 * @param {string} options.conflictResolution - How to handle plot conflicts
 * @returns {Promise<string>} Generated chapter continuation
 */
async function continueChapter(lastChapterText, { chapterNumber, conflictResolution = 'maintainPlot' } = {}) {
  const systemPrompt = `You are continuing THE GAME OF DESTINY by Xyro Nyx. 
  
  NOVEL CONTEXT:
  - Realms: ${NOVE_CONFIG.world.realms.join(', ')}
  - Main Characters: ${NOVE_CONFIG.world.mainCharacters.join(', ')}
  - Themes: ${NOVE_CONFIG.world.themes.join(', ')}
  - Style: ${NOVE_CONFIG.world.style.tone}, ${NOVE_CONFIG.world.style.signature}
  
  CURRENT CHAPTER: ${chapterNumber}
  Target: 180 total chapters, daily publishing schedule (5:15 PM IST)
  
  WRITING STYLE GUIDE:
  - Tone: ${NOVE_CONFIG.world.style.tone}
  - Pace: ${NOVE_CONFIG.world.style.pace}
  - Perspective: ${NOVE_CONFIG.world.style.perspective}
  - Signature elements: ${NOVE_CONFIG.world.style.signature}
  
  INSTRUCTIONS:
  - Continue the story seamlessly after chapter ${chapterNumber}
  - Maintain character voices and consistency
  - Keep the industrial fantasy, cosmic scale, family bonds themes
  - Use railway metaphors where appropriate
  - Ensure smooth flow for daily serialization
  - End with a hook or cliffhanger appropriate for daily serialization
  - DO NOT introduce new major characters without reason
  - Keep power systems and magic consistent with established lore
  - Maintain the Astra Express train setting context
  - Word count: 2000-3000 words for daily chapter
  - Format: Return pure HTML paragraphs compatible with NoveLand [p] tags
  - Maintain continuity with previous plot threads`;
  
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Please continue chapter ${chapterNumber} of THE GAME OF DESTINY. Here's the last chapter text:\n\n${lastChapterText}` }
  ];

  try {
    const result = await routeNVIDIACompletion({ messages });
    return result.choices?.[0]?.message?.content || 'Error: No response from NVIDIA';
  } catch (error) {
    console.error('Chapter continuation error:', error);
    return `<!-- NVIDIA continuation error: ${error.message} -->`;
  }
}

/**
 * Audit character consistency across chapters
 * @param {Array} chapters - Array of {number, text} pairs
 * @returns {Promise<Object>} Consistency audit report
 */
async function auditCharacterConsistency(chapters) {
  const characterNames = NOVE_CONFIG.world.mainCharacters;
  
  // Build system prompt for consistency audit
  const systemPrompt = `You are auditing character consistency for THE GAME OF DESTINY by Xyro Nyx.
  
  CHARACTERS TO AUDIT:
  ${characterNames.map((c, i) => `${i + 1}. ${c}`).join('\n')}
  
  NOVEL CONTEXT:
  - Realms: ${NOVE_CONFIG.world.realms.join(', ')}
  - Themes: ${NOVE_CONFIG.world.themes.join(', ')}
  - Style: ${NOVE_CONFIG.world.style.tone}, ${NOVE_CONFIG.world.style.signature}
  
  AUDIT TASK:
  For each chapter provided, analyze:
  
  1. CHARACTER VOICES: Do each character's dialogues and actions match their established personality?
     - Raman Rao: veteran railway shunter, practical, dutiful
     - Ananya: wife, supportive, wise
     - Children: [note if names/ages established]
     - Deities (Brahma, Loki, Lucifer): how they interact with mortals
  
  2. OUT-OF-CHARACTER (OOC) MOMENTS: Flag any moments where a character acts inconsistently
     - Note the chapter number
     - Note which character
     - Describe the inconsistency
     - Suggest correction
  
  3. RELATIONSHIP CONSISTENCY: 
     - Raman & Ananya dynamic
     - Family bonds portrayal
     - Deity-mortal interactions
  
  4. POWER/MAGIC SYSTEM CONSISTENCY:
     - Are established rules being followed?
     - Any unexplained power increases?
  
  5. PLOT CONTINUITY:
     - References to previous chapters
     - Foreshadowing payoffs
     - Loose ends
  
  OUTPUT FORMAT:
  Return JSON with this structure:
  {
    "auditId": "unique-id",
    "totalChaptersAudited": N,
    "oocMoments": [
      {
        "chapter": N,
        "character": "Character Name",
        "issue": "Description of inconsistency",
        "severity": "MILD|MODERATE|SEVERE",
        "suggestion": "How to fix it"
      }
    ],
    "characterVoices": {
      "Character Name": " assessment of voice consistency (GOOD|NEEDS_WORK|POOR)"
    },
    "overallAssessment": "Overall character consistency score 0-100",
    "recommendations": ["list of actionable recommendations"]
  }
  `;
  
  // Build messages from all chapters
  const allChapterText = chapters.map((ch, i) => 
    `CHAPTER ${ch.number}:\n${ch.text.substring(0, 500)}...`  // limit for context
  ).join('\n\n');
  
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Please audit character consistency across these chapters from THE GAME OF DESTINY:\n\n${allChapterText}` }
  ];

  try {
    const result = await routeNVIDIACompletion({ messages });
    const content = result.choices?.[0]?.message?.content || '{}';
    
    try {
      return JSON.parse(content);
    } catch {
      // Try to extract JSON from the response
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) return JSON.parse(jsonMatch[0]);
      return { rawResponse: content, error: 'Could not parse JSON' };
    }
  } catch (error) {
    console.error('Character consistency audit error:', error);
    return { error: auditError.message, totalChaptersAudited: chapters.length };
  }
}

/**
 * Generate NoveLand episode metadata from chapter content
 * @param {Object} chapter - {number, title, text, scheduledUtc}
 * @returns {Promise<Object>} NoveLand metadata
 */
async function generateEpisodeMetadata(chapter) {
  const systemPrompt = `You are generating NoveLand episode metadata for THE GAME OF DESTINY by Xyro Nyx.
  
  NOVEL: THE GAME OF DESTINY
  Author: Xyro Nyx
  Platform: NoveLand (noveLand.com)
  Current Chapter: ${chapter.number}
  Total Chapters: 180
  
  CHAPTER DETAILS:
  - Title: ${chapter.title || 'Untitled'}
  - Scheduled: ${chapter.scheduledUtc || 'TBD'}
  
  TASK: Generate NoveLand-ready metadata including:
  
  1. EPISODE TITLE: Catchy, NoveLand-appropriate title
  2. CHAPTER SUMMARY: 2-3 sentence summary for reader preview
  3. KEYWORDS: 5-7 tags/tropes (industrial fantasy, railway, cosmic, family, etc.)
  4. WARNINGS: Any content warnings (violence, mature themes, etc.)
  5. ESTIMATED READ TIME: In minutes
  6. CHARACTERS FEATURING: List of characters appearing
  7. WORLD BUILDING ELEMENTS: Which realms/locations are featured
  8. FORESHADOWING: Any setup for future chapters (if chapter ${chapter.number} > 10)
  9. READER ENGAGEMENT POINTS: What will make readers want to come back tomorrow
  10. SERIES CONTEXT: How this chapter fits the overall narrative arc
  
  OUTPUT FORMAT: Return JSON only (no prose):
  {
    "title": "Episode title",
    "summary": "2-3 sentence summary",
    "keywords": ["tag1", "tag2", "tag3", "tag4", "tag5", "tag6", "tag7"],
    "warnings": ["warning1"] or [],
    "readTime": N,
    "characters": ["Character1", "Character2"],
    "worldElements": ["realm1", "realm2"],
    "foreshadowing": "Description or empty string",
    "engagementPoints": ["point1", "point2"],
    "seriesContext": "How this chapter fits the 180-chapter arc"
  }
  `;
  
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: JSON.stringify({
      chapterNumber: chapter.number,
      chapterTitle: chapter.title,
      chapterText: chapter.text.substring(0, 1000),
      scheduledUtc: chapter.scheduledUtc
    }, null, 2) }
  ];

  try {
    const result = await routeNVIDIACompletion({ messages });
    const content = result.choices?.[0]?.message?.content || '{}';
    
    try {
      return JSON.parse(content);
    } catch {
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) return JSON.parse(jsonMatch[0]);
      return { rawResponse: content, error: 'Could not parse JSON' };
    }
  } catch (error) {
    console.error('Episode metadata generation error:', error);
    return { error: error.message };
  }
}

/**
 * Extract your author style profile from your chapters
 * Creates a reusable style profile for future AI-assisted writing
 * @param {Array} sampleChapters - Chapters to analyze (default: use your last 5)
 * @returns {Promise<Object>} Style profile
 */
async function extractStyleProfile(sampleChapters = null) {
  const systemPrompt = `You are extracting the author style profile for Xyro Nyx, writer of THE GAME OF DESTINY.
  
  NOVEL: THE GAME OF DESTINY (180 chapters, 570,000+ words)
  GENRE: Industrial fantasy, cosmic supernatural, railway saga
  
  TASK: Analyze the writing style and extract a reusable profile.
  
  ASPECTS TO ANALYZE:
  
  1. SENTENCE STRUCTURE:
     - Average length
     - Variety (short vs long)
     - Rhythm and flow
  
  2. VOCABULARY:
     - Preferred words and phrases
     - Signature expressions
     - Avoidances
  
  3. IMAGERY:
     - Recurring motifs
     - Metaphor styles (railway, cosmic, industrial)
     - Sensory details
  
  4. DIALOGUE STYLE:
     - Character voice distinctions
     - Attribution style
     - Natural speech patterns
  
  5. NARRATIVE TECHNIQUES:
     - Point of view
     - Tense (past/present)
     - Flashback/foreshadowing use
     - Chapter ending patterns (cliffhangers, hooks, resolution)
  
  6. THEMATIC PATTERNS:
     - Recurring themes
     - Motif repetition
     - Message/subtext
  
  7. PLOT PATTERNS:
     - Chapter structure
     - Act breaks within chapters
     - Subplot weaving
  
  8. CONSISTENCY NOTES:
     - Worldbuilding rules
     - Character continuity requirements
     - Power/magic system constraints
  
  OUTPUT FORMAT: Return JSON only:
  {
    "author": "Xyro Nyx",
    "novel": "THE GAME OF DESTINY",
    "totalChapters": 180,
    "sentenceStructure": {
      "averageLength": N,
      "varietyRating": "HIGH|MEDIUM|LOW",
      "pattern": "description"
    },
    "vocabulary": {
      "signaturePhrases": ["phrase1", "phrase2", "phrase3"],
      "favoriteWords": ["word1", "word2"],
      "avoidedWords": ["wordA", "wordB"],
      "technicalTerms": ["term1", "term2"] // e.g., railway, cosmic, industrial
    },
    "imagery": {
      "recurringMotifs": ["motif1", "motif2", "motif3"],
      "metaphorStyle": "description",
      "sensoryFocus": ["visual", "auditory", "tactile"]
    },
    "dialogueStyle": {
      "characterVoiceDistinctions": true,
      "attributionPattern": "description",
      "naturalSpeech": true|false
    },
    "narrativeTechniques": {
      "pointOfView": "thirdPerson",
      "tense": "past|present",
      "flashbackUsage": "frequency description",
      "chapterEndingPattern": "cliffhanger|resolution|hook|description",
      "chapterLengthAverage": N
    },
    "thematicPatterns": {
      "recurringThemes": ["theme1", "theme2", "theme3"],
      "motifRepetition": "description",
      "coreMessages": ["message1", "message2"]
    },
    "plotPatterns": {
      "chapterStructure": "description",
      "actBreaks": "description",
      "subplotWeaving": "description",
      "averageChapterLength": N
    },
    "consistencyRequirements": {
      "worldbuildingRules": ["rule1", "rule2"],
      "characterContinuity": "description",
      "powerMagicConstraints": ["constraint1", "constraint2"]
    },
    "styleScore": N, // 0-100 how consistent the style is
    "generatedAt": "ISO timestamp",
    "chaptersAnalyzed": N
  }
  `;
  
  // Use last 5 chapters if not specified
  const chaptersToUse = sampleChapters || [
    { number: 1, text: '' },
    { number: 2, text: '' },
    { number: 3, text: '' },
    { number: 4, text: '' },
    { number: 5, text: '' }
  ];
  
  const chaptersText = chaptersToUse.map(ch => 
    `CHAPTER ${ch.number}:\n${ch.text.substring(0, 800)}`
  ).join('\n\n');
  
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Please extract the author style profile from these chapters of THE GAME OF DESTINY:\n\n${chaptersText}` }
  ];

  try {
    const result = await routeNVIDIACompletion({ messages });
    const content = result.choices?.[0]?.message?.content || '{}';
    
    try {
      return JSON.parse(content);
    } catch {
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) return JSON.parse(jsonMatch[0]);
      return { rawResponse: content, error: 'Could not parse JSON' };
    }
  } catch (error) {
    console.error('Style profile extraction error:', error);
    return { error: error.message };
  }
}

/**
 * Generate illustration prompts for NoveLand character consistency
 * @param {Object} character - Character details
 * @param {number} chapterNumber - Current chapter context
 * @returns {Promise<Object>} Illustration prompt data
 */
async function generateIllustrationPrompt(character, chapterNumber = null) {
  const charName = character.name || character;
  const charDescription = character.description || 'Your character description here';
  const charTraits = character.traits || ['your', 'character', 'traits'];
  
  const systemPrompt = `You are generating illustration prompts for NoveLand for THE GAME OF DESTINY character: ${charName}.
  
  NOVEL: THE GAME OF DESTINY by Xyro Nyx
  Character: ${charName}
  
  CHARACTER DETAILS:
  - Description: ${charDescription}
  - Traits: ${charTraits.join(', ')}
  
  NOVEL CONTEXT:
  - Realms: ${NOVE_CONFIG.world.realms.join(', ')}
  - Current Chapter Context: Chapter ${chapterNumber || 'ongoing'}
  - Themes: ${NOVE_CONFIG.world.themes.join(', ')}
  - Style: ${NOVE_CONFIG.world.style.tone}, ${NOVE_CONFIG.world.style.signature}
  
  ILLUSTRATION REQUIREMENTS for NoveLand:
  
  1. PROMPT: Optimized for consistent character across multiple images
  2. STYLE TAGS: NoveLand-compatible tags (art style, lighting, etc.)
  3. COSMETIC DETAILS: Clothing, accessories, features consistent with novel
  4. POSE: Dynamic but consistent with character personality
  5. LIGHTING: Matches novel's industrial fantasy aesthetic
  6. BACKGROUND: Suggested setting from your 6 realms
  7. ASPECT RATIO: Recommended for NoveLand display
  8. NEGATIVE PROMPT: What to avoid (inconsistent features, wrong style)
  
  OUTPUT FORMAT: Return JSON only:
  {
    "prompt": "Full optimized prompt for image generation model",
    "styleTags": ["tag1", "tag2", "tag3", "tag4", "tag5"],
    "cosmeticDetails": "Description of clothing, features, accessories",
    "pose": "Description of pose and body language",
    "lighting": "Lighting setup and mood",
    "background": "Suggested setting from your realms",
    "aspectRatio": " recommended aspect ratio",
    "negativePrompt": "What to avoid in the generation",
    "consistencyToken": "Token or description to maintain character consistency across images",
    "modelRecommendation": "nvidia/kimi-k3.1-pro or nvidia/nemotron-3.5-super-vl-120b-a12b"
  }
  `;
  
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: JSON.stringify({
      characterName: charName,
      characterDescription: charDescription,
      characterTraits: charTraits,
      chapterNumber: chapterNumber
    }, null, 2) }
  ];

  try {
    const result = await routeNVIDIACompletion({ messages });
    const content = result.choices?.[0]?.message?.content || '{}';
    
    try {
      return JSON.parse(content);
    } catch {
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) return JSON.parse(jsonMatch[0]);
      return { rawResponse: content, error: 'Could not parse JSON' };
    }
  } catch (error) {
    console.error('Illustration prompt generation error:', error);
    return { error: error.message };
  }
}

/**
 * Main export - all functions available to NoveLand MCP or external use
 */
export {
  continueChapter,
  auditCharacterConsistency,
  generateEpisodeMetadata,
  extractStyleProfile,
  generateIllustrationPrompt,
  NOVE_CONFIG
};
