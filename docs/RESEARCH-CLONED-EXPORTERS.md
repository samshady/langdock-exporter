# Open-Source AI Chat Exporter Codebase Teardown

Code-level audit of three leading open-source AI chat exporters shallow-cloned to `/tmp/exporter-study/`, focused on concrete engineering lessons for `langdock-exporter` (500-2,000+ chats + attachments, Current Chat / Selected / All Chats, incremental sync, Save to Folder, and Side Panel / Popup UX).

## Repositories Inspected

| Repo | Local Path | Stack & Delivery | Primary Strength |
|---|---|---|---|
| `pionxzh/chatgpt-exporter` | `/tmp/exporter-study/chatgpt-exporter` | TypeScript + Preact + Vite (`vite-plugin-monkey`), JSZip, `mdast-util-*` / `micromark`, `mitt` | Battle-tested bulk queue, 429 `Retry-After`, Save to Folder, incremental status tracking, AST-safe Markdown/LaTeX/Canvas replay |
| `wanda1416/ai-chat-exporter` | `/tmp/exporter-study/ai-chat-exporter` | TypeScript monorepo (pnpm), MV3 `world: "MAIN"` + userscript, `fflate` streaming `Zip`, Zod schema | Flat-memory streaming ZIP (`ZipSink` with 32 MB Blob spilling), capped stream reader (`readCapped`), clean `PlatformAdapter` contract |
| `Laumss/loominary` | `/tmp/exporter-study/loominary` | JS content scripts + React viewer app (side panel / GitHub Pages), `fflate`, `build.py` | Projects + knowledge files + global/project memory export, multi-branch tree reconstruction & filtering, ZIP re-import + `updated_at` diff sync |

---

## 1. Bulk "Export All" Stability at 500-2,000+ Chats

### 1.1 Memory Management: Chunked ZIP vs Streaming ZIP vs Direct Folder Write

The three repos sit on a clear spectrum of memory architecture:

1. **Streaming `fflate` ZIP with Blob Spilling (`ai-chat-exporter`)**
   - File: `/tmp/exporter-study/ai-chat-exporter/packages/exporter-zip/src/index.ts` (`ZipSink`, lines 37-93).
   - Uses `fflate`'s incremental `Zip` with `ZipDeflate(path, { level: 6 })` for text and `ZipPassThrough(path)` for already-compressed MIME types (`STORED_MIME = /^(?:image|video|audio)\/|\/(?:zip|gzip|x-7z-compressed)$/`).
   - Every time compressed output reaches `DEFAULT_SPILL_BYTES = 32 * 1024 * 1024` (32 MB), `ZipSink.spill()` wraps `this.chunks` into `new Blob(this.chunks)`, pushes it to `this.parts`, and zeroes `this.chunks = []`. Because Chromium backs large Blobs with disk storage, JS heap stays bounded to roughly one input file plus one 32 MB spill buffer regardless of archive size.
   - Wired via `ExportOptions.onFile` in `/tmp/exporter-study/ai-chat-exporter/packages/core/src/pipeline.ts` (lines 46-52, 111, 125, 134): each file is pushed straight into `sink.add(file)` and never pushed to `files[]`.
   - **Hidden memory leak bug (anti-pattern to avoid):** Despite streaming files out via `onFile`, `pipeline.ts` line 130 still runs `conversations.push(conversation)` unconditionally, retaining every parsed `Conversation` object in memory for the whole run even though `packages/app-core/src/index.ts` line 82 only reads `conversations.length`. At 2,000 chats, that wastes hundreds of MB of JS heap.
   - **Oversized attachment OOM protection:** `/tmp/exporter-study/ai-chat-exporter/packages/core/src/attachments.ts` (`readCapped`, lines 45-74) checks `content-length` first, then reads `response.body.getReader()` chunk by chunk and calls `await reader.cancel()` mid-flight as soon as `total > maxBytes` (default 50 MB). Also skips before requesting when `attachment.sizeBytes > maxBytes` (line 131).

