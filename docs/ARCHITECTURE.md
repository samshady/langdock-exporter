# Architecture

## 1. Design Principles

1. **Zero-Mutation Guarantee:** Every network call in the extension routes through `src/core/safe-get.ts`. Any request whose method is not `GET`, or whose origin/path is not in the explicit read-only allowlist, throws before `fetch()` is invoked.
2. **100% Local-First Privacy:** Zero remote backend, zero telemetry, zero external CDN dependencies. `manifest.json` restricts `host_permissions` strictly to `https://app.langdock.com/*` (and Langdock's Azure Blob Storage host for signed file downloads).
3. **Decoupled from Host UI:** Controls live in the browser Side Panel (Chrome/Edge) or Popup (Firefox). Langdock ships continuously to production; avoiding DOM injection prevents sidebar/Tailwind updates from hiding or breaking the exporter.
4. **Adapter -> Canonical Model -> Formatters -> Packagers:** Langdock-specific tRPC payloads are isolated inside `src/adapters/langdock/`. Downstream formatters and packagers operate exclusively on normalized canonical types (`src/core/types.ts`) while always offering lossless raw JSON passthrough.
5. **Graceful Feature Detection:** Modules like **Apps**, **Meetings**, or **Chat v2** may not be rolled out to every user or workspace. Each module exposes a `probe()` preflight check that classifies status as `available`, `unavailable` (feature disabled / 403 / 404), or `schema_changed`, allowing unaffected modules to export normally.

## 2. High-Level Pipeline

```text
Side Panel / Popup UI (src/sidepanel/)
  |  chrome.runtime messages (START_EXPORT, PREFLIGHT, CANCEL)
  v
Background Service Worker (src/background/)
  |  routes to active app.langdock.com tab (and handles cross-origin blob fetches if needed)
  v
Content Script in ISOLATED World (src/content/)
  |  runs on https://app.langdock.com/* (unaffected by page CSP, sends HttpOnly cookies)
  v
ExporterRegistry (src/core/exporter-registry.ts)
  |  runs selected modules sequentially with dry-run, incremental sync, and fault isolation
  v
RequestQueue (src/core/request-queue.ts) -> safeGet (src/core/safe-get.ts)
  |  1 concurrent request, 500-1500ms jitter, Retry-After + exponential backoff, AbortSignal
  v
Langdock Adapter Modules (src/adapters/langdock/)
  |  chats-v1 | chats-v2 | canvas | attachments | projects | library | knowledge | skills | agents | workflows | prompts | meetings | apps
  v
Formatters (src/formatters/markdown.ts) + Packagers (src/packaging/zip.ts, folder.ts)
  |  Markdown (Obsidian YAML frontmatter) + Raw JSON + original binary assets
  v
Output: fflate Streaming ZIP (all browsers) OR File System Access API Folder Sync (Chromium)
```

## 3. Why `ISOLATED` World + Optional `MAIN` Observer

- `app.langdock.com` enforces a strict Content Security Policy (`script-src 'self' 'nonce-<random>' 'strict-dynamic'`), which blocks inline `<script>` injection and bookmarklets.
- MV3 content scripts executing in the default `ISOLATED` world are governed by the **extension's own CSP**, not the page's CSP, and same-origin `fetch('/api/trpc/...', { credentials: 'same-origin' })` automatically attaches `HttpOnly` session cookies.
- If a future Langdock update requires reading an ephemeral client header or observing Chat v2 payloads passively, an optional Manifest-registered `"world": "MAIN"` content script (`run_at: "document_start"`) can observe `window.fetch` responses cleanly and bridge metadata to the `ISOLATED` world via `window.postMessage` without touching inline `<script>` tags.

## 4. Entity Modules & Rollout Tiering

| Tier | Modules | Rationale |
| :--- | :--- | :--- |
| **Phase 1 (MVP)** | `chats-v1`, `chats-v2`, `canvas`, `attachments`, `projects` | Highest user pain point; covers everyday conversations, Project instructions/chats/files, Canvas documents, and uploaded/generated files. |
| **Phase 2 (Full Workspace)** | `library`, `knowledge`, `skills`, `agents`, `workflows`, `prompts`, `automations` | Captures everything the public API misses (Library folders, raw KB files, Skill `.zip` binaries, personal Agents/Workflows/Prompts). |
| **Phase 3 (Feature-Flagged)** | `meetings`, `apps`, `integrations` | Rollout varies by workspace (e.g. Apps and Meetings are often restricted to pilot groups). Auto-detected during Preflight and hidden/marked unavailable cleanly when not enabled. |

## 5. Output Directory Layout

```text
langdock-export-YYYY-MM-DD/
├── export-report.json          # Preflight statuses, counts, warnings, skipped items, app release tag
├── .langdock-export-index.json # Incremental sync checkpoints (entityKey -> updatedAt)
├── chats/
│   └── YYYY-MM-DD_<slug>_<shortId>/
│       ├── chat.md
│       ├── chat.raw.json
│       ├── canvas/
│       └── assets/
├── projects/
│   └── <project-slug>_<shortId>/
│       ├── project.raw.json
│       ├── instructions.md
│       ├── files/
│       └── chats/
├── library/
├── knowledge-bases/
├── skills/
├── agents/
├── workflows/
├── prompts/
├── meetings/
└── apps/
```

## 6. Build Transparency

Both Chrome/Edge (`dist/chrome-edge`) and Firefox (`dist/firefox`) builds default to **`minify: false`** so IT security reviewers, Chrome Web Store / Edge Add-ons reviewers, and Firefox AMO reviewers can inspect the exact shipped JavaScript without obfuscation.
