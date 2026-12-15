# Contributing

Contributions, bug reports, and schema fixes when Langdock updates its web app are welcome.

## Local Setup

Requirements: Node.js 20+ (verified on Node 22) and npm 10+.

```bash
npm ci
npm run typecheck
npm test
npm run build
```

## Loading Unpacked in Your Browser

- **Chrome / Brave / Edge:** Open `chrome://extensions` (`brave://extensions` or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and select `dist/chrome-edge`.
- **Firefox:** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select `dist/firefox/manifest.json`.

## Hard Invariants (PRs Must Preserve)

1. **Strictly read-only (`GET`-only):** All network requests must go through `src/core/safe-get.ts`. Never add `POST`, `PUT`, `PATCH`, `DELETE`, or DOM-clicking mutations.
2. **Single-origin host permission:** Keep `host_permissions` limited strictly to `https://app.langdock.com/*`.
3. **Zero external servers or telemetry:** No analytics, crash reporters, or remote CDN scripts.
4. **Sanitized fixtures only:** Never commit real chats, company names, workspace IDs, or private `.har` captures. Strip all identifying information before opening an issue or PR.
5. **Tests & build green:** `npm run typecheck`, `npm test`, and `npm run package` must pass cleanly.