2. **Chunked Batches (100 chats/ZIP) + Direct Folder Write (`chatgpt-exporter`)**
   - File: `/tmp/exporter-study/chatgpt-exporter/src/constants.ts` (`EXPORT_OPERATION_BATCH = 100`, line 35), `/tmp/exporter-study/chatgpt-exporter/src/ui/ExportDialog.tsx` (`chunkArray`, lines 127-133, 793), `/tmp/exporter-study/chatgpt-exporter/src/utils/exportTarget.ts` (`runBatchExport`, `writeFileToFolder`, `downloadZip`, lines 128-285).
   - In ZIP mode, splits selection into chunks of 100 (`part-01-of-06.zip` via `buildZipFileName` in `src/utils/download.ts`, lines 37-49) with a 400 ms pause between batches (`ExportDialog.tsx`, line 716) so JSZip never holds 1,000 chats at once.
   - Uses `platform: 'UNIX'` in JSZip (`exportTarget.ts`, line 168) because DOS-platform ZIPs make macOS `unzip` garble non-ASCII filenames. Stores images with `compression: 'STORE'` (`src/utils/imageFiles.ts`, line 47) so PNG/JPEG/WebP are not re-deflated.
   - In **Save to Folder** mode (`target.kind === 'folder'`), writes each conversation, its content-hashed `assets/image-<sha256-16hex>.<ext>`, and its `files/<fileId>/<name>` directly to disk via File System Access API (`showDirectoryPicker({ id: 'chatgpt-exporter', mode: 'readwrite' })`), releasing memory per chat.
   - **Atomic file writes (`exportTarget.ts`, lines 152-161):** Calls `writable.abort().catch(() => {})` in `catch` so an interrupted write never overwrites an existing good file with a truncated one.
   - **Shared session deduplication across batches (`FolderExportSession`, lines 25-43):** Tracks `usedFileNames`, `writtenConversationIds`, `writtenAssets`, and `writtenFiles` across all 100-chat chunks so repeated content-hashed images or already-written chats are never rewritten.
   - **Subtle memory caveat:** `ExportDialog.tsx` line 38 keeps a module-level `conversationCache = new Map()` for the page lifetime (for re-exporting in another format without re-fetching). At 2,000 chats, an unbounded in-memory cache of raw payloads can consume significant RAM; `langdock-exporter` should bound or LRU-evict it (or use IndexedDB).

3. **Unchunked Full-Memory Batch (`loominary` - anti-pattern)**
   - Files: `/tmp/exporter-study/loominary/src/claude.js` (lines 549-656), `/tmp/exporter-study/loominary/src/chatgpt.js` (lines 568-608).
   - Accumulates every conversation JSON as `Uint8Array` in a plain JS object `zipEntries = {}`, then calls `fflate.zip(zipEntries, { level: 1 })` (Claude) or blocking `fflate.zipSync(zipEntries, { level: 1 })` (ChatGPT) once at the very end.
   - Worse, `claude.js` line 551 fires `BATCH_SIZE = 25` concurrent `Promise.allSettled()` requests per wave, and inside each `getConversation`, line 333 fires unbounded `Promise.all(imagePromises)` for every image in the chat, embedding base64 directly into the JSON. At 500+ chats with images, this causes both 429 storms and tab OOM crashes.

### 1.2 Queue, Concurrency, and 429 Backoff

- **`chatgpt-exporter` (`src/utils/queue.ts` + `src/api.ts`) is the gold standard:**
  - **Global queue freeze on 429 (`RequestQueue`, lines 78-84, 158-207):** Sequential fetch queue (`minBackoff = 200ms`, `maxBackoff = 1600ms`) with a single shared `pauseUntil` timestamp. On HTTP 429 (`RateLimitError` in `src/api.ts`, lines 1018-1034), it parses both integer seconds and HTTP-date `Retry-After` headers (`retryAfterFromServer` flag distinguishes server header from 30s fallback).
  - **Never aborts on 429:** Computes `backoffMs = DEFAULT_429_PAUSE_MS * 2**(batchPauses - 1)` (60s -> 120s -> 240s -> capped at `MAX_429_PAUSE_MS = 300s`), then `pauseMs = Math.max(error.retryAfterMs, Math.min(MAX_429_PAUSE_MS, backoffMs))` so a longer server `Retry-After` always wins over the local cap. Re-inserts the item at the head via `this.queue.unshift(requestObject)` and sleeps globally before the next request.
  - **Stale-run cancellation guard (`runId`, lines 92, 110, 156, 168, 181, 190, 230):** `stop()` and `clear()` increment `this.runId`. Every `await` resume point in `process()` checks `if (runId !== this.runId) return`, completely eliminating race conditions when a user clicks Cancel during a 60s sleep or in-flight fetch.
  - **Separate retry budgets:** Generic errors get `MAX_RETRIES = 5` with 2x backoff (`200ms -> 400ms -> 800ms -> 1600ms`), after which the single item is recorded in `this.skipped[]` (with `id`, `name`, `reason`) and skipped without killing the batch. 429s never burn `retries`.
  - **Pre-flight API health probe (`probeApi` in `src/api.ts`, lines 1090-1119):** Single `limit=1` probe button in the UI ("Test API") that inspects `RATE_LIMIT_HEADERS` (`retry-after`, `x-ratelimit-*`) and shows Ready / Rate Limited (wait Ns) before starting a large export.
  - **Bounded inner concurrency for assets (`runConcurrently` in `src/api.ts`, lines 791-804):** Deduplicates image/file keys per conversation and fetches with a worker pool of `IMAGE_SOURCE_CONCURRENCY = 4` and `FILE_CONCURRENCY = 4` (`conversationFiles.ts`, line 9).
  - **Zero wait for cached items (`queue.ts`, line 187):** `if (requestObject.cached) waitMs = 0` skips throttle delay on cache hits.
