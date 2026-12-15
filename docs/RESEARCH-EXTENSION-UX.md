# Best-in-Class Browser Extension UI/UX Design (Side Panels 320-420px & Popups)

Actionable patterns, empirical design tokens, and anti-patterns synthesized from official platform guidance (Chrome `sidePanel`, Microsoft Edge Sidebar, Firefox `sidebar_action` / Acorn, WCAG 2.2 Reflow, NN/g) and production teardowns of top-rated extensions (Obsidian Web Clipper, Bitwarden 2024/2025 redesign, 1Password, Raindrop.io, Readwise / Notion Web Clipper, Refined GitHub, and Linear/Raycast-style utilities).

---

## 1. Platform Guidelines & Narrow-Viewport Layout Architecture

### 1.1 Official Platform Constraints & Design Rules
- **Chrome Side Panel (`chrome.sidePanel`)** (*developer.chrome.com*):
  - Treat the side panel as a **quiet, single-purpose companion** that augments the active page without visual distractions or ads.
  - Enable action-icon opening (`chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`) so users do not have to hunt through Chrome's side panel dropdown.
  - Scope relevance deliberately: use **tab-specific panels** (`setOptions({ tabId, path, enabled: true/false })`) when the tool only applies to specific domains, or a **global window panel** when the workflow spans multiple tabs (such as batch collection or cross-tab research).
  - Match the extension's toolbar icon, typography, and color palette cleanly; always declare manifest icons so Chrome does not fall back to a generic letter placeholder.
  - Prefer `sidePanel` over injected page overlays when persistence across clicks/scrolls matters, because it avoids host-page CSS collisions and requires no host permissions just to render UI.
- **Microsoft Edge Sidebar** (*learn.microsoft.com*):
  - Design for a **376px minimum width** (user-resizable narrower or wider, with `preferred_width` only as an initial hint).
  - Never show "Open in App" or promotional chrome inside a sidebar.
  - Ensure full parity across mouse, keyboard, and touch input.
- **Firefox Sidebar (`sidebar_action` & Acorn Design System)** (*MDN*):
  - Firefox sidebars persist across tab switches within a window and unload when closed (unlike popups, which unload on blur).
  - Firefox automatically opens an extension's sidebar once upon install for discoverability, so the **first-open state must immediately explain value without feeling broken**.
  - Respect system light/dark appearance via `color-scheme: light dark` and neutral browser-native surface tokens.
- **WCAG 2.2 Reflow (SC 1.4.10) & The Narrow-Height Trap**:
  - Support a **320px single-column floor** with **zero horizontal page scroll** (`documentElement.scrollWidth <= clientWidth`).
  - **Vertical budget warning**: On 320px viewports or at high browser zoom, oversized sticky headers and footers can consume 40-50% of viewport height. Keep sticky chrome razor-thin and unstick it on short viewports (`@media (max-height: 440px)`).

### 1.2 The Three-Zone Side Panel Frame (320-420px)
Use a full-viewport flex column (`height: 100vh; overflow: hidden`) split into three disciplined zones, modeled directly on **Obsidian Web Clipper** (`src/side-panel.html` + `src/styles/popup.scss`):

```
+------------------------------------------+
| 1. SLIM STICKY HEADER (40-48px)          |  <- Context/mode switcher (left) + 2-4 quiet icon tools (right)
|------------------------------------------|  <- 1px hairline divider
|                                          |
| 2. SCROLLABLE WORKSPACE (flex: 1)        |  <- Single-column flow, 12-16px horizontal padding
|    - Active-tab summary / scope card     |     min-width: 0 on all flex children!
|    - Primary task controls / live feed   |     overflow-y: auto; overscroll-behavior: contain
|    - Collapsible advanced options        |
|                                          |
|------------------------------------------|  <- 1px hairline divider
| 3. STICKY FOOTER ACTION BAR (56-72px)    |  <- Optional compact destination/status row
|    [ Primary 1-Click CTA      | v ]      |  <- Full-width primary button + split secondary menu
+------------------------------------------+
```

