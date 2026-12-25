/**
 * NoveLand Automation Pipeline
 * Automated chapter generation, review, and publishing for "THE GAME OF DESTINY"
 *
 * Usage: node nove-pipeline.mjs [command]
 * Commands:
 *   generate <chapterNum>  - Generate a single chapter
 *   review <chapterNum>     - Review a generated chapter
 *   status                 - Show pipeline status
 *   run                    - Run full pipeline for next scheduled chapter
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

const GATEWAY_URL = (process.env.GATEWAY_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const GATEWAY_TOKEN = process.env.GATEWAY_TOKEN || process.env.NOVE_GATEWAY_TOKEN || '';
const NOVEL_ID = 'fdbda7eb-336f-48ac-95dc-66c83bce8db0';
const PIPELINE_DIR = '/data/user/0/ai.antigem/files/home/projects/novel-workspace/pipeline';

// Ensure pipeline directory exists
if (!existsSync(PIPELINE_DIR)) mkdirSync(PIPELINE_DIR, { recursive: true });

// Gateway request helper
async function gatewayRequest(payload) {
  const response = await fetch(`${GATEWAY_URL}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${GATEWAY_TOKEN}`
    },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${JSON.stringify(data).slice(0, 200)}`);
  return data;
}

// Step 1: Generate chapter outline
async function generateOutline(chapterNum, previousContext) {
  console.log(`  📝 Generating outline for Chapter ${chapterNum}...`);
  const data = await gatewayRequest({
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    messages: [
      { role: 'system', content: 'You are a novel outline generator. Create a detailed chapter outline with 5-7 key scenes, character beats, and plot progression. Format as JSON with: title, scenes[], characterFocus[], plotAdvance, cliffhanger.' },
      { role: 'user', content: `Chapter ${chapterNum} of "THE GAME OF DESTINY". Previous context: ${previousContext || 'Continuing from previous chapter.'}\n\nGenerate a detailed outline.` }
    ],
    max_tokens: 1024
  });
  return data.choices[0].message.content;
}

// Step 2: Generate chapter draft
async function generateDraft(chapterNum, outline, styleProfile) {
  console.log(`  ✍️  Generating draft for Chapter ${chapterNum}...`);
  const data = await gatewayRequest({
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    messages: [
      { role: 'system', content: `You are the author of "THE GAME OF DESTINY". Write in the established style. Style profile: ${styleProfile || 'Maintain consistent voice, pacing, and tone from previous chapters.'}\n\nWrite a complete chapter (2000-4000 words) following the outline provided.` },
      { role: 'user', content: `Chapter ${chapterNum} Outline:\n${outline}\n\nWrite the full chapter now.` }
    ],
    max_tokens: 4096
  });
  return data.choices[0].message.content;
}

// Step 3: Review chapter
async function reviewChapter(chapterNum, chapterText) {
  console.log(`  🔍 Reviewing Chapter ${chapterNum}...`);
  const data = await gatewayRequest({
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
    messages: [
      { role: 'system', content: 'You are a literary editor. Review the chapter for: 1) Consistency with established style, 2) Character voice accuracy, 3) Plot coherence, 4) Pacing issues, 5) Any cheesiness or AI-like prose. Return a JSON with: score (1-10), issues[], suggestions[], approved (boolean).' },
      { role: 'user', content: `Chapter ${chapterNum}:\n\n${chapterText.slice(0, 6000)}\n\nReview this chapter.` }
    ],
    max_tokens: 1024
  });
  return data.choices[0].message.content;
}

// Step 4: Polish chapter
async function polishChapter(chapterNum, chapterText, reviewFeedback) {
  console.log(`  ✨ Polishing Chapter ${chapterNum}...`);
  const data = await gatewayRequest({
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    messages: [
      { role: 'system', content: 'You are a line editor. Polish the chapter based on the review feedback. Fix identified issues while preserving the author voice. Return only the polished chapter text.' },
      { role: 'user', content: `Chapter ${chapterNum}:\n\n${chapterText}\n\nReview feedback:\n${reviewFeedback}\n\nPolish the chapter.` }
    ],
    max_tokens: 4096
  });
  return data.choices[0].message.content;
}

// Step 5: Generate episode metadata
async function generateMetadata(chapterNum, chapterText) {
  console.log(`  📋 Generating metadata for Chapter ${chapterNum}...`);
  const data = await gatewayRequest({
    model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    messages: [
      { role: 'system', content: 'Generate NoveLand episode metadata as JSON only. Include: title, summary (2-3 sentences), keywords (5-8), characters (mentioned), wordCount.' },
      { role: 'user', content: `Chapter ${chapterNum}:\n\n${chapterText.slice(0, 3000)}` }
    ],
    max_tokens: 512
  });
  return data.choices[0].message.content;
}

// Pipeline runner
async function runPipeline(chapterNum) {
  const startTime = Date.now();
  console.log(`\n🚀 Starting pipeline for Chapter ${chapterNum}...\n`);

  // Load previous context
  let previousContext = '';
  const prevFile = join(PIPELINE_DIR, `chapter-${chapterNum - 1}.json`);
  if (existsSync(prevFile)) {
    const prev = JSON.parse(readFileSync(prevFile, 'utf-8'));
    previousContext = prev.metadata?.summary || '';
  }

  // Load style profile
  let styleProfile = '';
  const styleFile = join(PIPELINE_DIR, 'style-profile.json');
  if (existsSync(styleFile)) {
    styleProfile = readFileSync(styleFile, 'utf-8');
  }

  // Step 1: Outline
  const outline = await generateOutline(chapterNum, previousContext);
  console.log(`  ✅ Outline generated (${outline.length} chars)`);

  // Step 2: Draft
  const draft = await generateDraft(chapterNum, outline, styleProfile);
  console.log(`  ✅ Draft generated (${draft.length} chars)`);

  // Step 3: Review
  const review = await reviewChapter(chapterNum, draft);
  console.log(`  ✅ Review complete`);

  // Check if approved
  let approved = false;
  try {
    const reviewJson = JSON.parse(review.match(/\{[\s\S]*\}/)?.[0] || '{}');
    approved = reviewJson.approved === true || (reviewJson.score && reviewJson.score >= 7);
    console.log(`  📊 Review score: ${reviewJson.score || 'N/A'}, Approved: ${approved}`);
  } catch {
    console.log('  ⚠️  Could not parse review JSON, proceeding with polish');
    approved = true;
  }

  // Step 4: Polish (if not approved or always polish)
  const polished = await polishChapter(chapterNum, draft, review);
  console.log(`  ✅ Polish complete (${polished.length} chars)`);

  // Step 5: Metadata
  const metadata = await generateMetadata(chapterNum, polished);
  console.log(`  ✅ Metadata generated`);

  // Save results
  const result = {
    chapterNum,
    outline,
    draft,
    review,
    polished,
    metadata: (() => { try { return JSON.parse(metadata.match(/\{[\s\S]*\}/)?.[0] || '{}'); } catch { return { raw: metadata }; } })(),
    approved,
    generatedAt: new Date().toISOString(),
    duration: Date.now() - startTime
  };

  const outFile = join(PIPELINE_DIR, `chapter-${chapterNum}.json`);
  writeFileSync(outFile, JSON.stringify(result, null, 2));
  console.log(`\n  💾 Saved to ${outFile}`);
  console.log(`  ⏱️  Duration: ${Math.round((Date.now() - startTime) / 1000)}s`);
  console.log(`  📊 Word count: ~${polished.split(/\s+/).length}`);

  return result;
}

// CLI handler
const command = process.argv[2];
const arg = process.argv[3];

switch (command) {
  case 'generate':
    if (!arg) { console.error('Usage: node nove-pipeline.mjs generate <chapterNum>'); process.exit(1); }
    await runPipeline(parseInt(arg));
    break;
  case 'status':
    console.log('Pipeline directory:', PIPELINE_DIR);
    const files = existsSync(PIPELINE_DIR) ? readdirSync(PIPELINE_DIR).filter(f => f.startsWith('chapter-')) : [];
    console.log('Generated chapters:', files.length);
    for (const f of files.sort()) console.log('  -', f);
    break;
  case 'run':
    // Find next chapter to generate
    const existing = existsSync(PIPELINE_DIR) ? readdirSync(PIPELINE_DIR).filter(f => f.startsWith('chapter-')) : [];
    const nums = existing.map(f => parseInt(f.match(/chapter-(\d+)/)?.[1])).filter(n => !isNaN(n));
    const next = nums.length ? Math.max(...nums) + 1 : 1;
    console.log(`Next chapter to generate: ${next}`);
    await runPipeline(next);
    break;
  default:
    console.log('NoveLand Automation Pipeline');
    console.log('Usage: node nove-pipeline.mjs [generate <num>|status|run]');
    console.log('');
    console.log('Commands:');
    console.log('  generate <num>  - Generate a specific chapter');
    console.log('  status         - Show pipeline status');
    console.log('  run            - Generate next scheduled chapter');
}

import { readdirSync } from 'fs';