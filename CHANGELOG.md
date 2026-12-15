# Changelog

## 0.2.0 (2026-12-15)

### Highlights
- **Live Langdock Adapters Verified & Wired (`app.langdock.com` `v7.29.36`):**
  - Full-fidelity read-only adapters for **Chats** (all 5 paginated buckets, Vercel AI SDK `parts[]`, Canvas docs, attachments), **Projects** (instructions, attached folder files, child chats), **Skills** (full `.zip` bundles including binaries), **Library Folders** (raw files via `?proxy=true`), **Agents** (`instructions.md` + raw JSON), **Workflows** (draft + shared full graphs), **Prompt Library** (folder-grouped Markdown + JSON), **Knowledge Bases** (full folder detail), **Scheduled Tasks**, and feature-flagged **Meetings** (enhanced notes + speaker-labeled transcripts) and **Apps**.
  - Tightened `host_permissions` to a single origin (`https://app.langdock.com/*`) using Langdock's same-origin storage proxy (`?proxy=true` and `/api/storage/download-skill`).
- **500-2,000+ Chat Stability Upgrades (from open-source exporter teardown):**
  - 32 MB disk-backed `Blob` spilling in `StreamingZipBuilder` (`fflate`) + UNIX OS flag (`os = 3`) so German umlauts (`ä, ö, ü, ß`) unpack cleanly on Linux, macOS, and Windows.
  - 50 MB streaming attachment cap (`readCappedBytes`) with mid-flight `reader.cancel()`.
  - Hardened `RequestQueue` with `runId` stale-cancellation guard, global 429 pause honoring `Retry-After` up to 5m backoff, and separate transient 5xx retry budget.
  - Atomic File System Access API writes (`writable.abort()` on failure) + fatal FS error early stop + backpressure streaming over `chrome.tabs.connect`.
  - Dynamic code fence length (`max(3, longestBacktickRun + 1)`), Markdown `(` / `)` link encoding, and Chromium-safe UTF-8 filename sanitization.
- **Redesigned 3-Zone Side Panel UX (`DESIGN.md`):**
  - Slim `44px` sticky header, `This Page` | `Bulk Backup` segmented switcher with auto tab/SPA context sync, 26 offline Lucide 16px SVG icons, hairline module rows, progressive `<details>` disclosures, live progress bar + coarse ETA + ticking 429 countdown + bounded activity feed + human error triage with **Retry failed**, sticky footer **Split Primary CTA** (`Streaming ZIP` | `Save to Folder` | `Dry-run Preview`), and 4 original PNG toolbar icons (`16/32/48/128px`).
  - Visually verified at `360x800` in both Light and Dark modes (0 console errors, 0 overflow, 0 sub-12px text, 44px CTA targets).

## 0.1.0 (2026-12-14)
- Initial project scaffold, `safeGet` hard `GET`-only guard, `RequestQueue`, `ExporterRegistry`, Markdown formatter, `fflate` ZIP builder, File System Access API folder writer, dual Chrome/Edge + Firefox MV3 manifests, research archive, and unit test suite.