**Sticky Header vs Sticky Footer Rules:**
- **Sticky Header (40-48px max)**: Holds orientation and lightweight tools only (e.g., extension identity or mode switcher on the left, refresh / settings / help icons on the right). Never put multi-line banners, marketing taglines, or big hero logos in the sticky header.
- **Sticky Footer CTA Bar (56-72px max)**: Anchors the primary commitment action ("Export chat", "Clip to Vault", "Start batch") at the bottom edge so it remains reachable regardless of scroll depth.
  - Pair a **full-width primary CTA** (`flex: 1`) with an optional **attached split chevron** (`#more-btn`) for secondary actions (e.g., "Copy to clipboard", "Download Markdown", "Export JSON") opening upward (`bottom: 100%; margin-bottom: 6px`).
  - In **short popups (<540px tall)**, keep the footer single-row; in **full-height side panels**, a compact second row directly above the CTA (e.g., destination folder/format selector or subtle local-only trust line) works well.
- **Zero-Overflow Single-Column Rules**:
  - Default to 1 column at `<= 420px`. Only allow 2-column horizontal rows for tightly bounded short pairs (e.g., `[Format select] [Folder input]` or `[Label] [Toggle]`), never for 3-column grids or text-heavy cards.
  - Apply `min-width: 0` on every flex/grid item and `overflow-wrap: anywhere` (or `text-overflow: ellipsis` with `title` tooltip) on URLs, conversation titles, filenames, and email addresses so long unbroken strings never trigger horizontal scroll.
  - Share one codebase between popup and side panel by swapping CSS custom properties on a root class (`.is-side-panel { --panel-width: 100vw; --panel-height: 100vh; }`), exactly as Obsidian Web Clipper does (`350px x 540px` popup vs `100vw x 100vh` side panel).

### 1.3 Handling Active-Tab Context Changes & SPA Navigation Cleanly
Side panels stay mounted while users switch tabs or click around inside Single Page Applications (SPAs like ChatGPT, Claude, Notion, GitHub). Naive panels either show stale data or wipe out active user work.

**Event Pipeline (MV3 Best Practice):**
1. Listen to **`chrome.tabs.onActivated`** (user switches tabs) and **`chrome.windows.onFocusChanged`** (user switches windows).
2. Listen to **`chrome.tabs.onUpdated`** filtering specifically for `changeInfo.url` or `changeInfo.status === 'complete'`.
3. Listen to **`chrome.webNavigation.onHistoryStateUpdated`** (and `onReferenceFragmentUpdated` if hash routing matters) to catch SPA `history.pushState` / `replaceState` transitions where no full page reload happens.
4. Normalize URLs (strip tracking params/hashes as needed) and match via `URLPattern` before updating UI state.

**UX Rules for Context Transitions:**
- **Debounce & soft-swap**: Wait `150-250ms` after a tab/SPA change before fetching page metadata, and show a subtle inline shimmer in the context header rather than blanking the entire panel.
- **Protect in-flight jobs**: If a bulk export or long-running task is running on Tab A and the user switches to Tab B, **do NOT kill or hide the running job**. Keep the active job pinned (or accessible via a compact persistent status banner: "Exporting 14/42 from Tab A" with a "Return to tab" button), while clearly labeling which tab the job is bound to.
- **Protect unsaved edits**: If the user edited fields (filename, tags, selection) for Page A and glances at Page B, either keep per-tab draft state keyed by `tabId + canonicalUrl` or show a non-destructive banner ("Active tab changed to [Title] - [Switch context]") instead of silently overwriting form inputs.
- **Clean unsupported-tab fallback**: When switching to `chrome://`, New Tab, or an unsupported site, replace the action workspace with a calm, compact status card (see Section 2.4) while keeping Settings, History/Exports, and any running background job accessible.

---

## 2. Gold-Standard Extension UI Case Studies & Patterns

### 2.1 Primary 1-Click Action vs Advanced/Bulk Configuration (Progressive Disclosure)

