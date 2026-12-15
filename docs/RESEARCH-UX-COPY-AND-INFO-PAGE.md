# Browser Extension UX Copy & Settings/Help Architecture Research
**Prepared for:** Data Exporter for Langdock (Side Panel + Full-Tab Settings & Help/FAQ Page)  
**Target Audience:** Dual audience (everyday non-technical company colleagues + technical power users & IT/security reviewers)

---

## Executive Summary

Top consumer and enterprise browser extensions (Obsidian Web Clipper, 1Password, Bitwarden, Raindrop.io, Readwise Reader, Grammarly, Loom, Notion Web Clipper) solve the "too technical / too many settings in the daily panel" problem with two complementary disciplines:

1. **Strict surface separation (Progressive Disclosure):** The narrow popup or Side Panel stays focused on the 1-click daily job. Every "set once, forget it" default, developer cap, privacy explanation, and diagnostic tool moves to a full-tab `options.html` (`options_ui` with `open_in_tab: true`), reached via quiet header icons (gear + `?`) or a subtle footer link with singleton-tab reuse.
2. **Outcome-oriented plain language (De-jargoning):** Technical implementation nouns (`GET`, `lossless raw JSON`, `API payload`, `Streaming ZIP`, `flat memory`, `Preflight`, `Dry-run`, `Data modules`, `Incremental checkpoints`) are translated into what happens for the user ("Read-only", "Also save backup data files", "Download as ZIP", "Preview counts only", "Only new or changed items"). Technical precision is not deleted; it is preserved inside the **How It Works & Privacy / FAQ** and **Diagnostics** sections of `options.html`, where power users and IT reviewers actually look for it.

---

## 1. Plain-Language UX Copy & Labeling

### 1.1 Authoritative UX Writing Rules from Browser Makers & Research

