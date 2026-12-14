# Data Exporter for Langdock

> **Independent open-source project.** Not affiliated with, endorsed by, or officially connected to Langdock GmbH.

A **100% local-first, strictly read-only** Manifest V3 browser extension for exporting your own authorized data from [Langdock](https://app.langdock.com) (chats, Canvas documents, attachments, Projects, Library folders, Knowledge Base files, Skill ZIP bundles, Agents, Workflows, Prompts, Meetings, and optional Apps) into Obsidian-ready Markdown, lossless JSON, streaming ZIP archives, or a direct local folder.

## Why This Exists

Langdock's official public REST API (`api.langdock.com`) is designed around workspace/service-account integrations and intentionally does not expose personal chat history, Projects, Library folders, Canvas documents, Meetings, Apps, or binary file downloads (Knowledge Base files and Skill ZIPs). The Compliance API is an enterprise-gated, workspace-wide eDiscovery endpoint that requires admin and works-council/DPO sign-off rather than a per-user self-export button.

This extension fills that gap for individual users and authorized internal backups:

- **100% local processing:** Zero external servers, zero telemetry, zero analytics. Data goes directly from your browser session to your disk.
- **Mathematically read-only (`GET`-only):** Every request passes through a single `safeGet()` guard that rejects any non-`GET` HTTP method and any URL outside an explicit read-only allowlist. No DOM clicking, no mutations, no risk of accidental deletion.
- **Respects Langdock's own permissions:** Runs inside your logged-in browser session (`credentials: "same-origin"`), so you can only export data you already have access to. No API keys required.
- **Resilient to UI redesigns:** Uses the browser Side Panel / Popup (never injects brittle buttons into Langdock's React tree) and fetches structured JSON from internal read endpoints rather than scraping virtualized DOM nodes.
- **Cloudflare-safe:** Sequential request queue (`concurrency: 1`) with polite jitter, strict `Retry-After` handling, capped exponential backoff, per-item fault isolation, and instant Cancel support.
- **Modular & feature-flagged:** Every entity type (including **Projects** and workspace-gated features like **Apps** and **Meetings**) is an independent module that auto-detects availability and skips cleanly if disabled in your workspace.

## Target Export Scope

| Category | Formats | Notes |
| :--- | :--- | :--- |
| **Chats (v1 & v2)** | Markdown (YAML frontmatter) + Raw JSON | Preserves branching, timestamps, model info, collapsible thinking/tool blocks |
| **Canvas / Documents** | Markdown + version JSON | Extracted alongside parent chats |
| **Attachments & Generated Files** | Original binaries (`assets/`) | Relative Markdown links rewritten; filenames deduplicated |
| **Projects** | Nested folders (`instructions.md`, files, child chats) | First-class module |
| **Library Folders & Recent Files** | Mirrored directory tree + original files | Distinct from Knowledge Bases |
| **Knowledge Bases** | Original files + metadata JSON | Solves public API's metadata-only limit |
| **Skills** | Full `.zip` bundles + extracted `SKILL.md` | Includes binary assets blocked by the public API |
| **Agents & Workflows** | Config/Graph JSON + readable Markdown | Draft + published metadata |
| **Prompts & Scheduled Tasks** | Markdown + JSON | User-accessible prompt library and automations |
| **Meetings** | Markdown notes + transcripts | Auto-skipped if disabled or hidden by workspace policy |
| **Apps & Custom Integrations** | JSON / source bundles | Optional / feature-flagged (auto-skipped if not rolled out in workspace) |

## Project Status

**Current stage: Phase 0 / Architecture & Core Scaffold.**

The core safety engine (`safeGet`, `RequestQueue`, modular `ExporterRegistry`, Markdown/Obsidian formatter, `fflate` streaming ZIP packager, File System Access API folder writer, MV3 manifests for Chrome/Edge and Firefox, and Side Panel shell) is scaffolded and covered by unit tests. Live Langdock tRPC endpoint wiring is intentionally stubbed pending **Phase 0 read-only DevTools verification** (see [docs/PHASE-0-DEVTOOLS-CAPTURE-GUIDE.md](docs/PHASE-0-DEVTOOLS-CAPTURE-GUIDE.md)).

## Documentation & Research

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) - Technical design, module boundaries, safety guard, and resilience patterns
- [docs/TESTING-WITHOUT-TEST-WORKSPACE.md](docs/TESTING-WITHOUT-TEST-WORKSPACE.md) - How to develop and test safely on a real account without a dedicated test user or sandbox tenant
- [docs/PHASE-0-DEVTOOLS-CAPTURE-GUIDE.md](docs/PHASE-0-DEVTOOLS-CAPTURE-GUIDE.md) - Step-by-step read-only DevTools checklist to capture real tRPC/storage shapes
- [docs/RESEARCH-LANGDOCK-SURFACE.md](docs/RESEARCH-LANGDOCK-SURFACE.md) - Audit of Langdock's public OpenAPI, Compliance API, native UI exports, ToS, and web stack
- [docs/RESEARCH-EXPORTER-PATTERNS.md](docs/RESEARCH-EXPORTER-PATTERNS.md) - Architectural patterns from leading open-source AI chat exporters
- [docs/RESEARCH-DISTRIBUTION-AND-COMPLIANCE.md](docs/RESEARCH-DISTRIBUTION-AND-COMPLIANCE.md) - Chrome Web Store, Edge Add-ons, Firefox AMO, enterprise IT/Intune policies, and GDPR/EU Data Act analysis

## Development Quickstart

```bash
npm install
npm run typecheck
npm test
npm run build          # Builds both dist/chrome-edge and dist/firefox (unminified for auditability)
```

### Loading Locally (Unpacked)

- **Chrome / Edge / Brave:** Open `chrome://extensions` (or `edge://extensions`), enable Developer Mode, click **Load unpacked**, and select `dist/chrome-edge`.
- **Firefox:** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select `dist/firefox/manifest.json`.

## License

MIT (pending final selection before public release).