- **`ai-chat-exporter` (`packages/core/src/throttle.ts`):** Only has a naive fixed-interval `throttled(fn, 500)`. Zero 429 detection, zero `Retry-After`, zero retries.
- **`loominary` (`src/claude.js`, `src/chatgpt.js`):** No 429 handling, no retries; `claude.js` blasts 25 concurrent requests with only a 300 ms sleep between waves.

### 1.3 Resume-on-Refresh, Incremental Sync, and Checkpointing

None of the three repos implements full mid-batch crash checkpointing to IndexedDB, but two implement strong **incremental export/sync** primitives that effectively give resume-on-rerun:

- **`chatgpt-exporter` (`src/utils/exportHistory.ts`, lines 1-61):**
  - Persists `KEY_EXPORTED_UPDATE_TIMES_BY_FORMAT` (`Record<format, Record<chatId, updateTimeMs>>`) via `ScriptStorage`.
  - Records **only after** each batch's files are actually written (`ExportDialog.tsx`, line 654: `if (result.succeeded.length > 0) markExported(exportType, result.succeeded)`).
  - Tracks per format so exporting Markdown does not hide chats from a subsequent JSON export, while seeding from legacy flat records on first run.
  - `filterByExportStatus()` supports 4 incremental modes: `'all'`, `'not_exported'`, `'updated'` (`times[id] < toMs(update_time)`), and `'not_exported_or_updated'`.
  - Combined with **Save to Folder** (`withChatId(format)` in `exportTarget.ts` line 92 guarantees stable deterministic filenames containing `{chat_id}`), if an export of 1,500 chats is cancelled or the tab crashes at chat 600, batches 1-6 are already written to disk AND recorded in `exportHistory`. Re-opening and selecting "Not Exported or Updated" resumes from chat 601 cleanly.
  - **Head-only list cache refresh (`src/utils/conversationList.ts`, `refreshConversationList`, lines 10-38):** Since the main list is sorted by `update_time` descending, reopening the dialog shows `listCache` immediately and fetches only newer pages until it hits the first row whose `(id, update_time)` matches the cache, then stitches the cached tail back on.
  - **Persistent IndexedDB image cache (`src/utils/imageCache.ts`, lines 1-85):** Caches downloaded image data URLs in IndexedDB (`chatgpt-exporter`/`images` store) with a 30-day TTL and lazy cursor pruning on open (`pruneExpired`). Fails soft in private mode.
- **`loominary` (`src/App.js`, `handleZipSync`, lines 1636-1741):**
  - Lets the user import an earlier `.zip` backup (`handleZipImport`, lines 1501-1633) into the viewer, then click **Sync**.
  - Fetches the remote conversation list, builds `localMap = new Map(browseAllCards.map(c => [c.uuid, c]))`, and diffs `new Date(remote.updated_at) > new Date(local.updated_at)` or `!local` to fetch only new/changed conversations and merge them into state.

### 1.4 Partial Failure Recovery & Fatal Error Isolation

- **`chatgpt-exporter` (`src/utils/exportTarget.ts`, lines 96-104, 199-285; `ExportDialog.tsx`, lines 51-121, 1262-1341):**
  - **Per-conversation `try/catch` isolation:** A malformed conversation or single file write error pushes `{ id, title, reason }` to `failed[]` without aborting the batch.
  - **Fatal filesystem error detection (`isFatalFileSystemError`, lines 96-104):** Distinguishes transient/item errors from global blockers (`NotAllowedError`, `SecurityError`, `AbortError`, `QuotaExceededError`). On a fatal FS error, stops immediately (`abortedByFatalError`), preserves all prior successes in `markExported()`, and surfaces the exact stop reason.
  - **Per-attachment soft failure (`src/utils/conversationFiles.ts`, lines 143-151):** Unfetchable attachments keep their original reference and are logged to `skippedFiles[]` (`{ conversationId, title, fileName, reason }`), never failing the parent conversation.
  - **Downloadable Failure Report (`ExportDialog.tsx`, lines 69-121, 1262-1340):** Renders an inline post-export summary card (`Total / Succeeded / Failed / Files Skipped`) with both **Download Failures JSON** and **Download Failures TXT** buttons.

---

## 2. UX & Scope Selection

### 2.1 Scope Selection Patterns Compared

| Capability | `chatgpt-exporter` | `ai-chat-exporter` | `loominary` |
|---|---|---|---|
| **Current Chat Only** | Direct 1-click actions in sidebar HoverCard (`Copy Text`, `Screenshot`, `Markdown`, `HTML`, `JSON`) (`src/ui/Menu.tsx`, lines 174-207) | Not supported directly (user must type `1` to `1` in range dialog) | Direct 1-click buttons in collapsible edge drawer (`Preview`, `Export`) (`src/claude.js`, lines 88-238) |
| **Select Chats (Checkboxes/Search/Filters)** | Full modal (`ExportDialog.tsx`): wildcard search (`*`, `?`), Project dropdown, sortable columns (Title / Created / Updated), Shift+click range select (`onClickCapture`, lines 397-412), Export Status quick-select (`Not Exported`, `Updated`, `Not Exported or Updated`), Load More pagination | Numeric 1-based range (`from`..`to`) + optional "Count total" button (`packages/app-core/src/index.ts`, lines 191-291) | Viewer card view (`FullExportCardFilter.js`, lines 83-150): text search, Time Range presets (`all`, `today`, `week`, `month`, `custom` date start/end), Project dropdown, Organization dropdown, Starred toggle, Operated filter, Sort (date/name/message count/size) |
| **Export All** | Select All checkbox + Export button; chunks into 100-chat ZIP parts or writes all straight to one folder | Leave `to` blank in range modal | `Save All` button opens `window.prompt()` asking "How many recent conversations? (0 for all)" or opens `browse_all` card view in extension side panel (`claude.js`, lines 472-520) |