| Source | Core Principle | Direct Implication for Extensions |
|---|---|---|
| **Firefox Acorn Design System** ([UX Writing Heuristics](https://acorn.firefox.com/), [Browser Settings Pattern](https://acorn.firefox.com/latest/desktop/patterns/browser-settings-txAMsYCR)) | "Write the way people talk. No technical jargon or browser-speak. Just plain language that's easy to understand, even if you're not tech-savvy." Put descriptive helper text **below** the label only for features an average user may struggle to understand. | Never put protocol or engineering terms (`GET`, `tRPC`, `payload`, `flat memory`, `preflight`) in everyday labels. Use short plain labels first, with optional 1-line helper subtitles only where needed. |
| **Nielsen Norman Group** ([Progressive Disclosure](https://www.nngroup.com/articles/progressive-disclosure/), [Checkboxes vs. Radio Buttons](https://www.nngroup.com/articles/checkboxes-vs-radio-buttons/), [Tooltip Guidelines](https://www.nngroup.com/articles/tooltip-guidelines/)) | Defer advanced or rarely used features to a secondary screen (30% to 50% faster initial task completion while preserving expert discoverability). Write positive, active checkbox labels so users immediately know what happens when checked and unchecked. Keep tooltips brief and non-redundant; never hide essential instructions inside tooltips. | Keep the daily Side Panel to core choices only. Avoid parenthetical qualifiers on every row; use tooltips strictly for unlabeled icon buttons (gear, `?`, refresh) or concise secondary clarification. |
| **IBM Carbon Design System** ([Tooltip Guidelines](https://www.carbondesignsystem.com/building-blocks/core/components/tooltip/guidelines)) | Icon-only buttons should have 1-to-2-word tooltips (`Settings`, `Help & FAQ`). Never put interactive links or long explanations inside hover tooltips; use a disclosure or dedicated page instead. | Use crisp tooltips on header icons, and route multi-sentence explanations (privacy, CSP, permissions, rate limits) to `options.html#help` rather than giant hover tooltips. |
| **GOV.UK Design System** ([Form Labels & Hints](https://design-system.service.gov.uk/components/textarea/)) | Labels must be short, direct, written in sentence case, without trailing colons. Keep hint text concrete and plain, separate from the label itself. | Clean sentence-case labels without parenthetical clutter (`Chats`, `Projects`, `Prompt library`) beat verbose technical labels (`Prompt Library (Markdown & JSON)`). |
| **Obsidian Web Clipper** ([obsidian.md/clipper](https://obsidian.md/clipper), [DeepWiki Popup UI](https://deepwiki.com/obsidianmd/obsidian-clipper/3.1-popup-interface)) | Translates local-first architecture into human promises: *"Stay private. All your clipped content is stored locally..."* and *"No lock-in. Your clips are saved to durable Markdown files."* Hides variable/schema inspection (`#show-variables`) behind a quiet header icon and filters out noisy system variables (`{{contentHtml}}`, `{{fullHtml}}`). | Lead with human benefit ("Files stay on your computer", "Readable documents") rather than implementation details ("local-only GET", "lossless raw JSON"). |

### 1.2 Translating Technical Concepts into Calm, Scannable Human Language

Top workplace and consumer extensions follow a clear translation pattern: **describe the user-visible outcome in the daily panel, and put the technical mechanism in the Help/FAQ tab.**

| Technical Concept | Developer / Jargon Phrasing (Avoid in Daily Panel) | Calm Plain-Language Pattern (Daily Panel) | Where the Technical Detail Lives (`options.html`) |
|---|---|---|---|
| **HTTP `GET` / Read-only** | `Local only (GET).` | `Read-only & private. Never edits your Langdock data.` | **Privacy & Security FAQ:** Explains strict `GET`-only requests, zero `POST`/`PUT`/`DELETE`, and enforced `safeGet` guard. |
| **Local-only storage / zero telemetry** | `100% client-side, zero external servers, CSP connect-src restricted` | `Saves directly to your computer. Nothing leaves your browser.` | **Privacy & Security FAQ:** Explains `chrome.storage.local`, zero analytics, and browser-enforced CSP (`connect-src 'self' https://app.langdock.com`). |
| **Incremental sync & checkpoints** | `Incremental sync` / `0 synced` / `Stored incremental checkpoints` / `Reset history` | `Only export new or changed items` / `Export history` / `Clear saved history` | **General -> Export History:** Explains how local item IDs and timestamps skip already-exported chats, with count + "Clear export history" button. |
| **Lossless raw JSON** | `Include lossless raw JSON` ("Preserves complete API payload alongside Markdown") | `Also include original data files (.json)` ("Useful for developers or future imports") | **General -> Output Format:** Default setting (Markdown readable files vs. also bundling `.raw.json` backups). |
| **Streaming ZIP / flat memory** | `Streaming ZIP` ("Single .zip archive, flat memory") | `Download as ZIP` ("One .zip file saved to Downloads") | **How It Works FAQ:** Notes that large backups stream directly so the browser stays responsive even with thousands of chats. |
| **File System Access Folder sync** | `Save to Folder` ("Sync directly to local folder or vault") | `Save to a folder` ("Update a folder on your computer directly") | **General / FAQ:** Explains Chrome/Edge folder picker support and why Firefox uses ZIP download. |
| **Dry-run preview** | `Dry-run Preview` ("Count items only, zero downloads") | `Preview item counts` ("Check what will export without downloading files") | **How It Works / Advanced:** Notes that preview reads counts only and does not update export history. |
| **Rate limiting (HTTP 429)** | `Paused for rate limit. Resuming in 12s` / `Rate limited by site (wait a minute, then retry failed)` | `Langdock asked us to slow down. Continuing in 12s...` / `Langdock temporarily paused requests. Wait a moment, then try again.` | **Diagnostics / FAQ:** Explains automatic throttling and polite backoff so normal Langdock usage is never disrupted. |
| **Preflight / Connection probe** | `Test connection (Preflight)` | `Check connection` (or run automatically on open and place detailed probe table in Diagnostics) | **Diagnostics:** Shows per-category availability (`Ready` / `Not enabled in workspace` / `Unavailable`) and HTTP status codes for IT debugging. |
| **Max items cap (`0 = all`)** | `Cap per module (0 = all)` | Move out of daily panel completely -> **Advanced:** `Limit items per category` ("Leave blank for no limit. Useful for testing small exports.") | **Advanced:** Power-user testing control. |
| **Permissions & auth session** | `Switch to an authenticated Langdock tab` | `Open Langdock and sign in to get started.` | **Privacy & Security FAQ:** Explains why the extension only requests access to `app.langdock.com` and uses your existing browser sign-in without asking for passwords or API keys. |

### 1.3 Naming and Ordering Checklist Items & Categories

How best-in-class tools (Obsidian Web Clipper, Raindrop.io, 1Password, Notion, Google Takeout) structure multi-select checklists:

1. **Frequency-first ordering (with sensible defaults pre-checked):**
   - Put the 2 to 3 items 80% of people want at the very top and pre-selected by default (**Chats**, **Projects**).
   - Follow with common workspace assets in everyday order (**Library files**, **Prompts**, **Agents**, **Skills**, **Workflows**, **Knowledge bases**, **Scheduled tasks**).
   - Place optional / workspace-flagged features at the bottom (**Meetings**, **Apps**), visually separated or collapsed under a quiet `"More workspace items"` disclosure if not enabled in the user's account.
2. **Eliminate repetitive parenthetical suffixes on every row:**
   - Currently, 10 of 11 rows in `LANGDOCK_MODULES` repeat the pattern `Name (Technical Sub-contents)` (e.g., `Skills (Full ZIP Bundles)`, `Workflows (Full Graphs)`, `Prompt Library (Markdown & JSON)`, `Knowledge Bases (Details & Metadata)`).
   - Scanning 11 parenthetical explanations in a 320px-to-400px Side Panel creates visual noise and wraps lines awkwardly.
   - **Better pattern:** Use a clean 1-to-2-word noun matching Langdock's own sidebar navigation (`Chats`, `Projects`, `Library files`, `Agents`, `Prompt library`, `Skills`, `Workflows`, `Knowledge bases`, `Scheduled tasks`, `Meetings`, `Apps`).
   - Add a **short, plain subtitle only when a row's scope would otherwise surprise someone** (for example, `Chats` -> subtle `Includes Canvas docs & attachments`, or `Projects` -> `Instructions, files & project chats`), OR surface concise descriptions on hover/focus (`title` / subtle `?`) and list the complete "What gets exported for each category?" table in `options.html#help`.
3. **Avoid code-architecture nouns ("Data modules", "Core"):**
   - Colleagues think in *"What to include"* (or *"Choose what to back up"*), not *"Data modules"*.
   - Replace quick-select presets `Core | All | None` with `Recommended | All | None` (or `Chats & Projects | All | Clear`).
   - Replace button copy `Export 2 Modules (ZIP)` with `Back up 2 categories (ZIP)` or `Back up Chats & Projects` (when 1 to 2 items are selected, naming them or saying `2 selected` feels much more natural than `2 Modules`).

---

## 2. Everyday Panel vs. Full-Tab Settings / Help / FAQ Page (`options.html`)

### 2.1 Official Browser Architecture & Best Practices

- **Chrome Developers (`chrome.sidePanel` & `options_ui`):**
  - [Chrome Web Store Best Practices](https://developer.chrome.com/docs/webstore/best-practices) explicitly states: *"A side panel should help users accomplish tasks with as little distraction as possible."*
  - [Chrome Options Page Docs](https://developer.chrome.com/docs/extensions/develop/ui/options-page) differentiates **embedded options** (`open_in_tab: false`, cramped inside `chrome://extensions` with sizing limits and no Tabs API) from **full-page tab options** (`options_ui: { page: "options.html", open_in_tab: true }` or `"options_page": "options.html"`).
  - For extensions with multi-section settings, privacy/FAQ docs, and diagnostics, **full-tab `options.html` (`open_in_tab: true`) is the standard pattern** used by Obsidian Web Clipper (`src/settings.html`), 1Password, Raindrop.io, and uBlock Origin.
  - Note on Firefox + Chrome manifest compatibility: declaring `"options_ui": { "page": "options.html", "open_in_tab": true }` works cleanly across Chrome, Edge, and Firefox MV3 (and automatically adds the native right-click toolbar icon -> **Options / Preferences** entry point noted in [Firefox Extension Workshop](https://extensionworkshop.com/documentation/develop/user-experience-best-practices/)).
- **Singleton-Tab Reuse + Deep-Linking Pattern:**
  - `chrome.runtime.openOptionsPage()` automatically focuses an existing options tab if one is already open, preventing duplicate tabs ([Chrome `chrome.runtime` API](https://developer.chrome.com/docs/extensions/mv2/reference/runtime)).
  - However, `openOptionsPage()` does not accept a URL hash or query parameter (such as `#help` or `#diagnostics`).
  - **Best practice for deep-linking from the Side Panel** (used by Obsidian Web Clipper via URL parameters in `src/managers/settings-section-ui.ts` and `src/utils/routing.ts`, documented in [DeepWiki Settings Interface](https://deepwiki.com/obsidianmd/obsidian-clipper/3.2-settings-interface)):
    Write a small `openOptionsSection(section: "general" | "advanced" | "help" | "diagnostics")` helper in the Side Panel / background worker:
    1. Build target URL: `chrome.runtime.getURL(\`options.html#\${section}\`)`.
    2. Query existing tabs matching `chrome.runtime.getURL("options.html") + "*"` via `chrome.tabs.query(...)` (note: matching an extension's own `chrome-extension://` URL works cleanly without needing extra `tabs` permission if queried by exact extension URL or handled cleanly with fallback to `chrome.tabs.create`). *Tip:* Verify whether `chrome.tabs.query({ url: ... })` works without `"tabs"` permission for your own extension pages (in Chrome MV3, an extension can always read URLs of its own extension tabs!), then `chrome.tabs.update(existing.id, { active: true, url: targetUrl })` + `chrome.windows.update(existing.windowId, { focused: true })`, or `chrome.tabs.create({ url: targetUrl })` if none exists.
    3. Inside `options.html`, listen to both initial `location.hash` and `hashchange` so clicking `?` while `options.html` is already open switches straight to the **How It Works & Privacy** section without reloading or spawning a second tab!

### 2.2 What Stays in the Daily Side Panel vs. Moves to `options.html`

Following the **Firefox Acorn "in-context vs. settings" rule** ([Acorn Browser Settings](https://acorn.firefox.com/latest/desktop/patterns/browser-settings-txAMsYCR): keep a control in-context only when the user adjusts it right before the action; move "set it and forget it" defaults and complex configuration to Settings):

| Control / Info | Daily Side Panel (Keep Lean!) | Full-Tab `options.html` (Deep, Calm, Inspectable) | Rationale |
|---|---|---|---|
| **Mode switch:** This Page / Full Backup | **Keep** | Not needed | Core daily decision. |
| **Current page status & 1-click export** | **Keep** (plain title + clean status, no UUID or appRelease hash) | Not needed | Primary 80% happy path. |
| **Category checklist (Chats, Projects, ...)** | **Keep** (clean names, frequency-ordered, Recommended/All/None) | **Explain** what each category includes in a clear FAQ table | Users choose what to back up per run. |
| **Date range filter** (All time / 7d / 30d / 90d) | **Keep** inside collapsed `Export options` disclosure | **Set default** in General | Commonly tweaked per export run. |
| **Only new or changed items toggle** | **Keep** inside collapsed `Export options` disclosure (plain wording) | **Set default + view/clear history** in General | Users may want a full re-export occasionally, while resetting history is rare. |
| **Primary CTA + Save method menu** (ZIP / Folder / Preview counts) | **Keep** (sticky footer, plain labels) | **Set default delivery method** in General | Direct action trigger. |
| **Active progress, coarse ETA, plain error summary + Retry** | **Keep** (appears only while running / after run) | **Full last-run report & copyable debug log** in Diagnostics | Immediate feedback without cluttering idle state. |
| **Short trust reassurance line** | **Keep** (1 short plain sentence + link to Privacy/Help) | **Full Privacy, Read-Only & Security Verification guide** | Builds immediate trust for cautious colleagues. |
| **Output format: Include original `.json` data files** | **Move out** (remove duplicated checkboxes from both tabs!) | **Move to General -> Output format** | Classic "set once, forget it" preference. Everyday users never want to decide about JSON twice. |
| **Item limit / Cap per module (`0 = all`)** | **Move out** | **Move to Advanced** | Pure testing/power-user control; confuses everyday colleagues. |
| **Reset export history / synced count badge (`0 synced`)** | **Move out** of header & daily panel (show unchanged count only in export summary) | **Move to General -> Export History** | `0 synced` in the top bar looks like a cloud sync indicator and adds visual noise. |
| **Manual Preflight (`Test connection`) button** | **Move out** of header (run lightweight detection automatically) | **Move to Diagnostics -> Connection Check** | Users shouldn't wonder what "Preflight" does; IT/power users can run a full category-by-category probe in Diagnostics. |
| **Raw JSON technical details `<pre>` & `Copy debug JSON`** | **Collapse or replace** with quiet `Open diagnostics` link when errors occur | **Move to Diagnostics -> Last Export Log** | Keeps narrow panel clean while preserving 1-click debug export for troubleshooting. |
| **How It Works, Permissions, CSP, IT/Compliance FAQ** | **Link only** (`?` icon in header + `How it works` in footer) | **Dedicated "How It Works & Privacy" tab** | Gives IT/security reviewers full transparency without scaring everyday staff. |

### 2.3 How Top Extensions Structure `options.html`

Obsidian Web Clipper (`src/settings.html`), Firefox `about:settings`, 1Password, and Bitwarden all converge on a **clean 2-column desktop layout**:
- **Fixed Left Sidebar (~220px to 240px)** with 4 clear, plain-language navigation items (collapsing to top tabs below 768px, per [NN/g Menu-Design Checklist](https://www.nngroup.com/articles/menu-design/): show navigation visibly on desktop, never hide behind a hamburger on wide screens).
- **Centered Readable Content Column (max-width ~720px)** using subtle cards/sections with auto-save (`chrome.storage.local`) and a brief quiet `"Saved"` indicator (no clumsy "Save Changes" button required, matching Obsidian Web Clipper's `initializeAutoSave` and Firefox Settings).

**Recommended 4-Section IA for Langdock Exporter `options.html`:**

1. **General (Export Defaults)**
   - *Default save method:* Radio group (`Download as ZIP` / `Save to a folder` / `Preview item counts`) with a brief note if the browser does not support folder sync.
   - *File format:* Checkbox `Also include original data files (.json)` with clear 1-line subtitle: *"Saves readable Markdown documents plus raw backup data for developers or future migrations."*
   - *Repeat exports:* Checkbox `Only export new or changed items by default` + quiet **Export history** card showing *"X items remembered on this computer"* and a secondary button `Clear export history`.
   - *Default date range:* Dropdown (`All time`, `Last 7 days`, `Last 30 days`, `Last 90 days`).
2. **Advanced**
   - Clear banner/note: *"Most people do not need to change these settings."*
   - *Test cap:* `Limit items per category` (optional number input, empty = no limit, helper text: *"Useful when testing a small backup before exporting everything."*).
   - *Request pacing / safety info:* Read-only or carefully bounded note on polite pacing and 50 MB per-attachment safety limit.
   - *Reset all settings:* Secondary button to restore defaults.
3. **How It Works & Privacy (FAQ)**
   - **Plain-language quick answers (for everyday colleagues):**
     - *Does this change or delete anything in Langdock?* -> **No.** Strictly read-only.
     - *Where do my files go?* -> Straight to your computer. No external servers, no cloud uploads, no tracking.
     - *What gets saved for each category?* -> Clean scannable table mapping `Chats`, `Projects`, `Library files`, `Agents`, `Prompt library`, `Skills`, `Workflows`, `Knowledge bases`, `Scheduled tasks`, `Meetings`, `Apps` to what files appear in your ZIP/folder.
     - *Why did my export pause for a few seconds?* -> Explains polite pacing when Langdock asks to slow down.
   - **Technical & IT Security Verification (collapsible `<details>` or clear subsection for IT/security reviewers):**
     - Exact permissions requested (`sidePanel`, `storage`, `unlimitedStorage`, `downloads`, host access limited strictly to `https://app.langdock.com/*`).
     - Browser-enforced Content Security Policy (`connect-src 'self' https://app.langdock.com;`).
     - Read-only `GET`-only network architecture and independent open-source disclaimer (aligned with `PRIVACY.md`).
4. **Diagnostics & Troubleshooting**
   - **Workspace Connection Check:** Interactive `Run connection check` button (the old "Preflight"!) showing a clean table of every Langdock category (`Chats`, `Projects`, `Skills`, etc.) with status (`Ready`, `Not enabled in workspace`, `Unavailable`) and expandable technical detail / HTTP status.
   - **Environment Info:** Extension version, browser type, detected Langdock tab status.
   - **Last Export Report:** Summary of the most recent run + `Copy diagnostic report` (redacted/safe JSON for bug reports) + `Download error report`.

### 2.4 Triggering Settings & Help from the Narrow Side Panel Without Clutter

How top extensions (Obsidian Web Clipper, 1Password, Raindrop.io, Grammarly) keep the narrow 320px-to-400px header calm while making Settings and Help effortless to discover:

- **Slim 44px Header (Right side):** Exactly **two** quiet icon buttons (32px to 36px hit target, subtle hover fill, 1-to-2-word `title` and `aria-label`):
  1. **`?` (HelpCircle icon):** `title="Help & Privacy"`, opens `options.html#help` (singleton tab).
  2. **Gear (`Settings` icon):** `title="Settings"`, opens `options.html#general` (singleton tab).
  - *Remove* `0 synced` pill and the manual `Preflight` refresh button from the header! That reduces header clutter from noisy status+jargon to two universally recognized icons.
- **Sticky Footer Trust Line:**
  - Keep 1 calm line below the primary CTA: `[Lock icon] Read-only & private. Saves to your device. · How it works` where `How it works` is a subtle inline link opening `options.html#help`.
- **Contextual Link on Errors Only:**
  - If an export encounters errors or connection fails, show a quiet `Open diagnostics` link next to `Retry failed`, jumping straight to `options.html#diagnostics`.

---

## 3. Concrete Before -> After Recommendations for Langdock Data Exporter

### 3.1 Side Panel Copy Table (Exact Current Strings -> Recommended Replacement)

| Location | Current Copy (Before) | Recommended Copy (After) | Why This Is Better |
|---|---|---|---|
| **Header badge** | `0 synced` (`title="Items tracked for incremental sync"`) | *(Remove from header; show in `options.html#general` under Export history)* | Eliminates "synced to what cloud?" confusion and cleans up the header. |
| **Header tools** | `[Refresh] Test connection (Preflight)` | `[?] Help & Privacy` + `[Gear] Settings` | Universal icons; moves Preflight to `options.html#diagnostics`. |
| **Mode tabs** | `This Page` / `Bulk Backup` | `This Page` / `Full Backup` | "Full Backup" is warmer and more familiar than "Bulk Backup". |
| **Not-on-Langdock state** | `Not on Langdock` / `"Switch to an authenticated Langdock tab to export chats, projects, or files."` | `Open Langdock to start` / `"Switch to a Langdock tab you're signed into, then export from here."` | Removes "authenticated" jargon; action-oriented. |
| **Detected chat subtitle** | `Chat a1b2c3d4 · v2026...` or `Ready for instant 1-click Markdown + JSON export.` | `Ready to save this chat with Canvas docs and attachments.` | Removes raw UUID prefix, build hash, and upfront JSON jargon. |
| **Refresh tab fallback** | `Refresh Langdock tab` / `"Reload app.langdock.com once after updating the extension to connect."` | `Reload your Langdock tab` / `"Refresh the Langdock page once so the extension can connect."` | Friendlier, removes raw domain string. |
| **Section heading & presets** | `Data modules` + `Core \| All \| None` | `Choose what to back up` + `Recommended \| All \| None` | Replaces engineering term "Data modules" and vague "Core". |
| **Module row 1** | `Chats (Conversations, Canvas & Attachments)` | `Chats` *(optional subtle subtitle: `Messages, Canvas & files`)* | Clean scannable name; drops redundant parenthetical. |
| **Module row 2** | `Projects (Instructions, Files & Chats)` | `Projects` *(optional subtle subtitle: `Instructions, files & chats`)* | Concise, matches Langdock's own UI. |
| **Module rows 3 to 9** | `Skills (Full ZIP Bundles)`<br>`Library Folders (Raw Files)`<br>`Agents (Instructions & Config)`<br>`Workflows (Full Graphs)`<br>`Prompt Library (Markdown & JSON)`<br>`Knowledge Bases (Details & Metadata)`<br>`Scheduled Tasks` | `Library files`<br>`Prompt library`<br>`Agents`<br>`Skills`<br>`Workflows`<br>`Knowledge bases`<br>`Scheduled tasks` | Frequency-ordered; zero parenthetical format jargon; detailed contents explained in `options.html#help`. |
| **Optional rows 10 to 11** | `Meetings (Notes & Transcripts)` + `Optional`<br>`Apps (Pilot / Optional)` + `Optional` | `Meetings` *(subtle pill: `If enabled`)*<br>`Apps` *(subtle pill: `If enabled`)* | Removes "Pilot / Optional" double-labeling; calm wording. |
| **This Page disclosure** | `Output format` -> `Include lossless raw JSON` ("Preserves complete API payload alongside Markdown") | *(Remove from Side Panel! Move to `options.html#general` as `Also include original data files (.json)`)* | Eliminates duplicated setting and frees vertical space in Tab 1. |
| **Bulk Backup disclosure** | `Filters & sync` (`All time, Incremental`)<br>- `Cap per module (0 = all)`<br>- `Incremental sync` ("Skip unchanged items...")<br>- `Include lossless raw JSON`<br>- `Stored incremental checkpoints` + `Reset history` | `Export options` (`All time · New & changed only`)<br>- `Date range` (`All time` / `Last 7 days` / `Last 30 days` / `Last 90 days`)<br>- `Only export new or changed items` *(sub: `Skips items you already backed up`)*<br>- Quiet link: `More settings...` (opens `options.html#general`) | Cuts 5 dense developer controls down to the 2 everyday controls users actually vary per run! |
| **Split CTA menu item 1** | `Streaming ZIP` / `"Single .zip archive, flat memory"` | `Download as ZIP` / `"Saves one .zip file to your Downloads folder"` | Replaces browser-memory engineering jargon with clear outcome. |
| **Split CTA menu item 2** | `Save to Folder` / `"Sync directly to local folder or vault"` | `Save to a folder` / `"Updates a folder on your computer directly"` | Drops niche Obsidian "vault" jargon while remaining accurate for vault users too. |
| **Split CTA menu item 3** | `Dry-run Preview` / `"Count items only, zero downloads"` | `Preview item counts` / `"Check how much will export without downloading"` | Eliminates CLI "Dry-run" jargon. |
| **Primary CTA labels** | `Export Current Chat (ZIP)`<br>`Export 2 Modules (ZIP)`<br>`Select at least 1 module`<br>`Cancel (keep completed)` | `Export this chat (ZIP)`<br>`Back up 2 categories (ZIP)`<br>`Select at least 1 category`<br>`Stop export (keeps saved items)` | Sentence case, consistent human nouns, reassuring cancel text. |
| **Rate limit progress** | `Paused for rate limit. Resuming in 12s` | `Langdock asked us to slow down. Continuing in 12s...` | Calm, human, explains *why* it paused without alarming non-technical users. |
| **Error messages** | `Access denied or session expired (refresh Langdock tab and retry)`<br>`Rate limited by site (wait a minute, then retry failed)`<br>`File exceeded 50 MB safety cap` | `Your Langdock session expired. Refresh the Langdock tab and try again.`<br>`Langdock temporarily paused requests. Wait a minute, then retry failed items.`<br>`Skipped file over 50 MB (size limit).` | Clear cause + concrete next step (per NN/g error-message best practices). |
| **Job technical details** | `Technical details` + `Copy debug JSON` + inline `<pre>` dump | Quiet row on completion/error: `View diagnostics` (opens `options.html#diagnostics`) + `Copy debug report` | Keeps raw JSON dumps out of the narrow Side Panel while staying 1 click away for troubleshooting. |
| **Footer trust line** | `Local only (GET). Saves directly to your device.` | `Read-only & private. Saves directly to your device. · How it works` | Replaces `(GET)` with plain-language guarantee + 1-click path to the Privacy & Security FAQ. |

### 3.2 Target Information Architecture Diagram

```text
+--------------------------------------+      +---------------------------------------------------+
| SIDE PANEL (Daily 1-Click Workspace) |      | FULL-TAB PAGE: options.html (open_in_tab: true)   |
|--------------------------------------|      | Singleton tab reused via hash (#general/#help/..) |
| [Logo] Langdock Exporter    [?] [⚙]  |----->|                                                   |
|--------------------------------------|      | Sidebar Nav          | Main Content (max 720px)   |
| [ This Page ]  [ Full Backup ]       |      |----------------------|----------------------------|
|                                      |      | > General            | Export Defaults            |
| (Tab 1: This Page)                   |      |   - Output format    |  - Default save method     |
|  - Current chat/project card         |      |   - Export history   |  - Also include .json data |
|  - Ready summary (plain language)    |      |                      |  - New/changed default     |
|                                      |      | > Advanced           |  - Export history & Reset  |
| (Tab 2: Full Backup)                 |      |   - Item test limit  |                            |
|  - Choose what to back up            |      |   - Reset defaults   | Advanced (power users)     |
|    Recommended | All | None          |      |                      |  - Cap items per category  |
|  - Clean frequency-ordered list      |      | > How It Works &     |  - Safety limits info      |
|  - Collapsed: Export options         |      |   Privacy (FAQ)      |                            |
|    (Date range + New/changed toggle) |      |   - Plain FAQ        | How It Works & Privacy     |
|    + "More settings..." link         |      |   - Category table   |  - Plain Q&A + IT Security |
|                                      |      |   - IT/CSP details   |    & Permissions breakdown |
|--------------------------------------|      |                      |                            |
| [ Export this chat (ZIP)       | v ] |      | > Diagnostics        | Diagnostics                |
| [Lock] Read-only & private.          |      |   - Connection check |  - Live category probe     |
|   Saves to your device. · How it works      |   - Last run log     |  - Copy/download debug JSON|
+--------------------------------------+      +---------------------------------------------------+
```

---

## 4. Implementation Guardrails (Quick Checklist)

1. **Manifests (`chrome-edge.manifest.json` & `firefox.manifest.json`):** Add `"options_ui": { "page": "options.html", "open_in_tab": true }` to both manifests so Chrome, Edge, and Firefox all open the full-tab page cleanly (and wire the native toolbar right-click -> **Options** menu automatically).
2. **Zero Extra Permissions for Singleton Tab Reuse:** Because `options.html` is an extension-owned page, querying `chrome.tabs.query({ url: chrome.runtime.getURL("options.html") + "*" })` and updating/focusing the existing tab (with `#general`, `#advanced`, `#help`, `#diagnostics` hash routing) works cleanly without asking users for broader `tabs` permission.
3. **Sync Preferences Live Across Both Views:** Use `chrome.storage.onChanged` in both `sidepanel/main.ts` and `options/main.ts` so changing a default in `options.html` (like toggling `.json` files or clearing export history) immediately updates the open Side Panel without requiring a reload ([Chrome Popup-to-Tab Pattern](https://bestchromeextensions.com/docs/patterns/popup-to-tab/)).
4. **Preserve Power-User Power Without Daily Friction:** Keep `includeRawJson` enabled by default if lossless archival is the team standard, or document clearly in `options.html#general` why it's on/off. Power users keep every single feature (raw JSON, per-category cap, dry-run counts, connection preflight probe, copyable debug JSON) in a roomier, easier-to-read workspace.

---

## Sources Cited

1. **Chrome for Developers:** [Give users options (`options_ui`, `open_in_tab`, `openOptionsPage`)](https://developer.chrome.com/docs/extensions/develop/ui/options-page)
2. **Chrome for Developers:** [`chrome.sidePanel` API & Side Panel UX](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)
3. **Chrome for Developers:** [Design a high-quality extension (Persistent UI & Privacy)](https://developer.chrome.com/docs/webstore/best-practices)
4. **Chrome for Developers & MDN:** [`runtime.openOptionsPage()` behavior](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/runtime/openOptionsPage)
5. **Firefox Extension Workshop:** [User experience best practices](https://extensionworkshop.com/documentation/develop/user-experience-best-practices/)
6. **Firefox Acorn Design System:** [Browser Settings Pattern & UX Writing Heuristics](https://acorn.firefox.com/latest/desktop/patterns/browser-settings-txAMsYCR)
7. **Nielsen Norman Group:** [Progressive Disclosure](https://www.nngroup.com/articles/progressive-disclosure/), [Checkboxes vs. Radio Buttons](https://www.nngroup.com/articles/checkboxes-vs-radio-buttons/), [Tooltip Guidelines](https://www.nngroup.com/articles/tooltip-guidelines/), [Menu-Design Checklist](https://www.nngroup.com/articles/menu-design/)
8. **IBM Carbon Design System:** [Tooltip & Disclosure Guidelines](https://www.carbondesignsystem.com/building-blocks/core/components/tooltip/guidelines)
9. **GOV.UK Design System:** [Form Label & Hint Text Standards](https://design-system.service.gov.uk/components/textarea/)
10. **Obsidian Web Clipper:** [Product Copy](https://obsidian.md/clipper), [Popup Interface Architecture](https://deepwiki.com/obsidianmd/obsidian-clipper/3.1-popup-interface), [Settings Interface Architecture](https://deepwiki.com/obsidianmd/obsidian-clipper/3.2-settings-interface)
11. **Best Chrome Extensions Guide:** [Popup-to-Tab & `chrome.storage.onChanged` Sync Pattern](https://bestchromeextensions.com/docs/patterns/popup-to-tab/)
