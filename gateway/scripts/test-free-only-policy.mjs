/**
 * Offline unit tests for free-only policy enforcement:
 *  - known paid providers are blocked outright (config.js blocklist)
 *  - custom providers are not auto-trusted (explicit freeTier opt-in only)
 *  - candidate pools never smuggle a blocked candidate back in (router.js)
 *
 * No network, no secrets: `node scripts/test-free-only-policy.mjs`
 */
import assert from 'node:assert/strict';

let pass = 0;
let fail = 0;
const t = (name, fn) => {
  try {
    fn();
    pass++;
    console.log('  ok  ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL  ' + name + ' :: ' + e.message);
  }
};
const at = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log('  ok  ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL  ' + name + ' :: ' + e.message);
  }
};

const {
  FREE_ONLY_PRINCIPLE,
  isFreeOnlyBlockedCandidate,
  registerCustomProviders,
  getProviderMeta
} = await import('../src/config.js');
const { upsertCustomProvider } = await import('../src/state.js');

console.log('--- known paid providers blocked regardless of keys ---');
t('paid providers named in the audit are on the blocklist', () => {
  for (const p of ['together', 'hyperbolic', 'mistral', 'huggingface']) {
    assert.ok(FREE_ONLY_PRINCIPLE.blockedPaidProviders.includes(p), `${p} must be in blockedPaidProviders`);
  }
});
t('paid providers are blocked for any model id', () => {
  for (const p of FREE_ONLY_PRINCIPLE.blockedPaidProviders) {
    assert.equal(isFreeOnlyBlockedCandidate(p, 'some-model'), true, `${p} must be blocked`);
    assert.equal(isFreeOnlyBlockedCandidate(p, ''), true, `${p} must be blocked without a model`);
  }
});
t('free providers still route', () => {
  assert.equal(isFreeOnlyBlockedCandidate('groq', 'openai/gpt-oss-120b'), false);
  assert.equal(isFreeOnlyBlockedCandidate('gemini', 'gemini-3.6-flash'), false);
  assert.equal(isFreeOnlyBlockedCandidate('pollinations_text', 'openai-fast'), false);
});

console.log('--- custom providers are not auto-trusted ---');
t('custom provider without freeTier opt-in is blocked', () => {
  registerCustomProviders({ myproxy: { id: 'myproxy', baseUrl: 'https://myproxy.example/v1', protocol: 'openai' } });
  assert.ok(getProviderMeta('myproxy'), 'custom provider must still be registered');
  assert.equal(isFreeOnlyBlockedCandidate('myproxy', 'some-model'), true);
});
t('custom provider with explicit freeTier opt-in is trusted', () => {
  registerCustomProviders({ freebie: { id: 'freebie', baseUrl: 'https://freebie.example/v1', protocol: 'openai', freeTier: true } });
  assert.equal(isFreeOnlyBlockedCandidate('freebie', 'some-model'), false);
});
await at('upsertCustomProvider: freeTier only via explicit admin opt-in', async () => {
  const created = await upsertCustomProvider({}, { id: 'acme', baseUrl: 'https://acme.example/v1' });
  assert.equal(created.freeTier, false, 'creation must not auto-mark freeTier:true');
  assert.equal(isFreeOnlyBlockedCandidate('acme', 'm1'), true, 'untrusted custom must not route');
  const optedIn = await upsertCustomProvider({}, { id: 'acme2', baseUrl: 'https://acme2.example/v1', freeTier: true });
  assert.equal(optedIn.freeTier, true, 'explicit admin opt-in must stick');
  assert.equal(isFreeOnlyBlockedCandidate('acme2', 'm1'), false);
});
await at('upsertCustomProvider rejects paid blocklist ids', async () => {
  await assert.rejects(
    () => upsertCustomProvider({}, { id: 'together', baseUrl: 'https://x.example/v1' }),
    /Blocked by/
  );
});

console.log('--- candidate pools drop free-only blocked candidates ---');
const { resolveCandidates } = await import('../src/router.js');
t('group pool (no intent) contains no blocked candidate', () => {
  const { candidates } = resolveCandidates('agent', 'agent');
  assert.ok(candidates.length > 0, 'group pool must not go empty');
  for (const c of candidates) {
    assert.equal(isFreeOnlyBlockedCandidate(c.provider, c.model), false, `${c.provider}:${c.model} leaked into pool`);
  }
});
t('paid providers are absent from the coding pool (no intent)', () => {
  const { candidates } = resolveCandidates('coding', 'coding');
  for (const c of candidates) {
    assert.ok(!FREE_ONLY_PRINCIPLE.blockedPaidProviders.includes(c.provider), `${c.provider} leaked into pool`);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
