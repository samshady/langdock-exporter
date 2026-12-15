# Privacy Policy: Data Exporter for Langdock

Last updated: 2026-12-15

## Summary

**Data Exporter for Langdock collects, transmits, sells, or shares zero user data.**

All processing happens 100% locally inside your web browser.

## What Data the Extension Accesses

- **Scope:** Only when you explicitly trigger a Preflight check or Export action while logged into `https://app.langdock.com`, the extension issues strictly read-only (`GET`) requests to `https://app.langdock.com` using your active browser session.
- **No external servers:** The extension makes zero network requests to any developer server, analytics service, crash reporter, or third-party API. Its Content Security Policy (`connect-src 'self' https://app.langdock.com;`) and `host_permissions` (`https://app.langdock.com/*`) enforce this at the browser level.
- **Local storage only:** The extension uses `chrome.storage.local` exclusively to store your UI preferences and lightweight incremental sync checkpoints (item IDs, timestamps, and local exported filenames) so repeat backups skip unchanged items. You can clear this local history at any time via **Reset history** in the Side Panel.
- **Exported files:** Generated `.zip` archives and folders are written directly to your local device.

## Independent Project Disclaimer

Data Exporter for Langdock is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Langdock GmbH. If you use this extension with a corporate workspace, follow your organization's IT security and data handling policies and store exported files only on authorized devices or storage.
