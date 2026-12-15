# Reproducible Build From Source (For Store & IT Reviewers)

This archive contains the complete, readable TypeScript source code for **Data Exporter for Langdock**.

## Requirements

- Node.js 20+ (built and verified with Node.js 22.x)
- npm 10+

## Build Steps

```bash
npm ci
npm run typecheck
npm test
npm run build
```

## Outputs

- `dist/chrome-edge/` - Unpacked Chrome / Edge / Brave MV3 build (unminified, `minify: false`)
- `dist/firefox/` - Unpacked Firefox MV3 build (unminified, `minify: false`)

## Verification Notes

- Every build intentionally disables minification (`minify: false` in `scripts/build.mjs`) so store and security reviewers can inspect the exact runtime bundle.
- All network calls route through `src/core/safe-get.ts`, which enforces `GET`-only requests against `https://app.langdock.com` (`connect-src 'self' https://app.langdock.com;`).
- Zero telemetry, zero analytics, zero remote servers.