Notable UX micro-details found in source code:
- **Anti-accidental-close during export (`chatgpt-exporter`, `ExportDialog.tsx`, lines 31, 1342-1357, 1374-1377):** Blocks `Escape`, backdrop click, and disables the `X` close button (`cursor: not-allowed`, tooltip explaining why) while `processing === true`, forcing explicit `Cancel`.
- **Shift-click range selection (`ExportDialog.tsx`, lines 397-412):** Tracks `lastClickedIndex` ref, resets it on search/filter/Select-All changes, and unions `[min..max]` into `selected` on `e.shiftKey`.
- **Wildcard search (`ExportDialog.tsx`, lines 154-171):** Supports `*` and `?` globs by escaping regex metacharacters first, falling back to case-insensitive substring match.
- **Locale-aware unambiguous dates (`ExportDialog.tsx`, lines 136-151):** Uses `Intl.RelativeTimeFormat` for Today/Yesterday and always includes the 4-digit year for older dates to avoid cross-year ambiguity.
- **RTL/mixed-script safety (`ExportDialog.tsx`, line 418):** Sets `dir="auto"` (`labelDir="auto"`) on conversation titles so LTR titles in RTL locales do not clip the wrong end.
- **Hidden/pinned project discovery (`ExportDialog.tsx`, lines 478, 947-967; `api.ts`, lines 965-992):** Scans projects whose chats are omitted from the main list, stopping early on any project whose first page is already in `mainIds`.
- **Trusted Types & dark-mode host safety (`ai-chat-exporter`, `packages/app-core/src/index.ts`, lines 134-143, 169):** Never uses `innerHTML` (builds nodes with DOM APIs so strict `require-trusted-types-for 'script'` CSPs never throw) and pins `colorScheme` explicitly so host dark mode does not turn native inputs white-on-white.
- **SPA navigation resilience (`loominary`, `src/common-ui.js`, lines 478-501; `chatgpt-exporter`, `src/ui/Menu.tsx`, lines 23-76):** Loominary uses a debounced `MutationObserver` on `document.body` to re-inject controls if the SPA tears down the DOM; `chatgpt-exporter` uses `ResizeObserver` to detect collapsed sidebars (`width < 96px`).
- **Side Panel + Extension Messaging (`loominary`, `src/common-base.js`, lines 562-599; `src/extension-adapter.js`, lines 16-52):** Uses `chrome.runtime.sendMessage({ type: 'LOOMINARY_OPEN_SIDEPANEL', data })` plus `chrome.storage.local` to pass context and settings between content script and side panel; proxies cross-origin CDN image fetches via background service worker (`LOOMINARY_FETCH`) while proxying same-origin authenticated API fetches from side panel through content script (`LOOMINARY_CONTENT_FETCH`) so `SameSite` cookies attach cleanly.

### 2.2 Progress Display & Rate-Limit Countdown Banners

- **`chatgpt-exporter` (`ExportDialog.tsx`, lines 1227-1261):**
  - Pre-export batch warning (`ce-batch-note`): warns when ZIP mode will split into N archives of 100 chats (hidden when Save to Folder is enabled).
  - Live header showing either current chat title OR `⏳ Rate limited, waiting Ns...` when `currentStatus === 'rate_limited'`, plus `Batch 2/6 · 142/580`, plus a red `Cancel` button.
  - Progress bar switches CSS class (`ce-progress-bar-waiting`) during 429 pauses so the user visually distinguishes an active pause from a frozen hang.
  - **Gap we can improve on in `langdock-exporter`:** `chatgpt-exporter` emits `rateLimitWaitSecs` once at the start of the pause (does not tick down per second in the UI) and does not compute rolling ETA. Adding a 1-second countdown interval during `rate_limited` plus a rolling average ETA (e.g. `~2m 15s left`) will feel much more responsive at 500-2,000 chats.
- **`ai-chat-exporter` (`packages/app-core/src/index.ts`, lines 32-45):** Phase-explicit progress (`list -> fetch -> attachments -> export -> done`), rendered into the floating button text. No cancel button, no progress bar, no ETA.

### 2.3 Export Settings Persistence