| Extension | What Makes It Gold-Standard | Key Lesson for Narrow Panels |
|---|---|---|
| **Obsidian Web Clipper** | Auto-matches template by URL trigger; pre-fills title, properties, and content; puts one prominent `Clip to Obsidian` split-button in the sticky footer; hides Variable Inspector and AI Interpreter behind icons/settings; moves template editing to a full-tab `settings.html`. | **Zero-config happy path first**: 90% of sessions should finish in 1 click without touching any config. |
| **Bitwarden (2024/2025 Redesign)** | Unified Tab + Vault view, plain-English labels ("Website" over "URI"), integrated filters, Light/Dark themes, and adjustable width. **Crucial cautionary lesson**: Initially removing 1-click quick-copy icons, inflating card padding, and changing row-click-to-autofill caused immediate user backlash. Bitwarden recovered by shipping **Compact Mode**, a **Show quick copy actions** toggle, an explicit **Fill** button, and collapsible sections. | **Never trade 1-click speed or scannable density for airy marketing-style cards.** Power users live in these panels daily. |
| **1Password** | Pins matching logins for the current tab at the very top, auto-focuses search on open, shows locked/unlocked status right on the browser toolbar badge, and handles inline field autofill in-page while reserving the popup for lookup/creation. | **Context-first ordering + instant keyboard readiness** beats deep navigation menus. |
| **Raindrop.io** | Offers an opt-in 1-click "Save automatically" mode, omnibox search (`rd` + Tab), and separates fast single-page capture from bulk tab-saving / collection management. | **Default to instant action; let users opt into friction or batch tools.** |
| **Readwise / Notion Web Clipper** | Saves immediately on click or with minimal 2-field confirmation (destination + tags), showing an instant "Saved" state with optional post-save tagging rather than gating capture behind a 10-field form. | **Capture first, enrich optionally** reduces abandonment. |
| **Refined GitHub** | Zero popup bloat: works silently with opinionated defaults and puts all 100+ feature toggles + search filter + domain permissions inside a clean `options.html` page. | **Never dump dozens of settings checkboxes into a narrow popup or side panel.** |

**3-Tier Progressive Disclosure Blueprint for Narrow Panels:**
1. **Tier 1 (Always Visible, 1-Click Default)**: Active context chip (current page/chat detected), primary CTA button (and optional split-button for 2-3 alternate formats), plus at most 1-2 ultra-frequent choices (e.g., output format pill).
2. **Tier 2 (On-Demand Inside Panel)**:
   - Use a **2-segment control** (e.g., `This Chat` | `Bulk Export` or `Current` | `Library`) ONLY when two genuinely distinct workflows share the panel. Never exceed 3 segments at 320-380px.
   - Use **native `<details>` / `<summary>` accordions** with crisp chevrons for secondary options ("Export options", "Include timestamps & thinking blocks", "Date range filter") that remember their open/closed state in `chrome.storage.local` and show a compact summary when collapsed (e.g., `Options: Markdown, with images`).
   - Use a **slide-over sub-view** (with a clear `< Back` header) rather than stacked modals for item inspection or error details.
3. **Tier 3 (Full-Tab `options.html`)**: Rare, bulky, or one-time configuration (custom filename templates, folder/vault rules, keyboard shortcuts, storage cleanup, advanced filters, privacy/permissions audit). Open using singleton-tab reuse so clicking Settings twice focuses the existing tab instead of spawning duplicates.

### 2.2 Communicating Trust, Privacy, and Local-Only Safety Visually
Users are rightly skeptical of browser extensions reading private pages or chat histories. Over-the-top security theater ("100% MILITARY-GRADE SAFE!" with glowing green shields) actually **reduces** credibility and looks like adware.

**High-Trust Patterns:**
- **Minimal Permissions by Default (Raindrop.io & Chrome MV3 model)**: Request only `sidePanel` + `activeTab` (or narrow specific host origins) at install. Request broader optional permissions (`chrome.permissions.request`) just-in-time only when the user explicitly turns on an opt-in feature, explaining *why* in one plain sentence before the browser prompt appears.
- **Understated Architecture Signal**: Place a calm, factual indicator in the footer or Settings/About section (not a flashing banner):
  - Example: subtle `lock` or `hard-drive` 14px muted icon + `"Local only. Processed in your browser."`
  - On hover or click ("How your data is handled"), open a concise 3-bullet disclosure: (1) Reads only the active tab when you click Export, (2) Zero external servers or analytics, (3) Files save directly to your device.
- **Durable, Open Output ("File over app", Obsidian model)**: Explicitly name the plain local files being produced (e.g., `.md`, `.json`, `.zip` saved to Downloads) so users feel full ownership and zero vendor lock-in.
- **Zero Dark Patterns**: No surprise sign-in walls for local features, no fake urgency badges, no hidden telemetry toggles buried in fine print.

