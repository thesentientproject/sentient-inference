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

function assertPhase2OpenApiLock(doc) {
  const paths = doc?.paths || {};
  const schemas = doc?.components?.schemas || {};
  const checks = [
    [Boolean(paths['/v1/agent']?.post?.responses?.['409']), 'Missing /v1/agent POST 409 response'],
    [Boolean(paths['/v1/agent']?.post?.responses?.['422']), 'Missing /v1/agent POST 422 response'],
    [Boolean(paths['/v1/agent/approve']?.post?.responses?.['409']), 'Missing /v1/agent/approve POST 409 response'],
    [Boolean(paths['/v1/agent/approve']?.post?.responses?.['410']), 'Missing /v1/agent/approve POST 410 response'],
    [Boolean(paths['/v1/agent/approve']?.post?.responses?.['422']), 'Missing /v1/agent/approve POST 422 response'],
    [Boolean(paths['/v1/agent/runs/{run_id}']?.get?.responses?.['200']), 'Missing /v1/agent/runs/{run_id} GET 200 response'],
    [Boolean(paths['/v1/agent/runs/{run_id}/events']?.get?.responses?.['200']), 'Missing /v1/agent/runs/{run_id}/events GET 200 response'],
    [Boolean(paths['/v1/agent/runs/{run_id}/cancel']?.post?.responses?.['200']), 'Missing /v1/agent/runs/{run_id}/cancel POST 200 response'],
    [Boolean(paths['/v1/devices/pair/init']?.post?.responses?.['201']), 'Missing /v1/devices/pair/init POST 201 response'],
    [Boolean(paths['/v1/devices/pair/claim']?.post?.responses?.['201']), 'Missing /v1/devices/pair/claim POST 201 response'],
    [Boolean(paths['/v1/devices/{id}/revoke']?.post?.responses?.['200']), 'Missing /v1/devices/{id}/revoke POST 200 response'],
    [Boolean(paths['/v1/admin/retention/sweep']?.post?.responses?.['200']), 'Missing /v1/admin/retention/sweep POST 200 response'],
    [Boolean(paths['/v1/admin/egress']?.get?.responses?.['200']), 'Missing /v1/admin/egress GET 200 response'],
    [Boolean(paths['/v1/admin/egress/test']?.post?.responses?.['200']), 'Missing /v1/admin/egress/test POST 200 response'],
    [Boolean(schemas.ApprovalRequiredResponse), 'Missing ApprovalRequiredResponse schema'],
    [Boolean(schemas.ApprovalExpiredResponse), 'Missing ApprovalExpiredResponse schema'],
    [Boolean(schemas.CircuitBreakerResponse), 'Missing CircuitBreakerResponse schema']
  ];
  for (const [ok, msg] of checks) {
    if (!ok) {
      console.error(`OpenAPI Phase 2 lock check failed: ${msg}`);
      process.exit(1);
    }
  }
}

assertPhase2OpenApiLock(spec);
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
