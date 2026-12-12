/**
 * NoveLand AI Companion - Configuration
 * Integrates NVIDIA AI models with your NoveLand novel writing workflow
 */

export const NOVE_CONFIG = {
  // Your NoveLand novel ID
  novelId: 'fdbda7eb-336f-48ac-95dc-66c83bce8db0',
  novelTitle: 'THE GAME OF DESTINY',
  author: 'Xyro Nyx',

  // Your Cloudflare Gateway
  gatewayUrl: 'https://ai-gateway.shashikantkashyap900.workers.dev',
  gatewayToken: process.env.GATEWAY_TOKEN || process.env.NOVE_GATEWAY_TOKEN || '',

  // NVIDIA Models (free tier)
  models: {
    // Text generation - best for chapter continuation
    continuation: 'nvidia/nemotron-3.5-super-vl-120b-a12b',

    // Code/structured output
    code: 'nvidia/starcoder2-15b',

    // Multimodal (vision + text)
    vision: 'nvidia/kimi-k3.1-pro',

    // Long context (for style analysis across chapters)
    longContext: 'nvidia/nemotron-3-ultra-550b-a55b',

    // Fast/cheap for simple tasks
    fast: 'nvidia/nemotron-3.5-lightning-30b-a3b',
  },

  // Your novel's worldbuilding details (for consistency)
  world: {
    realms: [
      'Sunken Coral Viaducts',
      'Clockwork Silicon Reaches',
      'Nine Hells of Xuan',
      'Obsidian Warfronts',
      'Gilded Throne of Astraea',
      'Cosmic Game of Brahma, Loki, and Lucifer'
    ],
    mainCharacters: [
      'Raman Rao (veteran railway shunter)',
      'Ananya (wife)',
      'Children (need names)',
      'Brahma (cosmic deity)',
      'Loki (trickster deity)',
      'Lucifer (cosmic antagonist)'
    ],
    themes: [
      'Industrial fantasy',
      'Family solidarity',
      'Mythic wonder',
      'Cosmic destiny',
      'Broad Gauge railway',
      'Honest coal',
      'Cold-rolled steel'
    ],
    style: {
      tone: 'epic, mythic, industrial',
      pace: 'deliberate, building tension',
      perspective: 'third person',
      signature: 'railway metaphors, cosmic scale, family bonds'
    }
  },

  // Publishing schedule (from your queue.json)
  publishing: {
    platform: 'Royal Road, ScribbleHub, Inkstone',
    schedule: 'Daily at 5:15 PM IST (11:45 UTC)',
    currentChapter: 11,
    targetChapters: 180
  }
};
