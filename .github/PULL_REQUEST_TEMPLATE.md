## Summary

<!-- Describe what changed and why. -->

## Verification

- [ ] `npm run bundle` succeeds with 0 duplicate identifiers
- [ ] `npm run test:unit` passes with 0 failures
- [ ] `node scripts/prepare-github.mjs` reports `secret scan: CLEAN`
- [ ] Preserves `FREE_ONLY_PRINCIPLE` (zero paid-only defaults)
