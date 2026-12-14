# Testing Safely Without a Test User or Test Workspace

When developing against a live production Langdock workspace (without a dedicated staging tenant or dummy test user), safety must be enforced by **architecture**, not by careful manual clicking.

This project uses a **4-layer safety and testing model** so you can build and verify the exporter on your own account with zero risk to your data or your colleagues' workspace.

---

## Layer 1: Architectural Read-Only Guarantees (Zero Blast Radius)

1. **Single-Chokepoint `GET`-Only Guard (`src/core/safe-get.ts`):**
   - Every HTTP request in the entire extension must pass through `safeGet()`.
   - `safeGet()` rejects any method other than `GET` (even if a bug tries to pass `POST`, `PUT`, `PATCH`, or `DELETE`).
   - `safeGet()` validates the target origin (`https://app.langdock.com` or an explicitly allowlisted blob storage origin) and rejects URL paths matching dangerous keywords (`delete`, `remove`, `logout`, `archive`, `update`, `create`, `mutate`).
   - In tRPC, queries are HTTP `GET` and mutations are HTTP `POST`. By structurally banning `POST` at the transport layer, it is **impossible** for the extension to invoke a Langdock mutation.
2. **Zero DOM Automation:**
   - The extension never clicks buttons, submits forms, or dispatches keyboard/mouse events on Langdock's UI. Even if Langdock reorganizes a menu, there is zero risk of misclicking "Delete chat" or "Share with workspace."
3. **Unit-Tested Guardrails (`tests/safe-get.test.ts`):**
   - Automated Vitest tests prove that mutating methods, disallowed hosts, `javascript:` URLs, and mutating path segments all throw `ReadOnlyGuardError` before `fetch` is ever called.

---

## Layer 2: Offline Fixture-Driven Testing (90% of Development)

Do **not** iterate on parsers, formatters, ZIP packaging, or edge cases against live `app.langdock.com`.

1. Capture real read-only responses **once** during Phase 0 via DevTools (`docs/PHASE-0-DEVTOOLS-CAPTURE-GUIDE.md`).
2. Strip any confidential text, emails, or real UUIDs and save sanitized JSON fixtures under `fixtures/sanitized/` (note: `fixtures/live/` and `*.har` are gitignored so raw captures can never be committed accidentally).
3. Run the entire test suite (`npm test`) offline against those fixtures:
   - Chat v1 & Chat v2 message trees, branching, tool calls, reasoning blocks, and unknown block fallback
   - Canvas document versions
   - Project instructions + child chats
   - Missing/disabled feature responses (`403` / `404` for Apps or Meetings)
   - Rate-limit (`429` + `Retry-After` seconds & HTTP-date), Cloudflare HTML challenge detection, and mid-run `AbortSignal` cancellation

---

## Layer 3: Private Sandbox Items Inside Your Own Account

When you are ready for live end-to-end verification in your browser:

1. **Create 2 tiny private items** owned exclusively by you (never shared with the workspace):
   - A private chat named `[TEST] Exporter Sandbox Chat` containing:
     - Normal Markdown + code block + table
     - One uploaded dummy text/image file
     - One generated Canvas document (if testing Canvas)
   - A private Project named `[TEST] Exporter Sandbox Project` containing:
     - Short dummy instructions
     - One dummy file
     - One dummy child chat inside the project
2. **Use Strict Scope Caps during Live Tests:**
   - Run **Preflight Only** first (issues at most 1 lightweight `GET` per module to verify endpoint reachability and schema keys).
   - Run **Dry-Run Mode** next (lists metadata and prints exact item count + planned request count without downloading bodies or files).
   - Run **Single-Item Export** (`maxItems: 1` or **Export Current Chat / Current Project Only**) targeting ONLY your `[TEST] Exporter Sandbox Chat` / `[TEST] Exporter Sandbox Project`.
   - Inspect the generated ZIP / folder locally and verify every file, link, and JSON field.
3. **Graduated Rollout on Your Own Account:**
   - Step A: `maxItems: 1` (sandbox chat)
   - Step B: `maxItems: 5` (5 most recent chats, verifying jitter & queue pacing)
   - Step C: `maxItems: 20` with **Incremental Sync** enabled (re-run immediately and verify 0 re-fetches!)
   - Step D: Full selective export of your own data, monitoring DevTools Network tab to confirm polite pacing and zero `429` responses.

---

## Layer 4: Handling Unrolled Features (e.g. Apps, Meetings)

Because features like **Apps** or **Meetings** may be enabled only for pilot admins or disabled completely for regular employees:

- Every optional module implements `probe()` and catches `403`, `404`, or tRPC `FORBIDDEN` / `NOT_FOUND` cleanly.
- In the Side Panel UI, unavailable features automatically display a neutral **"Not enabled in your workspace"** badge and are unchecked by default (never shown as an error).
- In offline tests, we explicitly test both "feature enabled" and "feature disabled (403/404)" fixtures so colleagues without Apps/Meetings never hit broken UI states.

---

## Pre-Release Sanity Checklist (Before Sharing with Any Colleague)

- [ ] `npm test` passes 100% (including `safe-get` mutation-blocking tests)
- [ ] `git status` confirms no `fixtures/live/` or `.har` files exist in the repo
- [ ] Browser Network tab during a live export shows **only `GET` requests** to `app.langdock.com` (and signed Azure Blob URLs for attachments), with **zero requests to any third-party domain**
- [ ] Exported ZIP/folder opens cleanly with valid Markdown, intact binary attachments, and a clean `export-report.json`
- [ ] Unrolled features (Apps/Meetings) degrade gracefully when disabled
- [ ] IT Security / workspace admin has reviewed the unminified `dist/` bundle before corporate sharing
