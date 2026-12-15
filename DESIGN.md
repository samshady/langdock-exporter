# Design System: Data Exporter for Langdock

## 3-Line Art Direction Gate

1. **Philosophy & Physical Metaphor:** *Precision Archival Utility* (Operate mode, inspired by Obsidian Web Clipper, Linear, and Braun/Rams instrument restraint): a quiet 3-zone Side Panel companion that makes 1-click capture effortless while surfacing crisp, honest tabular telemetry during long bulk backups.
2. **Visual Asset Strategy:** Uniform 16px Lucide line icons (`stroke-width: 1.75`, inlined offline with `currentColor`) paired with our bespoke 4x-supersampled geometric tray-download brand mark. Zero emojis, zero bordered-box card soup, zero glowing security-theater badges.
3. **Typography & 10% Accent Rule:** Native system UI sans (`12px` strict floor; `12 / 13 / 14 / 15px` scale) + system monospace with mandatory `font-variant-numeric: tabular-nums` on every counter, percentage, countdown, and ETA. Quiet tonal neutral layers (`#FFFFFF` / `#F6F7F9` light, `#141518` / `#1C1E22` dark) divided by `1px` hairlines; one restrained cobalt accent (`#1D4ED8` light, `#60A5FA` dark, WCAG AA >= 4.5:1) reserved strictly for the primary CTA, active controls, focus rings, and progress fill.

## Surface & Color Tokens

| Token | Light Mode | Dark Mode | Purpose |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#ffffff` | `#141518` | Primary scrollable workspace |
| `--bg-chrome` | `#f6f7f9` | `#1c1e22` | Sticky header, footer bar, segmented track |
| `--bg-hover` | `rgba(15, 23, 42, 0.045)` | `rgba(248, 250, 252, 0.06)` | Row & icon-button hover tint |
| `--bg-elevated` | `#ffffff` | `#252830` | Active segmented pill, upward split menu |
| `--hairline` | `rgba(15, 23, 42, 0.09)` | `rgba(248, 250, 252, 0.10)` | `1px` section and row dividers |
| `--text-primary` | `#0f172a` | `#f1f5f9` | Primary labels, headings, item titles |
| `--text-secondary` | `#475569` | `#94a3b8` | Descriptions, metadata, collapsed summaries |
| `--accent` | `#1d4ed8` | `#3b82f6` | Primary CTA fill, active checkbox, progress fill |
| `--accent-text` | `#1d4ed8` | `#60a5fa` | Focus rings, inline text links (>=4.5:1 AA) |
| `--status-ok` | `#15803d` | `#4ade80` | Completed items, Ready badges |
| `--status-warn` | `#b45309` | `#fbbf24` | Rate-limit pause bar & countdown |
| `--status-err` | `#b91c1c` | `#f87171` | Failed items, Cancel hover |

## Layout & Narrow-Viewport Rules (320px to 420px)

- **3-Zone Frame (Side Panel, 320px to 420px):** `44px` sticky header (`?` Help & Privacy + gear Settings) + `flex: 1` scrollable single-column body (`min-width: 0`, `overflow-wrap: anywhere`) + `68px` sticky footer CTA bar (`Download as ZIP` | `Save to a folder` | `Preview item counts`) with 1-line trust footer (`Read-only & private. How it works`).
- **Two-Surface Split (Side Panel vs Full-Tab `options.html`):** Keep everyday per-run controls in the Side Panel with plain user-facing copy (zero internal jargon such as `Preflight`, `Dry-run`, `Raw JSON`, `tRPC`, or `Streaming ZIP`). Move set-once defaults (`General`), testing item caps (`Advanced`), plain-language FAQs + IT security verification (`How It Works & Privacy`), and workspace connection checks + last report (`Diagnostics`) into a dedicated `options.html` (`open_in_tab: true`) synced live via `chrome.storage.local` (`src/shared/prefs.ts`).
- **Short-Viewport Guard (`@media (max-height: 440px)`):** Unstick header and footer so workspace remains scrollable at high zoom or small popups.
- **Touch & Pointer Targets:** Primary CTA and footer split chevron `>= 44px` tall; header icon buttons `36px` desktop (`44px` on `pointer: coarse`); module list rows full-row clickable `>= 36px` (`44px` on coarse pointer).

## Motion & Accessibility Contract

- **Easing & Duration:** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, 150-200ms on transitions; never `transition: all`, never `ease-in`, never animate from `scale(0)`.
- **Tactile Press:** `transform: scale(0.97)` on `:active` (140ms `--ease-out`); hover states gated under `@media (hover: hover) and (pointer: fine)`.
- **Reduced Motion (`@media (prefers-reduced-motion: reduce)`):** Disable sliding/transform transitions and spinning indicators while keeping crisp color/opacity state feedback.
- **Keyboard & Screen Readers:** `:focus-visible` `2px solid var(--accent-text)` with `2px` offset, `role="tablist"` with `ArrowLeft`/`ArrowRight` roving `tabindex`, `Escape` closes split menu, `aria-live="polite"` for milestone announcements.
