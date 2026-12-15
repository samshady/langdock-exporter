# Architecture

## 1. Non-Negotiable Safety & Privacy Invariants

1. **Hard `GET`-Only Chokepoint (`src/core/safe-get.ts`):** Every network request flows through `safeGet()`. Any non-`GET` method, non-HTTPS URL, third-party origin, or mutating path token (`delete`, `remove`, `create`, `update`, `publish`, `logout`, etc.) throws `ReadOnlyGuardError` before `fetch()` executes.
2. **Single-Origin Minimal Permission:** Both `manifests/chrome-edge.manifest.json` and `manifests/firefox.manifest.json` request only `https://app.langdock.com/*` in `host_permissions`. Attachments and Skill `.zip` files stream through Langdock's own same-origin storage endpoints (`/api/storage/attachment/<id>/<name>?proxy=true` and `/api/storage/download-skill?skillId=<id>`), avoiding cross-origin Azure Blob permissions and CORS workarounds.
3. **100% Local Processing:** Zero remote backend, zero telemetry, zero external CDN dependencies. Extension page CSP locks `connect-src 'self' https://app.langdock.com;`. Firefox manifest declares `data_collection_permissions: { required: ["none"] }`.
4. **Zero DOM Automation:** The extension never clicks Langdock UI buttons or injects widgets into Langdock's React tree. All controls live inside the browser Side Panel / Popup.
5. **Unminified Auditability:** `scripts/build.mjs` builds both `dist/chrome-edge` and `dist/firefox` with `minify: false` for transparent IT security and extension store review.

## 2. End-to-End Streaming Data Flow

```text
Side Panel UI (src/sidepanel/index.html, main.ts, sidepanel.css)
  + Full-Tab Options / Help / Diagnostics (src/options/index.html, main.ts, options.css)
  + Shared Prefs & Icons (src/shared/prefs.ts, icons.ts, synced live via chrome.storage.onChanged)
  |  1. Auto-syncs active tab context via chrome.tabs.onActivated / onUpdated (200ms debounce)
  |  2. One-shot messages: GET_CONTEXT, PREFLIGHT (run from Diagnostics tab)
  |  3. Streaming Port: chrome.tabs.connect(tabId, { name: "langdock-export" })
  v
Content Script in ISOLATED World on https://app.langdock.com/* (src/content/index.ts)
  |  Unaffected by Langdock's strict nonce + strict-dynamic CSP; sends HttpOnly same-origin cookies
  v
ExporterRegistry (src/core/exporter-registry.ts)
  |  Fast path for currentEntityId | sinceIso date filter | limitHint | per-item SyncIndex checkpointing
  |  Per-item fault isolation + fatal File System error early stop
  v
RequestQueue (src/core/request-queue.ts) -> safeGet (src/core/safe-get.ts)
  |  Concurrency = 1, 450-950ms jitter, global 429 pause (Retry-After + capped 5m backoff),
  |  separate transient 5xx retry budget, runId stale-cancellation guard
  v
Langdock Adapters (src/adapters/langdock/index.ts, trpc.ts, normalizer.ts)
  |  11 verified modules (Chats, Projects, Skills, Library, Agents, Workflows, Prompts, Knowledge,
  |  Automations, optional Meetings & Apps gated by auth.getUserProductAccess)
  |  readCappedBytes() 50 MB streaming attachment OOM guard
  v
Formatters (src/formatters/markdown.ts)
  |  Obsidian YAML frontmatter, dynamic code fences (max(3, longestBacktickRun + 1)),
  |  encoded () links, Chromium-safe UTF-8 filenames preserving German umlauts
  v
Dual Flat-Memory Delivery:
  +-- Streaming ZIP Mode (src/packaging/zip.ts):
  |     fflate Zip + ZipPassThrough (STORE for compressed media/Office/ZIP) +
  |     32 MB disk-backed Blob spilling + UNIX OS flag (os = 3) -> Blob download
  +-- Direct Save to Folder Mode (src/packaging/folder.ts):
        Content script streams 1 FILE_CHUNK at a time with FILE_ACK backpressure ->
        Side Panel writes atomically via File System Access API (writable.abort() on error) +
        writes .langdock-export-index.json & export-report.json
```

