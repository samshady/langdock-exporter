# Research: AI Chat Exporter Extension Patterns

Summary of battle-tested architectural patterns across open-source AI chat exporters (`pionxzh/chatgpt-exporter`, `glebmish/claude-exporter`, `bensquire/claude-exporter`, `Laumss/loominary`, `nikolaylosev/ai-chat-exporter`, `wanda1416/ai-chat-exporter`, `OTLFrostA/gemini-exporter`, `clappingmonkey/Deplexity`, `weiykong/ChatArchive`).

---

## 1. Data Fetching Approaches Compared

| Dimension | Internal Web API (`credentials: 'same-origin'`) | Passive `MAIN`-World `fetch` Hook | DOM Scraping |
| :--- | :--- | :--- | :--- |
| **Bulk export (all chats/entities)** | Excellent (fast, paginated, headless) | Only sees visited chats | Poor (requires opening tabs + auto-scrolling) |
| **Long virtualized chats** | 100% complete | Complete if initial load observed | Truncated when off-screen turns unmount |
| **Metadata, Canvas, Files, Projects** | Full fidelity | Full fidelity for observed calls | Lossy / often missing |
| **UI / Tailwind redesign resilience** | High | High | Very low |
| **Rate-limit risk** | Medium (must pace + handle 429) | Zero | Low |
| **MV3 Store cleanliness** | Clean (narrow host permission) | Clean (`world: "MAIN"` manifest script) | Clean |

### Why Not `chrome.webRequest` or `chrome.debugger`?
- **MV3 `chrome.webRequest`** cannot read response bodies or SSE streams in Chrome/Edge.
- **`chrome.debugger`** displays Chrome's yellow "debugging this browser" banner, detaches when DevTools opens, triggers anti-bot defenses, and attracts heavy store review scrutiny.

### Gold-Standard Hybrid Pattern
1. **Primary:** Direct `GET` calls to internal read APIs from an `ISOLATED`-world content script via a clean `PlatformAdapter`.
2. **Optional Assist:** Minimal `MAIN`-world `fetch` observer (`run_at: "document_start"`) only if needed to capture dynamic headers/tRPC query shapes passively.
3. **Fallback:** Never silently degrade to lossy DOM scraping; if an API schema changes, surface an explicit diagnostic status and preserve raw JSON.

---

## 2. Bulk Export Safety & Rate-Limit Resilience

1. **Sequential Queue (`concurrency = 1`) + Jitter:** Pause 500-1500 ms with random jitter between requests so bulk exports look polite and never trip Cloudflare WAF.
2. **Global Queue Freeze on HTTP `429` / `503`:** Re-queue the failed item at the front, pause the entire queue, parse `Retry-After` (both delta-seconds and RFC 7231 HTTP-date formats), and fall back to capped exponential backoff when no header is present. Never abort a 500-chat run mid-batch after a few rate-limit pauses.
3. **Pagination Deduplication (`seenIds`):** Offset/cursor lists shift when chats update mid-run; track seen IDs and stop if a page yields zero new IDs.
4. **Fault Isolation + Export Report:** Wrap every item in `try/catch`, skip unrecoverable `403`/`404` items without aborting, and emit an `export-report.json` summarizing successes, skips, and errors.
5. **Responsive Cancellation:** Thread an `AbortSignal` through both `fetch()` and sleep timers.

---

## 3. Packaging & Incremental Sync

- **Canonical Pipeline:** `PlatformAdapter -> Canonical JSON -> Formatters (Markdown/Obsidian, Raw JSON) -> Packager`.
- **Streaming ZIP via `fflate`:** Lightweight (~8 KB), avoids `JSZip` tab OOM crashes on large media/skill archives.
- **File System Access API (`showDirectoryPicker`) on Chromium:** Writes files and `assets/` directly into a chosen local folder or Obsidian vault, storing `.langdock-export-index.json` (`id -> updatedAt`) for fast incremental updates. Falls back automatically to `fflate` ZIP download on Firefox/Safari.
- **State Persistence:** Store sync indexes in `chrome.storage.local` (with `"unlimitedStorage"` permission to avoid the default 10 MB quota crash) or IndexedDB.
- **Filename Hygiene:** Deduplicate attachment collisions (`image.png` -> `image-1.png`) and sanitize cross-OS forbidden characters (`/\:*?"<>|`).

---

## 4. Resilience Against Continuous Platform Updates

1. **Anchor UI in Side Panel / Popup:** Never depend on host sidebar DOM injection or host CSS classes.
2. **Bundle 100% of Dependencies Locally:** Zero CDN scripts.
3. **Defensive Schema Parsing:** Always keep raw JSON output alongside Markdown; render unrecognized message/tool blocks as fenced JSON instead of throwing.
4. **Built-in Preflight Diagnostics:** Provide a one-click "Test Connection" probe reporting exact per-module status so schema changes are immediately visible and isolated to a single adapter.
5. **Fixture-Based Unit Tests:** Test parsers against anonymized real JSON fixtures so regressions are caught offline.

---

## 5. Existing Ecosystem Audit (2026-12-14)

- **No public Langdock chat or workspace data exporter exists** across Chrome Web Store, Firefox Add-ons (AMO), GitHub, or GreasyFork.
- Only minor UI tweaks (e.g. collapsible projects sidebar), PII maskers, MCP/API wrappers, and an Obsidian-to-Langdock push plugin exist.