### 2.3 Long-Running Task Feedback (Progress, Rate Limits, Live Feed, Error Triage)
Bulk exports, scraping, or multi-item syncs in a narrow panel require disciplined status communication (grounded in **Nielsen Norman Group** progress research):

**1. Timing & Progress Type Rules (NN/g):**
- **`< 1 second`**: Immediate tactile feedback (button pressed state -> checkmark "Saved"). Do **not** flash a spinner.
- **`2 to 9 seconds`** (unknown duration): Subtle indeterminate indicator (linear sweep bar or inline 16px spinner inside the CTA button + status text like `"Reading conversation..."`).
- **`>= 10 seconds` or multi-item batch**: **Always use a determinate progress bar** paired with:
  - Concrete step count (`14 of 42 conversations`, styled in `tabular-nums`)
  - Honest percentage (`33%`)
  - Conservative, coarse time estimate (`"About 2 min remaining"` - never hyper-precise `"1m 47s"` that jumps backward or freezes at 99%!)
  - Immediate **Pause** and **Cancel / Stop** controls (Cancel should offer `"Stop and keep 14 saved"` rather than throwing away completed work!).

**2. Rate-Limit & Cooldown States (Critical for Web/API Extensions):**
- Never let a rate-limit pause look like a hung progress bar!
- Shift the progress bar from accent blue/primary to a calm **amber/muted paused state** (stop indeterminate motion).
- Show explicit, reassuring copy with a live countdown in `tabular-nums`:
  - `"Paused for site rate limit. Resuming in 18s (14 of 42 done)"`
- Provide two clear actions: **`Wait (auto-resumes)`** (passive default) plus secondary **`Stop & save 14 completed`**.

**3. Per-Item Live Feed (Bounded & Scannable):**
- Keep a compact, scrollable activity list (4-6 visible rows, ~32-36px each) inside a collapsible or bounded container (`max-height: 200px`).
- Each row shows only 3 pieces of data: **16px status icon** (`check` green, `loader` spinning, `clock` muted, `alert-circle` red) + **truncated item title** (`flex: 1; min-width: 0; ellipsis`) + **short right-aligned meta** (`12 KB`, `Done`, `Retrying 2/3`).
- Auto-scroll to the active item **only while the user is at the bottom**; immediately pause auto-scroll if the user scrolls up to inspect an earlier item.

**4. Completion Summary & Human Error Triage (Zero Raw JSON Dumps!):**
- **Clean Success State**: Calm, verifiable confirmation card (avoid noisy confetti in utility tools):
  - Headline: `"Exported 42 chats (18.4 MB)"`
  - Primary CTA: **`Download ZIP`** or **`Show in folder`** (via `chrome.downloads.show(downloadId)`)
  - Secondary CTA: **`Export another`** / **`Done`**
- **Partial Failure / Error Triage**:
  - Lead with the **outcome**, not a terrifying red wall: `"40 of 42 exported. 2 could not be read."`
  - Group failed items by **human-readable cause + concrete recovery action**:
    - `"Session expired"` -> `"Refresh the tab, then retry failed"`
    - `"Deleted or private item"` -> `"Skipped (no longer accessible)"`
    - `"Rate limited after 3 retries"` -> **`Retry 2 failed`** (1-click button!)
  - Tuck raw stack traces, HTTP status codes, and diagnostic payloads behind a collapsed **`Technical details`** disclosure with a **`Copy debug report`** button (redacting auth tokens/cookies automatically). Never dump raw JSON or `TypeError: Cannot read properties of undefined` directly into the main view.

### 2.4 Settings, Empty States, and First-Run Onboarding
- **First-Open Onboarding (Zero Carousels)**:
  - Never trap users in a 4-slide marketing carousel inside a 360px side panel.
  - Chrome's `sidePanel` API supports swapping a lightweight `welcome-sp.html` on `runtime.onInstalled` and switching to the main panel once the user navigates or clicks Get Started. Better yet, render the **real working UI immediately** with sensible defaults, and show a single dismissible inline tip on first run (e.g., `"Tip: Pin the extension icon in your toolbar for 1-click access"` with a crisp 1-line visual hint).
