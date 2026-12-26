# Data Exporter for Langdock

[![CI](https://github.com/samshady/langdock-exporter/actions/workflows/ci.yml/badge.svg)](https://github.com/samshady/langdock-exporter/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/samshady/langdock-exporter)](https://github.com/samshady/langdock-exporter/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Independent open-source project.** Not affiliated with, endorsed by, or officially connected to Langdock GmbH.

A **100% local-first, strictly read-only** Manifest V3 browser extension for exporting your own authorized data from [Langdock](https://app.langdock.com) (chats, Canvas documents, attachments, Projects, Library folders, Knowledge Bases, Skill ZIP bundles, Agents, Workflows, Prompts, Scheduled Tasks, Meetings, and optional Apps) into Obsidian-ready Markdown, lossless JSON, 32 MB Blob-spilling streaming ZIP archives, or direct local folder / vault sync.

<p>
  <a href="https://chromewebstore.google.com/detail/data-exporter-for-langdoc/jilpcgjecjhiicpegnnbbdlpjihbcibl"><img alt="Install for Chrome, Brave, Vivaldi, Opera, Arc" src="https://img.shields.io/chrome-web-store/v/jilpcgjecjhiicpegnnbbdlpjihbcibl?style=for-the-badge&label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white&color=1d4ed8" /></a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/data-exporter-for-langdoc/bhcjpgenclbcfiocplhobmambkndblnp"><img alt="Install for Microsoft Edge" src="https://img.shields.io/badge/Edge%20Add--ons-v1.0.1-0078D7?style=for-the-badge&logo=microsoftedge&logoColor=white" /></a>
  <a href="https://addons.mozilla.org/en-US/firefox/addon/data-exporter-for-langdock/"><img alt="Install for Firefox" src="https://img.shields.io/amo/v/data-exporter-for-langdock?style=for-the-badge&label=Firefox%20Add-ons&logo=firefox&logoColor=white&color=FF7139" /></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/thispage-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/sidepanel-light.png" />
  <img alt="Data Exporter for Langdock Side Panel" src="docs/screenshots/sidepanel-light.png" />
</picture>

## Why This Exists

Langdock's official public REST API (`api.langdock.com`) is designed for service-account workspace integrations and does not expose personal chat history, Projects, Library folders, Canvas documents, Meetings, Apps, or raw binary file downloads (Knowledge Base files and Skill ZIPs). The Compliance API is an enterprise-gated, workspace-wide eDiscovery endpoint that requires admin and works-council/DPO sign-off rather than a personal export tool.

This extension fills that gap cleanly:

- **100% local processing:** Zero external servers, zero telemetry, zero analytics. Single `host_permissions` entry (`https://app.langdock.com/*`) because attachments and Skill ZIPs download via Langdock's same-origin proxy endpoints.
- **Mathematically read-only (`GET`-only):** Every HTTP call routes through `src/core/safe-get.ts`, which blocks any non-`GET` method, any third-party host, and any mutating URL path before `fetch()` executes. Zero DOM clicking, zero mutations.
- **Respects Langdock's own permissions:** Uses your existing logged-in browser session (`credentials: "same-origin"`), so you can only export data you already have access to. No API keys required.
- **Calm, Plain-Language Side Panel + Dedicated Settings & FAQ Tab:** Slim sticky header with `?` (How It Works & Privacy) and gear (Settings), 2-segment mode switcher (**This Page** for 1-click current Chat/Project export vs **Full Backup** ordered by everyday frequency), clean category rows with `Recommended | All | None` presets, collapsed `Export options`, live progress + coarse ETA + human error triage with **Retry failed**, and an Obsidian Web Clipper-style **Split Primary CTA** (**Download as ZIP** | **Save to a folder** | **Preview item counts**). All set-once defaults, item caps, FAQs, IT security verification details, and Diagnostics live on a dedicated full-tab `options.html` page synced live via `chrome.storage.local`.
- **Built for 500-2,000+ chats without OOM or WAF bans:** Sequential `RequestQueue` with jitter, global 429 freeze honoring `Retry-After` (up to 5m backoff, live 1s countdown, never aborts mid-batch), `runId` stale-cancellation guard, 32 MB disk-backed `Blob` spilling in `fflate` ZIPs, 50 MB streaming attachment cap (`readCappedBytes`), atomic folder writes (`writable.abort()`), and per-item `chrome.storage.local` incremental sync checkpoints.
- **Unminified, auditable builds:** Both `dist/chrome-edge` and `dist/firefox` build with `minify: false` so IT security, Chrome Web Store, Edge Add-ons, and Firefox AMO reviewers can audit every line.

### What This Does Not Do

- **Never writes, edits, or deletes data in Langdock:** Every request is enforced as `GET`-only in `src/core/safe-get.ts`. Restoring Skills/Agents belongs in Langdock's native import UI or a separate opt-in CLI (see [docs/ROADMAP-RESTORE-AND-IMPORT.md](docs/ROADMAP-RESTORE-AND-IMPORT.md)).
- **Never bypasses workspace permissions:** You can only export items your own signed-in Langdock account can already view.
- **Never sends data off your device:** Zero external servers, zero telemetry, zero remote scripts (`connect-src 'self' https://app.langdock.com;`).

## Supported Data Modules (Verified Against `app.langdock.com` `v7.29.38`)

| Module | Tier | Exported Artifacts | Notes |
| :--- | :--- | :--- | :--- |
| **Chats** | Core | `chat.md` (Obsidian YAML frontmatter, collapsible reasoning/tool blocks, dynamic code fences, encoded links) + `chat.raw.json` + `canvas/*.md` + `assets/*` | Paginates all 5 buckets (`pinned`, `today`, `last7Days`, `last30Days`, `older`) via `cursor`/`nextSkip`; fast 1-click path for open `/chat/<id>` |
| **Projects** | Core | `instructions.md` + `project.raw.json` + `files/*` + nested `chats/*` | Fast 1-click path for open `/projects/<id>` |
| **Skills** | Full | Full `.zip` bundle per skill (`/api/storage/download-skill?skillId=<id>`) | Includes binary templates/images blocked by the public API |
| **Library Folders** | Full | Mirrored folder tree + raw original files (`?proxy=true`) + `_files.json` | Distinct from Knowledge Bases |
| **Agents** | Full | `instructions.md` + `agent.raw.json` per user-accessible agent | Paginated via `assistants.searchAssistantsForUser` |
| **Workflows** | Full | Full workflow canvas JSON (`nodes`, `edges`, `versions`, `integrations`, `callInterface`) + readable `.md` step overview | Combines draft + shared workflows via `workflows.getWorkflowCanvas` |
| **Prompt Library** | Full | Readable `.md` files grouped by folder + `prompts.raw.json` | Covers personal and group-shared prompts missed by workspace API keys |
| **Knowledge Bases** | Full | `kb.json` + `_files.json` + all original uploaded binary/text files under `files/*` | Paginates `knowledgeFolder.searchAttachmentsOfKnowledgeFolders` and downloads binaries via `?proxy=true` |
| **Scheduled Tasks** | Full | `automations/scheduled-tasks.json` | Personal scheduled agent prompts |
| **Meetings** | Optional | `notes.md` (enhanced notes) + `transcript.md` (speaker-labeled) + `meeting.raw.json` | Auto-skipped if `"meetings"` is not in `auth.getUserProductAccess` |
| **Apps** | Optional | `apps/apps.json` | Auto-skipped if `"apps"` is not rolled out to your account |

## Installation

### Browser Stores (Recommended)

- **Chrome, Brave, Vivaldi, Opera, Arc:** [Install from the Chrome Web Store](https://chromewebstore.google.com/detail/data-exporter-for-langdoc/jilpcgjecjhiicpegnnbbdlpjihbcibl)
- **Microsoft Edge:** [Install from Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/data-exporter-for-langdoc/bhcjpgenclbcfiocplhobmambkndblnp)
- **Firefox:** [Install from Firefox Add-ons (AMO)](https://addons.mozilla.org/en-US/firefox/addon/data-exporter-for-langdock/)

### Build From Source (Local / Unpacked)

```bash
npm install
npm run typecheck      # Strict TypeScript check (0 errors)
npm test               # 31 Vitest unit tests (safety guard, queue, ZIP spill, adapters, folder export)
npm run build          # Builds unminified dist/chrome-edge and dist/firefox
npm run package        # Validates manifests and writes store-ready ZIPs + AMO source.zip into dist/packages/
```

### Load in Your Browser

- **Brave:** Open `brave://extensions`, enable **Developer mode**, click **Load unpacked**, and select `dist/chrome-edge`.
- **Chrome / Edge:** Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and select `dist/chrome-edge`.
- **Firefox:** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select `dist/firefox/manifest.json`.

### Quick Usage

1. Open your logged-in `https://app.langdock.com` tab and click the **Langdock Exporter** toolbar icon to open the Side Panel.
2. For a single item: stay on **This Page** while viewing any chat or project and click **Export this chat (ZIP)** (or open the upward split menu to pick **Save to a folder** or **Preview item counts**).
3. For full backups: switch to **Full Backup**, pick categories (`Recommended`, `All`, or individual rows), optionally expand **Export options** for Date range or **Only export new or changed items**, and click the footer CTA.
4. Click `?` or **How it works** for plain-English FAQs and IT verification details, or click the gear icon for **General**, **Advanced** (item limits), and **Diagnostics** (connection check and last export report).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) - Technical architecture, streaming Port protocol, and safety invariants
- [docs/ROADMAP-RESTORE-AND-IMPORT.md](docs/ROADMAP-RESTORE-AND-IMPORT.md) - Restore & re-import feasibility by category (keeping the browser extension strictly read-only)
- [PRIVACY.md](PRIVACY.md) - Zero-collection local-only privacy policy
- [SECURITY.md](SECURITY.md) - Security model and private vulnerability reporting
- [CONTRIBUTING.md](CONTRIBUTING.md) - Local dev setup and non-negotiable read-only invariants
- [SOURCE-BUILD.md](SOURCE-BUILD.md) - Reproducible build instructions for store and IT reviewers
- [CHANGELOG.md](CHANGELOG.md) - Release history

## License

MIT