- **`chatgpt-exporter` (`src/ui/SettingContext.tsx` + `src/utils/storage.ts`):**
  - Layered fallback storage (`GMStorage -> LocalStorage -> MemoryStorage`) behind a typed `ScriptStorage` API and reactive `useGMStorage` hook.
  - Persists filename template (`{title}`, `{date}`, `{timestamp}`, `{chat_id}`, `{create_time}`, `{update_time}`), YAML frontmatter `exportMetaList`, `imageMode` (`'embed' | 'omit' | 'files'`), `enableFiles`, `enableThinking`, `enableSources`, `enablePromptHeadings`, `saveToFolder`, and per-format `exportHistory`. Includes a one-click `resetDefault()`.
- **`loominary` (`src/components/SettingsPanel.js` + `src/utils/data/storageManager.js`):**
  - Persists rich Markdown formatting preferences (`numberingFormat`, `senderFormat`, `headerLevel`, `thinkingFormat`: `codeblock | xml | emoji`, `includeProjectInfo`, `includeUserMemory`, `includeBranchMarkers`) to `chrome.storage.local` (extension) or `localStorage` (userscript), and syncs changes immediately with a transient `Saved` indicator.
  - Notice `SettingsPanel.js` lines 60-75: defers propagating heavy re-render options to the main message viewer until the settings modal closes, avoiding scroll jumps on every toggle click.

---

## 3. Content Fidelity Edge Cases

### 3.1 Tree & Branch Handling

- **Active branch walk with cycle guard (`chatgpt-exporter` & `ai-chat-exporter`):**
  - `chatgpt-exporter` (`src/api.ts`, lines 1252-1265, 1335-1366): starts at `current_node` (falling back to any leaf with empty `children`), walks `node.parent` up to root, filters hidden system/tool/preamble/empty nodes via `shouldSkipMessageInExport()`, and merges split continuation assistant nodes (`mergeContinuationNodes`, lines 1414-1469, taking care not to merge scheduled task runs or canvas blocks).
  - `ai-chat-exporter` (`packages/adapter-chatgpt/src/parse.ts`, lines 193-214): adds a `guard = new Set<string>()` cycle-breaker when walking `node.parent` so corrupted/cyclic mappings never hang the tab, and falls back to `create_time` sorting if `current_node` is missing.
  - **Immutability (`chatgpt-exporter`, `copyNode`, lines 1377-1393):** Clones mutated node fields (`parts`, `metadata`) during processing so raw cached conversations remain clean for re-exporting in JSON or HTML.
- **Full multi-branch preservation & switching (`loominary`):**
  - `src/claude.js` line 302: passes `?tree=True&rendering_mode=messages&render_all_tools=true` to fetch all edit/regenerate branches.
  - `src/utils/branchAnalysis.js` (`analyzeBranches`, `filterDisplayMessages`, `computeBranchFiltersForMessage`, lines 11-273) & `src/utils/fileParser/claudeParser.js` (`detectClaudeBranches`, lines 120-167): detects root-level forks (`ROOT_UUID` with >1 child), labels branch paths (`main.1`, `main.2.1` -> rendered as `🔀` on branch points and `↳2-1` on child turns in `src/utils/formatHelpers.js`, lines 179-203), and lets the user export either `currentBranch` or `allBranches` (`src/utils/markdownExporter.js`, lines 352-359).

### 3.2 Markdown Escaping & Normalization

- **AST round-trip without destructive over-escaping (`chatgpt-exporter`, `src/utils/markdown.ts`, lines 38-70):**
  - Parses assistant replies via `mdast-util-from-markdown` + `gfm` and re-serializes via `mdast-util-to-markdown` to normalize headings, bullets, horizontal rules, and GFM tables (using `Intl.Segmenter` grapheme-aware `displayWidth` so CJK/emoji table columns align properly, lines 20-28).
  - Crucially overrides the `text` and `break` handlers to **slice raw text from `source`** (`node.position.start.offset .. end.offset`) instead of using `mdast-util-to-markdown`'s default text serializer, which would aggressively escape `_`, `[`, and entities!
  - Preserves user prompts verbatim without round-tripping; only shifts heading levels in source (`nestHeadingsInSource`, lines 91-117) from back to front so byte offsets stay valid, converting Setext `===`/`---` headings to ATX while keeping `=` inside `$$` math blocks protected.
- **Context-aware escaping (`chatgpt-exporter`):**
  - `escapeMarkdownText` (`src/utils/markdown.ts`, lines 238-245): escapes `[\\`*[<~]`, underscores only when NOT surrounded by Unicode letters/numbers (`(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])`, so `snake_case` is untouched!), HTML entity ampersands, and trailing `#` runs in ATX headings.
  - `escapeMarkdownUrl` (`src/utils/citations.ts`, lines 152, 340-345): wraps citation URLs in angle brackets `(<url>)` and percent-encodes `<`, `>`, stripping newlines, which prevents URLs containing parentheses (e.g. Wikipedia links) from breaking Markdown links.
  - `toMarkdownUrl` (`src/utils/conversationFiles.ts`, lines 43-48): encodes each path segment with `encodeURIComponent` PLUS explicitly encodes `(` and `)` (`%28`/`%29`) so filenames like `report (1).pdf` never break Markdown link syntax!
