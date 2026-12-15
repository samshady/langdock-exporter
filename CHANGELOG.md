# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `SHA256SUMS.txt` checksum generation in `scripts/package.mjs`.
- `SECURITY.md`, `CONTRIBUTING.md`, structured YAML issue forms (including `langdock-breakage.yml` with privacy redaction check), `.github/release.yml`, monthly grouped `.github/dependabot.yml` with 7-day cooldown, `.editorconfig`, `.gitattributes`, `.nvmrc`, and `store/assets/social-preview-1280x640.png`.
- Bilingual German (`de`) store listing copy in `store/STORE-LISTING.md` and restore feasibility roadmap in `docs/ROADMAP-RESTORE-AND-IMPORT.md`.

### Changed
- Hardened GitHub Actions CI with `permissions: contents: read`, `persist-credentials: false`, PR `concurrency` cancel-in-progress, SHA-pinned actions, and pinned `web-ext@10.10.0` AMO linting.

## [1.0.0] - 2026-12-15

### Added
- Full-fidelity read-only adapters for all 11 Langdock categories (`app.langdock.com` `v7.29.36` and `v7.29.38`): Chats (Canvas + attachments), Projects (folder + direct attachments + paginated project chats), Library files, Prompt library (folder-grouped Markdown + JSON), Agents, Skills (complete `.zip` bundles), Workflows (full node/edge `getWorkflowCanvas` graphs + Markdown step overviews), Knowledge bases (all uploaded files via `searchAttachmentsOfKnowledgeFolders`), Scheduled tasks, Meetings (enhanced notes + speaker transcripts), and feature-flagged Apps.
- Calm plain-language Side Panel + full-tab `options.html` (`General`, `Advanced`, `How It Works & Privacy`, `Diagnostics`) synced live via `chrome.storage.local`.
- Reproducible release packager (`npm run package`) + `SOURCE-BUILD.md` generating validated `chrome-edge.zip`, `firefox.zip`, and AMO `source.zip`.
- Store submission kit (`store/STORE-LISTING.md`) and sanitized visual assets (`store/assets/`).
- Expanded unit test suite (`31/31` passing across 6 suites).

### Fixed
- Tightened `src/core/safe-get.ts` to an exact read-only storage route allowlist (`/api/storage/attachment/<id>/<filename>` + `/api/storage/download-skill`) so user filenames containing action words like `archive` or `update` never false-trigger the read-only guard.
- Detected Brave (`navigator.brave`) for **Save to a folder** to show `brave://flags/#file-system-access-api` guidance instead of a generic browser warning.
- Tightened manifest `description` to 127 chars (under the 132-char store cap) and wired Firefox `browser.sidebarAction.open()` on toolbar click so bulk exports persist in the sidebar.

## [0.2.0] - 2026-12-15

### Added
- Streaming 32 MB Blob-spilling `fflate` ZIP builder with UNIX UTF-8 flag (`os = 3`), 50 MB `readCappedBytes` OOM guard, hardened sequential `RequestQueue` with `Retry-After` global pause and `runId` cancellation, atomic File System Access writes, and per-item incremental sync checkpoints.
- Redesigned 3-zone Side Panel UX (`DESIGN.md`) with offline Lucide icons and Split Primary CTA.

## [0.1.0] - 2026-12-14

### Added
- Initial MV3 scaffold, `safeGet` hard `GET`-only guard, `RequestQueue`, `ExporterRegistry`, Markdown formatter, dual Chrome/Edge and Firefox manifests, research archive, and initial unit tests.

[Unreleased]: https://github.com/samshady/langdock-exporter/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/samshady/langdock-exporter/releases/tag/v1.0.0
