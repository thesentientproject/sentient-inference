## Summary

<!-- Describe what changed and why. -->

## Affected package(s)

- [ ] `gateway/`
- [ ] `web/`
- [ ] `mobile/`
- [ ] `android/`
- [ ] docs / repository tooling

## Verification

- [ ] **Gateway** — `npm run bundle` succeeds and `npm run test:unit` passes
- [ ] **Gateway** — `node scripts/prepare-github.mjs` reports `secret scan: CLEAN`
- [ ] **Web** — `pnpm run typecheck` and `pnpm run build` pass
- [ ] **Mobile** — `expo prebuild` and release build succeed
- [ ] **Android** — `./gradlew assembleDebug` succeeds
- [ ] Preserves `FREE_ONLY_PRINCIPLE` (zero paid-only defaults)