- **Citation Unicode marker cleanup (`chatgpt-exporter`, `src/utils/citations.ts`, lines 12-110):** Strips private-use Unicode markers (`\uE200-\uE20F`), sorts `matched_text` longest-first before `replaceAll`, deduplicates repeated file citations, and converts embedded chart widgets to Markdown tables (escaping `|` as `\|` and `\n` as space).

### 3.3 Code Fence Nesting (Triple Backticks Inside Messages)

- **Correct implementation (`chatgpt-exporter`, `src/utils/canvas.ts`, lines 379-385):**
  ```ts
  const fence = '`'.repeat(Math.max(3, ...[...content.matchAll(/`+/g)].map(run => run[0].length + 1)))
  return `${fence}${language === 'react' ? 'jsx' : language}\n${content}\n${fence}`
  ```
  Dynamically computes the longest contiguous backtick run inside `content` and uses `max(3, longest + 1)` backticks for the enclosing fence. Also note `mdast-util-to-markdown` handles fenced code inside assistant replies automatically.
- **Broken implementations (bugs to avoid):**
  - `chatgpt-exporter` itself misses this in `src/exporter/markdown.ts` lines 282 & 290 (hardcoded `\`\`\`\n${content.text}\n\`\`\`` for `code` and `execution_output` nodes).
  - `ai-chat-exporter` (`packages/exporter-markdown/src/render.ts`, line 32) hardcodes `"```" + (part.language ?? "") + "\n" + part.code + "\n```"`.
  - `loominary` (`src/markdown-core.js`, lines 209-210, 223; `src/utils/formatHelpers.js`, lines 93, 98, 119-121) hardcodes triple backticks for both `thinking` blocks and `artifact` code blocks, which breaks whenever an artifact contains Markdown examples or nested code blocks!

### 3.4 LaTeX Math Delimiters

