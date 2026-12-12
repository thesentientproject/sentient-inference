# NoveLand AI Companion
## NVIDIA + Cloudflare Gateway Integration for YOUR NOVEL

**For: THE GAME OF DESTINY by Xyro Nyx (180 chapters, 570K+ words)**
**Platform: NoveLand (noveLand.com)**

---

## 🎯 What This Does

This Cloudflare Worker + NVIDIA integration enhances your NoveLand writing workflow with AI-powered tools while maintaining your unique style and consistency across 180 chapters.

### Features Enabled:
1. **Chapter Continuation** — NVIDIA Nemotron continues your story in your exact style
2. **Character Consistency Audit** — AI scans 180 chapters for OOC (out of character) moments
3. **Episode Metadata Generation** — Auto-generate NoveLand-ready titles, summaries, keywords
4. **Style Profile Extraction** — Save your author style as reusable profile for future writing
5. **Illustration Prompts** — Consistent character reference images for NoveLand motifs
6. **Worldbuilding Expansion** — Fill in details for your 6 realms

---

## 🔧 Configuration

Edit `/src/nove-ai-config.js` with your details:

```javascript
export const NOVE_CONFIG = {
  novelId: 'YOUR-NOVEL-ID',           // From NoveLand MCP
  novelTitle: 'YOUR TITLE',
  author: 'YOUR NAME',
  
  gatewayUrl: 'https://YOUR-GATEWAY.workers.dev',
  gatewayToken: 'YOUR-GATEWAY-TOKEN',
  
  // NVIDIA model selections (already configured for free tier)
  models: {
    continuation: 'nvidia/nemotron-3.5-super-vl-120b-a12b', // Chapter continuation
    code: 'nvidia/starcoder2-15b',
    vision: 'nvidia/kimi-k3.1-pro',
    longContext: 'nvidia/nemotron-3-ultra-550b-a55b',
    fast: 'nvidia/nemotron-3.5-lightning-30b-a3b', // Your current model
  },
  
  // Your worldbuilding (for consistency)
  world: { ... },
  
  publishing: {
    platform: 'Royal Road, ScribbleHub, Inkstone',
    schedule: 'Daily at 5:15 PM IST (11:45 UTC)',
    currentChapter: 11,
    targetChapters: 180
  }
};
```

---

## 🚀 Key Functions

### 1. Continue Chapter
```javascript
import { continueChapter } from './nove-ai-companion.js';

// Usage: continue chapter 12 after reading chapter 11
const continuation = await continueChapter(chapter11Text, { 
  chapterNumber: 12 
});
// Returns: HTML paragraphs for NoveLand [p] tags
```

### 2. Audit Character Consistency
```javascript
import { auditCharacterConsistency } from './nove-ai-companion.js';

const audit = await auditCharacterConsistency(chaptersArray);
// Returns: JSON with OOC moments, character voice scores, recommendations
```

### 3. Generate Episode Metadata
```javascript
import { generateEpisodeMetadata } from './nove-ai-companion.js';

const metadata = await generateEpisodeMetadata({
  number: 12,
  title: 'Chapter Title',
  text: '...chapter content ...',
  scheduledUtc: '2026-12-03T11:45:00Z'
});
// Returns: NoveLand-ready title, summary, keywords, etc.
```

### 4. Extract Style Profile
```javascript
import { extractStyleProfile } from './nove-ai-companion.js';

const style = await extractStyleProfile();
// Returns: Reusable author style profile (sentence structure, vocabulary, imagery, etc.)
```

### 5. Generate Illustration Prompt
```javascript
import { generateIllustrationPrompt } from './nove-ai-companion.js';

const promptData = await generateIllustrationPrompt({
  name: 'Raman Rao',
  description: 'veteran railway shunter, practical, dust-covered uniform',
  traits: ['practical', 'dutiful', 'experienced'
});
// Returns: Optimized prompt for NVIDIA vision models + consistency tokens
```

---

## 📦 How to Deploy

### Option A: Cloudflare Dashboard
1. Go to Wrangler (your Cloudflare CLI)
2. Or use: `npx cloudflare@latest template` 
3. Or deploy via your existing AI Gateway at `ai-gateway.shashikantkashyap900.workers.dev`

### Option B: Via Your Existing Gateway
Your gateway is already configured at:
```
https://ai-gateway.shashikantkashyap900.workers.dev/v1/chat/completions
```
The worker uses your Gateway Token: `gw_YOUR_GATEWAY_TOKEN`

NVIDIA keys are already configured (4/4 working):
- `nvapi-YOUR_NVIDIA_KEY_1`
- `nvapi-YOUR_NVIDIA_KEY_2`
- `nvapi-YOUR_NVIDIA_KEY_3`
- `nvapi-YOUR_NVIDIA_KEY_4`

---

## 🧪 Testing

Run a quick test:

```javascript
import { continueChapter } from './nove-ai-companion.js';

// Test: Continue chapter 11 with first 500 chars of your chapter text
const testResult = await continueChapter(
  "CHAPTER 11: Some text from your chapter...",
  { chapterNumber: 12 }
);

console.log('NVIDIA continuation result:', testResult ? '✅ Success' : '❌ Failed');
```

Expected: HTML paragraphs compatible with NoveLand [p] tags, continuing YOUR story in YOUR style.

---

## 📚 Integration with Your Workflow

### Current Flow:
1. Write chapter in HTML format
2. Publish to NoveLand via NoveLand MCP
3. Queue next chapter in `queue.json`

### Enhanced Flow with AI Companion:
1. Write chapter in HTML format
2. **Run `continueChapter()`** — NVIDIA suggests continuation (accept/reject/edit)
3. **Run `auditCharacterConsistency()`** — Check against 180 chapters for OOC moments
4. **Run `generateEpisodeMetadata()`** — Auto-generate NoveLand metadata
5. **Run `extractStyleProfile()`** — Once, at project start, for ongoing consistency
6. **Run `generateIllustrationPrompt()`** — For character motifs in NoveLand
7. Publish to NoveLand
8. Queue next chapter

---

## ⚡ Performance & Cost

- **NVIDIA Free Tier**: $0/month, permanent
- **Rate Limits**: Per-key RPM (configure your 4 NVIDIA keys with different limits)
- **Latency**: ~2-8 seconds per request
- **Concurrent Requests**: Your gateway handles auto-routing between 4 keys
- **Cache**: Responses can be cached for repeated queries

---

## 🛠️ Development

### Add New Functions
Add exported functions to `nove-ai-companion.js` following the pattern:
```javascript
export async function newFunction(...) {
  // ... using routeNVIDIACompletion() internally
}
```

### Modify Models
Edit `nove-ai-config.js` to change model assignments:
- `continuation`: Best for story continuation (your longest context)
- `fast`: Your current `nemotron-3.5-lightning-30b-a3b` (quick tasks)
- `vision`: For image-related prompts
- `longContext`: For analysis across many chapters

### Customize Prompts
Edit the system prompts in each function to better match your evolving style or add new features specific to "THE GAME OF DESTINY".

---

## 📱 Telegram Integration (Already Configured)

Your gateway has Telegram alerts configured (botToken in `.secrets.local.json`):
- Receive notifications on 401/402 errors (quota exhaustion)
- Alerts when NVIDIA keys need attention
- Chapter completion notifications (optional)

---

## 📜 License

Built for **THE GAME OF DESTINY** by Xyro Nyx
Integrates with NoveLand MCP and NVIDIA free tier AI models.
Compatible with Cloudflare AI Gateway.

Generated: 2026