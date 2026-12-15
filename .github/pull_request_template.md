## Summary

<!-- What does this PR change and why? Link any issue with Closes #... -->

## Verification

- [ ] `npm run typecheck` passes
- [ ] `npm test` passes
- [ ] `npm run package` succeeds
- [ ] Read-only invariant preserved (all requests go through `src/core/safe-get.ts`, single origin `https://app.langdock.com/*`)
- [ ] Zero private or company-specific data in code, fixtures, or screenshots
