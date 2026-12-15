# Changelog

## 1.0.0 (2026-12-15)

### Highlights
- **Full-Fidelity Upgraded Adapters (Verified on `app.langdock.com` `v7.29.38`):**
  - **Knowledge Bases:** Paginates `knowledgeFolder.searchAttachmentsOfKnowledgeFolders` and downloads all original uploaded files under `knowledge-bases/<kb>/files/*` alongside `kb.json` and `_files.json`.
  - **Workflows:** Fetches complete node/edge graphs, version history, integrations, and `callInterface` via `workflows.getWorkflowCanvas` and generates readable Markdown step overviews (`workflows/<name>.md`).
  - **Projects:** Merges both `Folder.Attachments` and direct `Attachment` files, unwraps `{ conversations, nextSkip }` from `conversation.getConversationsWithPreviews`, and paginates all project chats cleanly.
  - **Prompt Library:** Unwraps folder-grouped prompt objects (`{ id, name, prompts }`) into clean `.md` files per folder alongside `prompts.raw.json`.
- **Hardened Read-Only Storage Allowlist & Brave Folder UX:**
  - Replaced broad `/api/storage/` prefix matching in `src/core/safe-get.ts` with exact read-only storage routes (`/api/storage/attachment/<id>/<filename>` with traversal checks + `/api/storage/download-skill`) so user filenames containing words like `archive` or `update` never false-trigger the read-only guard.
  - Detects Brave (`navigator.brave`) and explains the `brave://flags/#file-system-access-api` flag for **Save to a folder** instead of showing a generic unsupported browser message.
- **Release Packaging, Firefox Sidebar & Store Submission Kit:**
  - Tightened manifest `description` to 127 characters (under the 132-character Chrome Web Store / Edge Add-ons limit), aligned version `0.3.0` across `package.json` and both manifests, and wired `browser.sidebarAction.open()` on toolbar click in Firefox so bulk exports persist in the sidebar.
  - Added `npm run package` (`scripts/package.mjs`) + `SOURCE-BUILD.md` producing validated `chrome-edge.zip`, `firefox.zip`, and AMO `source.zip`.
  - Added sanitized store listing copy, permission justifications, and 4 verified visual assets in `store/` plus 8 new adapter and folder-export unit tests (`31/31` passing).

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
- **Redesigned 3-Zone Side Panel UX + Full-Tab Settings, Help/FAQ & Diagnostics (`DESIGN.md`):**
  - Slim `44px` sticky header (`?` Help & Privacy + gear Settings), `This Page` | `Full Backup` segmented switcher with auto tab/SPA context sync, 31 shared offline Lucide 16px SVG icons (`src/shared/icons.ts`), frequency-ordered plain-language category rows (`Chats`, `Projects`, `Library files`, `Prompt library`, `Agents`, `Skills`, `Workflows`, `Knowledge bases`, `Scheduled tasks`, `Meetings`, `Apps`) with `Recommended | All | None` presets, collapsed per-run `Export options` (Date range + `Only export new or changed items`), live progress bar + coarse ETA + ticking 429 countdown + human error triage with **Retry failed**, sticky footer **Split Primary CTA** (`Download as ZIP` | `Save to a folder` | `Preview item counts`), calm trust footer (`Read-only & private. How it works`), and 4 original PNG toolbar icons (`16/32/48/128px`).
  - Dedicated full-tab `options.html` (`open_in_tab: true`) with responsive 2-column sidebar (`General`, `Advanced`, `How It Works & Privacy`, `Diagnostics`), auto-save toast, live `chrome.storage.onChanged` sync with the Side Panel, collapsible plain-English FAQs + IT security disclosure, workspace connection check table, and copy/download last export report.
  - Visually verified in Playwright across Light & Dark modes at `360x800` (Side Panel + narrow Options) and `1280x800` (Desktop Options) with 0 console errors, 0 overflow, 0 sub-12px text, and 44px CTA targets.

## 0.1.0 (2026-12-14)
- Initial project scaffold, `safeGet` hard `GET`-only guard, `RequestQueue`, `ExporterRegistry`, Markdown formatter, `fflate` ZIP builder, File System Access API folder writer, dual Chrome/Edge + Firefox MV3 manifests, research archive, and unit test suite.