## 3. Incremental Sync & Crash Resilience

- After every single exported item succeeds, `ExporterRegistry` invokes `onSyncCheckpoint`, sending `SYNC_CHECKPOINT` over the Port to the Side Panel, which immediately persists `Record<"{moduleId}:{itemId}", { updatedAt, exportedAt, files }>` into `chrome.storage.local` (backed by `"unlimitedStorage"`).
- In **Save to Folder** mode, the Side Panel also reads `.langdock-export-index.json` from the chosen directory before starting and merges it with `chrome.storage.local`, writing the updated index back into the folder upon completion.
- If a 500+ chat export is cancelled or the browser closes mid-run, every completed item is already persisted; re-running with **Incremental sync** checked skips all unchanged items automatically.

## 4. Two-Surface UX Architecture (Side Panel + Full-Tab Options)

See [DESIGN.md](../DESIGN.md), [docs/RESEARCH-EXTENSION-UX.md](RESEARCH-EXTENSION-UX.md), and [docs/RESEARCH-UX-COPY-AND-INFO-PAGE.md](RESEARCH-UX-COPY-AND-INFO-PAGE.md) for the complete UI/UX specification:

- **Daily Side Panel (`100dvh`, zero jargon):** `44px` sticky header (`?` Help + gear Settings), `This Page` | `Full Backup` segmented switcher, 11 frequency-ordered category rows (`Recommended | All | None`), collapsed `Export options` (Date range + `Only export new or changed items`), and `68px` sticky footer with an upward split save menu (`Download as ZIP` | `Save to a folder` | `Preview item counts`) + `Read-only & private. How it works` footer.
- **Full-Tab Settings, Help & Diagnostics (`options.html`, `open_in_tab: true`):** 2-column responsive layout (`General`, `Advanced`, `How It Works & Privacy`, `Diagnostics`) synced live with the Side Panel via `src/shared/prefs.ts` (`chrome.storage.local` + `onChanged`). Holds set-once format defaults, item limits, plain-English FAQs, IT security verification details, live workspace connection check, and last export report JSON.
- **Resilience to Host Churn:** Zero DOM injection into Langdock's React tree; Diagnostics connection check shows per-category availability; unknown message part types fall back cleanly to fenced JSON in Markdown and untouched raw JSON.

## 5. Output Directory Structure

```text
langdock-export-YYYY-MM-DD/
├── export-report.json          # Preflight statuses, counts, errors, Langdock release tag
├── .langdock-export-index.json # Incremental sync checkpoints (moduleId:itemId -> updatedAt)
├── chats/
│   └── YYYY-MM-DD_<title>_<shortId>/
│       ├── chat.md             # Obsidian YAML frontmatter, collapsible thinking/tools, encoded links
│       ├── chat.raw.json       # Lossless raw payload
│       ├── canvas/             # Extracted Canvas documents (.md + .raw.json)
│       └── assets/             # Original uploaded/generated files (deduplicated)
├── projects/
│   └── <project>_<shortId>/
│       ├── project.raw.json
│       ├── instructions.md
│       ├── files/              # Project folder attachments
│       └── chats/              # Nested child conversations
├── skills/                     # Full .zip bundles (including binaries)
├── library/                    # Mirrored Library folders + raw files
├── agents/                     # Per-agent instructions.md + agent.raw.json
├── workflows/                  # Full per-workflow graph JSON (draft + shared)
├── prompts/                    # Folder-grouped Markdown prompts + prompts.raw.json
├── knowledge-bases/            # Full KB detail JSON per folder
├── automations/                # Scheduled tasks JSON
├── meetings/                   # Enhanced notes.md + speaker transcript.md + meeting.raw.json
└── apps/                       # Apps list JSON (when enabled)
```
