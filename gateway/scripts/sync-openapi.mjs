/**
 * Embed openapi.json into src/openapi-json.js so the Cloudflare Worker can serve /openapi.json.
 * Run with --check to verify sync without writing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const specPath = path.join(ROOT, 'openapi.json');
const outPath = path.join(ROOT, 'src', 'openapi-json.js');
const checkOnly = process.argv.includes('--check');

const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const content = `// Generated from openapi.json by scripts/sync-openapi.mjs — do not edit by hand.\nexport const OPENAPI_SPEC = ${JSON.stringify(spec)};\n`;

if (checkOnly) {
  if (!fs.existsSync(outPath) || fs.readFileSync(outPath, 'utf8') !== content) {
    console.error('src/openapi-json.js is out of sync with openapi.json. Run: npm run sync-openapi');
    process.exit(1);
  }
  console.log('OpenAPI JSON module is in sync.');
} else {
  fs.writeFileSync(outPath, content, 'utf8');
  console.log(`Generated src/openapi-json.js (${Buffer.byteLength(content)} bytes)`);
}