- **`chatgpt-exporter` (`src/utils/latex.ts`, lines 1-70):**
  - Splits text on `CodeRegex = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/` first so backslashes and `$` inside fenced or inline code are NEVER touched (odd indices returned verbatim).
  - Converts `\[ ... \]` on its own line into multiline `$$\n...\n$$` (preserving list/blockquote `indent`!), inline `\[ ... \]` into `$$...$$`, and `\( ... \)` into `$...$`.
  - Protects existing `$$...$$` and whitespace-bounded `$...$` (`(?<=^|\s)\$[^\s$][^$\n]*\$(?=\s|$)`) from false-positive price matches like `$5 and $10`.
  - Swaps formulas for rare placeholder tokens (`╬0╬`) before Markdown AST round-trip and restores them after (`restore()` for normalized `$` delimiters in Markdown, `restoreSource()` for untouched source, and `toBracketDelimiters()` for HTML KaTeX rendering so literal `$` prices in HTML are never misparsed as math).
  - **Edge case to improve on in `langdock-exporter`:** `CodeRegex` in `latex.ts` only matches 3-backtick fences; if a message has a 4-backtick outer fence containing a 3-backtick example, the regex split could desync. Scanning fences with a small stateful line parser (tracking opening fence length `>= 3` of `` ` `` or `~`) is safer.

### 3.5 Attachment Download, Magic-Byte Sniffing, Filename Sanitization, and Fallbacks

- **Magic-byte MIME sniffing (`chatgpt-exporter`, `src/api.ts`, lines 680-697):** Reads the first 12 bytes of `blob.slice(0, 12)` to detect PNG (`89 50 4E 47`), JPEG (`FF D8 FF`), GIF (`47 49 46 38`), and WebP (`RIFF....WEBP`) when servers return `application/octet-stream`. (`loominary` does base64 prefix sniffing in `src/chatgpt.js` lines 78-85.)
- **Content-hash deduplication (`chatgpt-exporter`, `src/utils/imageFiles.ts`, lines 37, 51-55):** Hashes image bytes with `crypto.subtle.digest('SHA-256', bytes)` (first 8 bytes = 16 hex chars) -> `assets/image-<hash>.<ext>`, deduplicating identical images across an entire multi-chat export.
- **Collision-free attachment paths (`chatgpt-exporter`, `src/utils/conversationFiles.ts`, lines 137-139):** Stores non-image files under `files/<fileId>/<sanitizedName>`, avoiding filename collisions while preserving original names.
- **Cross-OS & Chromium File System Access API filename sanitization (`chatgpt-exporter`, `src/utils/filename.ts`, lines 9-71; `download.ts`, lines 69-99):**
  - Strips not just OS illegal chars, but also characters Chromium's File System Access API rejects (`~`, DEL, Unicode `Cc`/`Cf`/`Cs`/`Default_Ignorable_Code_Point` like ZWJ/ZWSP, leading spaces, `:` in ISO timestamps).
  - Enforces BOTH UTF-16 length (`MAX_NAME_LENGTH = 150` to leave ~100 chars for Windows 260-char path prefix) AND UTF-8 byte length (`MAX_NAME_BYTES = 240` for Linux/macOS 255-byte limit), truncating only the `{title}` portion without splitting surrogate pairs or multi-byte code points so `{chat_id}` and `.ext` always survive!
  - Deduplicates case-insensitively (`usedNames.has(name.toLowerCase())`) for Windows/macOS compatibility.
  - Falls back to `<chatId>.<ext>` if Chromium still throws `TypeError` or `NotFoundError` (`exportTarget.ts`, lines 115-117, 145-150).
- **Attachment failure isolation & size caps:** Combine `ai-chat-exporter`'s streaming `readCapped()` (50 MB cap + `reader.cancel()`) with `chatgpt-exporter`'s `skippedFiles[]` reporting and `loominary`'s background-worker CORS proxy (`extension-adapter.js`, lines 16-36) for signed S3/GCS URLs whose CORS headers block page-origin `fetch`.

### 3.6 Canvas / Artifact / Project Context Versioning

- **Delta replay for versioned Canvas documents (`chatgpt-exporter`, `src/utils/canvas.ts`, lines 58-181):**
  - Replays `create_textdoc` and `update_textdoc` tool calls along the active branch to reconstruct every intermediate version inline where it occurred.
  - Detects version gaps (`meta.from_version !== document.version`, caused by manual user edits in the Canvas UI), marks state unknown, gracefully recovers on subsequent full-rewrite patterns (`FULL_REWRITE_PATTERNS`), and falls back to showing the replacement snippet with an explanatory label (`Canvas Edit Unavailable`) instead of silently dropping or corrupting the document.
  - Includes a tolerant JSON parser (`escapeControlCharactersInStrings`, lines 341-357) for raw newlines/tabs inside model-emitted JSON strings.
- **Project instructions, knowledge files, and memory (`loominary`, `src/claude.js`, lines 113-150, 577-646; `src/markdown-core.js`, lines 367-383):**
  - Exports project metadata (name, description, system instructions, project memory, knowledge files under `knowledge/<file>`) alongside user profile preferences and global memory, bundling them into `projects/<orgId>_projects.json` in bulk exports and an optional context header block in single-chat Markdown. Directly applicable to Langdock Assistants/Agents, Folders, and attached Knowledge files.

---

## 4. Ranked Concrete Steals & Anti-Patterns for `langdock-exporter`

### Top Patterns to Adopt (Ranked by Impact)

1. **P0: `fflate` Streaming `ZipSink` with 32 MB Blob Spilling (`ai-chat-exporter/packages/exporter-zip/src/index.ts`) + File System Access API "Save to Folder" (`chatgpt-exporter/src/utils/exportTarget.ts`)**
   - Gives flat JS memory for 500-2,000+ chats + attachments in ZIP mode (no multi-part ZIP juggling needed unless the user wants it) AND zero-ZIP direct folder sync with atomic `writable.abort()` on error and `FolderExportSession` deduplication.
   - Use `ZipPassThrough` (`STORE`) for already-compressed attachments (images, PDFs, Office `.docx`/`.xlsx`/`.pptx`, `.zip`) and `ZipDeflate` (`level: 6`) for Markdown/JSON.

2. **P0: Global-Pause `RequestQueue` with `Retry-After` + `runId` Stale-Cancellation Guard (`chatgpt-exporter/src/utils/queue.ts` + `src/api.ts`)**
   - Single `pauseUntil` freeze on HTTP 429 (honouring server `Retry-After` seconds or HTTP-date, exponential fallback 60s -> 5m, never aborting on 429), separate `MAX_RETRIES = 5` budget for 5xx/network errors, `runId` check after every `await`, plus pre-flight API probe and bounded concurrency (`3-4`) for attachments.
   - **Improvement over `chatgpt-exporter`:** Add a 1-second UI countdown timer during `rate_limited` pauses and a rolling EMA ETA display.

3. **P0: Per-Format Incremental Export History + Deterministic `{chat_id}` Filenames (`chatgpt-exporter/src/utils/exportHistory.ts` + `withChatId`)**
   - Persist `exportedTimesByFormat[format][chatId] = updatedAtMs` in `chrome.storage.local` (or IndexedDB) immediately after each conversation/chunk succeeds.
   - Enables 1-click "Export New & Updated Only" incremental sync, crash/refresh resume without duplicate work, and safe overwrites in Save to Folder mode.
   - Pair with `refreshConversationList` (`chatgpt-exporter/src/utils/conversationList.ts`) head-only delta pagination when reopening the picker.

4. **P1: Per-Chat & Per-Attachment Isolation + Downloadable Failure Report (`chatgpt-exporter/src/utils/exportTarget.ts` + `ExportDialog.tsx`)**
   - Isolate failures per conversation (`failed[]`) and per attachment (`skippedFiles[]`), distinguish fatal FS errors (`NotAllowedError`, `QuotaExceededError`) to stop cleanly while preserving prior progress, and show a post-export summary card with JSON/TXT failure report downloads and a **"Retry Failed (N)"** button (an upgrade none of the 3 repos has!).

5. **P1: Streaming Capped Attachment Downloader + Background CORS Proxy + Magic-Byte Sniffing (`ai-chat-exporter/packages/core/src/attachments.ts`, `loominary/src/extension-adapter.js`, `chatgpt-exporter/src/api.ts`)**
   - Enforce a configurable per-file size cap (e.g. 50-100 MB) via `reader.read()` + `reader.cancel()` mid-flight.
   - Proxy cross-origin signed attachment URLs through the MV3 service worker if page-origin `fetch` hits CORS, while keeping authenticated Langdock API calls in page/content-script context so session cookies attach automatically.
   - Sniff magic bytes when `content-type` is `application/octet-stream`, deduplicate images by SHA-256 prefix, and store non-image attachments under `files/<fileId>/<sanitizedName>`.

6. **P1: Strict Cross-OS + Chromium Filename Sanitizer (`chatgpt-exporter/src/utils/filename.ts` + `download.ts`)**
   - Strip `~`, control/invisible Unicode (`\p{Cf}`, ZWJ, ZWSP), and `:` in timestamps; truncate `{title}` by both UTF-16 length (<=150) and UTF-8 bytes (<=240) without splitting code points so `{chat_id}` and `.ext` survive; case-insensitive collision suffixes; fallback to `<chatId>.<ext>` on `TypeError`/`NotFoundError`.
   - Percent-encode `(` and `)` in Markdown file links (`toMarkdownUrl`).

7. **P1: Scope & Side Panel UX Architecture (Hybrid of `chatgpt-exporter` + `loominary`)**
   - Top-level scope tabs/modes in Side Panel / Popup: **Current Chat** (instant 1-click MD/JSON/ZIP), **Select Chats** (wildcard search, date range presets + custom start/end from `loominary`, folder/assistant filter, sortable columns, Shift+click range select, Export Status filter: All / New / Updated / New+Updated), and **All Chats**.
   - Lock accidental panel close/mode-switch during active export; persist all settings in `chrome.storage.local` with instant save and a Reset Defaults action; never use `innerHTML` in any page-injected UI (Trusted Types safe).

8. **P2: Content Fidelity Hardening (`chatgpt-exporter/src/utils/canvas.ts`, `latex.ts`, `markdown.ts`, `loominary/src/utils/branchAnalysis.js`)**
   - Dynamic code fence length (`max(3, longestBacktickRun + 1)`) everywhere code, tool outputs, thinking blocks, or artifacts are wrapped.
   - Stateful fence-aware `protectMath()` normalizing `\[...\]` / `\(...\)` to `$$` / `$` without touching code blocks or `$5` currency amounts.
   - Cycle-guarded tree traversal (`visited = new Set()`), optional multi-branch export markers, and Langdock Agent/Assistant/Folder metadata + knowledge-file export (modeled on `loominary`'s `projects.json` + `knowledge/`).

### Anti-Patterns Observed (Explicitly Avoid)

1. **Retaining full `Conversation` objects in an array while streaming ZIP (`ai-chat-exporter/packages/core/src/pipeline.ts:130`):** Only increment a `succeededCount` counter (or store lightweight `{ id, updatedAt }`) when streaming via `onFile`.
2. **Accumulating all ZIP entries in RAM then calling `zipSync` (`loominary/src/chatgpt.js:603`, `claude.js:549-655`):** Freezes the UI thread and OOMs on 500+ chats with attachments.
3. **High-concurrency bursts without 429 handling (`loominary/src/claude.js:551` firing 25 chats x unbounded images simultaneously; `ai-chat-exporter` fixed 500ms throttle with zero retry):** Triggers 429 bans and drops chats permanently.
4. **Hardcoding triple backticks ```` ``` ```` (`ai-chat-exporter/packages/exporter-markdown/src/render.ts:32`, `loominary/src/markdown-core.js:223`):** Corrupts any message, thinking block, or artifact containing Markdown code fences.
5. **Using `window.prompt()` / `window.alert()` for bulk scope selection or error reporting (`loominary/src/claude.js:502`, `chatgpt-exporter` single-export alerts):** Blocks the event loop and provides poor UX in a Chrome extension Side Panel/Popup.
6. **Stripping all non-ASCII/non-CJK characters in filenames (`loominary/src/common-base.js:235`):** Destroys German umlauts (`äöüß`) and European accents, critical for German/English enterprise Langdock chats! Use `chatgpt-exporter`'s UTF-8 byte-aware truncation instead.
7. **Unbounded page-lifetime raw conversation cache (`chatgpt-exporter/src/ui/ExportDialog.tsx:38`):** Cap with LRU or persist selectively to IndexedDB so exporting 2,000 chats does not pin hundreds of MB after completion.