- **Empty & Unsupported-Tab States**:
  - Answer three questions in <= 3 lines: **Where am I?** ("Not on a supported chat page"), **What can I do?** ("Open a conversation to export it, or view past exports"), **Direct CTA** (e.g., `"Open ChatGPT"` / `"Open History"`).
  - Never show a blank white panel or a greyed-out disabled button with no explanation.
- **Settings Architecture**:
  - Keep **contextual, per-run controls** (format, include attachments/metadata, folder) inside the panel.
  - Keep **global preferences** (theme, compact density, filename templates, auto-retry limits, privacy/permissions, reset defaults) in `options.html` (or a dedicated Settings sub-view if total settings <= 8 items).
  - Persist preferences immediately on change (no fragile "Save Settings" button that loses edits when the user closes the popup!), showing a quiet 1.5s `"Saved"` inline confirmation if needed.

---

## 3. Practical UI Craft Details for Narrow Extension Panels

### 3.1 Typography Scale & Tabular Numerals
Grounded in **Obsidian Web Clipper** (`_variables.scss`) and compact desktop utility ergonomics:
- **Font Stack**: Use native system UI sans-serif so the extension feels native to Chrome/Edge/Firefox chrome and loads in 0ms with zero font-flash:
  ```css
  --font-sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  ```
- **Tight, Legible Scale (Strict 12px Floor)**:
  - `12px` (`0.75rem`): Metadata captions, micro-badges, keyboard shortcut hints, timestamps (absolute minimum; never 10px or 11px!).
  - `13px` (`0.8125rem`): Form labels, compact list rows, segmented tabs, secondary buttons.
  - `14px` (`0.875rem`): Primary body text, primary CTA button label, active item titles.
  - `15-16px` (`0.9375-1rem`, `font-weight: 600`): Panel title or primary card heading.
  - `line-height`: `1.4` for body/descriptions, `1.2` for headings and compact 1-line controls.
- **Mandatory Tabular Numerals (`tabular-nums`)**:
  - Apply `font-variant-numeric: tabular-nums;` to **every dynamic or aligned number**: progress percentages (`33%`), item counters (`14 / 42`), file sizes (`18.4 MB`), rate-limit countdowns (`18s`), and ETAs. Without `tabular-nums`, changing digits jitter horizontally every second and destabilize row alignment.

### 3.2 Controls, Icons, Surfaces & Hairlines
- **Segmented Controls (Mode / Scope Switching)**:
  - Use a soft recessed neutral track (`padding: 2px; border-radius: 8px`) with an elevated active pill (`border-radius: 6px; subtle shadow`).
  - Limit to **2-3 concise 1-2 word labels** (`Current` | `Bulk`, or `MD` | `JSON` | `PDF`) so labels never wrap or truncate at 320px.
  - Use `role="tablist"` + `role="tab"` + `aria-selected` when switching views; use `role="radiogroup"` + `role="radio"` (or native radio inputs) when selecting a form value.
- **Custom Checkboxes & Toggles**:
  - Checkboxes: `16px x 16px`, `4px` radius, crisp SVG checkmark, accent fill on checked; reserve checkboxes for **multi-select lists or options that take effect when you click the CTA**.
  - Toggle switches: `36-40px` wide x `20-22px` tall pill, `16-18px` thumb; reserve toggles for **settings that take effect immediately**.
  - Always back custom visuals with real `<input type="checkbox">` (visually hidden with `.sr-only`, never `display: none`) and clickable full-row `<label>` hitboxes so clicking the label text toggles the control and satisfies WCAG 2.2 SC 2.5.8 target size (>= 24x24px minimum; aim for 32-36px row height on desktop, 44px on touch).
- **Crisp 16px Line Icons (Lucide / Tabler)**:
  - Standardize on `16px x 16px` (`1rem`) inline SVGs with uniform `stroke-width: 1.75` or `2` (`stroke-linecap="round"; stroke-linejoin="round"`), using `currentColor`.
  - Use `14px` only inside compact metadata badges/chips; use `20px` only for empty-state illustrations.
  - Every icon-only button **must** have both `aria-label` and a concise tooltip (showing the keyboard shortcut if one exists, e.g., `"Refresh (R)"`).
