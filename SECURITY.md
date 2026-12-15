# Security Policy

## Supported Versions

Only the latest release on `main` receives security fixes. Store listings (Chrome Web Store, Microsoft Edge Add-ons, Firefox Add-ons) may lag behind GitHub releases briefly during store review.

## Security Model

- **100% local processing:** No external servers, no telemetry, no analytics.
- **Single host permission:** Strictly `https://app.langdock.com/*` (`connect-src 'self' https://app.langdock.com;`).
- **Hard read-only guard:** Every network call routes through `src/core/safe-get.ts`, which blocks any non-`GET` HTTP method, third-party origin, non-allowlisted storage route, and mutating `/api/trpc/*` path before `fetch()` executes.
- **Unminified distribution:** All release bundles build with `minify: false` so every line of shipped JavaScript can be audited directly.

## Reporting a Vulnerability

If you discover a security issue (for example, a way to bypass `safeGet()` or leak data outside `app.langdock.com`), please do **not** open a public GitHub issue with exploit details.

Instead, report it privately via **GitHub Private Vulnerability Reporting** under the **Security -> Advisories** tab of this repository. Include reproduction steps and the affected extension version.