- **Subtle Elevation & Hairlines (No Heavy Bordered Card Walls)**:
  - Replace thick `1px solid #ccc` boxes around every section with **tonal surface steps + hairline dividers**:
    - Light mode: `#FFFFFF` primary canvas, `#F6F6F7` subtle recessed surface/header, `rgba(0, 0, 0, 0.08)` hairlines.
    - Dark mode: `#161618` primary canvas, `#1F1F23` subtle elevated surface, `rgba(255, 255, 255, 0.09)` hairlines.
  - Follow Obsidian Web Clipper's discipline: let form rows and list items sit cleanly on the primary canvas separated by `1px` hairlines (`--divider-color`), revealing a subtle translucent hover tint (`rgba(var(--mono-rgb), 0.06)`) only on interaction.
  - Reserve **one accent color** for the primary CTA, active toggles, focus rings, and progress fill. Reserve green/amber/red strictly for semantic status (success, rate-limit pause, error).

### 3.3 Keyboard Accessibility & Reduced Motion
- **Keyboard-First Ergonomics**:
  - Full `Tab` / `Shift+Tab` traversal in top-to-bottom visual order; zero keyboard traps.
  - Distinct `:focus-visible` indicator (`2px solid var(--accent); outline-offset: 2px`) that never shows on mouse clicks but is unmistakable on keyboard navigation.
  - Support `ArrowLeft` / `ArrowRight` inside segmented controls (roving `tabindex`), `Escape` to close dropdowns/sub-views, and `Enter` / `Cmd+Enter` (or `Ctrl+Enter`) to trigger the primary CTA when appropriate.
  - Announce live status changes cleanly to screen readers: `aria-live="polite"` for throttled milestone updates (e.g., every 10% or on completion/pause, not every 100ms!) and `role="alert"` / `aria-live="assertive"` for blocking errors.
- **Motion & `prefers-reduced-motion`**:
  - Keep UI transitions brisk (`120-160ms ease-out` for hover, chevrons, segmented pill slides, and disclosure open/close).
  - Under `@media (prefers-reduced-motion: reduce)`: disable sliding pills, pulsing shimmers, smooth-scroll animations, and spinning decorative transitions; switch progress indicators to crisp static fills or slow opacity state changes so feedback remains clear without triggering vestibular discomfort.

---

## 4. Concrete Anti-Patterns to Avoid

1. **The Shrunk Web Dashboard**: Cramming a 2-column sidebar, 3-column stat cards, or multi-column tables into a 360px side panel, forcing horizontal scroll or clipped buttons.
2. **The Chrome-Heavy Sandwich**: Stacking a 72px branded hero header + 44px tab bar + 40px warning banner + 80px footer, leaving only ~180px of actual scrolling workspace.
3. **The Bitwarden-2024 Regression**: Replacing 1-click actions and compact scannable rows with oversized padded cards and nested overflow menus ("three clicks to do what used to take one").
4. **The Spinner of Doom**: Showing an indeterminate spinner for a 2-minute bulk job with no step counter, no progress bar, and no Pause/Cancel button.
5. **Silent Stalling on Rate Limits**: Freezing at "42%" during HTTP 429 backoff without telling the user it is intentionally waiting and when it will resume.
6. **Raw Developer Error Dumps**: Printing unformatted JSON payloads, stack traces, or cryptic API error strings into the user-facing panel instead of plain-English cause + recovery action.
7. **Context Amnesia or Context Clobbering**: Either failing to detect SPA `pushState` navigation (leaving stale page data in the panel) or nuking an active background job the instant the user clicks another tab.
8. **Security Theater**: Plastering glowing green padlocks and "100% SAFE & ENCRYPTED" banners across the UI while quietly requesting `<all_urls>` host permissions at install.
9. **Bordered-Box Soup**: Wrapping every single toggle, dropdown, and metadata field inside its own shadowed card inside another bordered card, creating visual noise and wasting 24-32px of horizontal width per nested layer.
10. **Jittery Proportional Counters**: Updating live timers, byte counts, or percentages without `font-variant-numeric: tabular-nums`, causing text to wobble left and right every tick.
11. **Dead-End Empty States**: Rendering a blank panel or an unexplained greyed-out button on `chrome://` or non-target pages instead of explaining what is needed and offering a direct next step.
12. **Popup Configuration Bloat**: Cramming 25 rarely changed settings into the side panel instead of using progressive disclosure and offloading deep settings to a singleton `options.html` tab.
