# Store Listing & Submission Kit

Ready-to-paste metadata, permission justifications, and reviewer instructions for **Microsoft Edge Add-ons**, **Chrome Web Store**, and **Firefox Add-ons (AMO)**.

## 1. Basic Metadata

- **Extension Name:** `Data Exporter for Langdock`
- **Category:** Productivity / Developer Tools
- **Short Summary (127 chars, <= 132 limit):**
  `Read-only local backup for your Langdock chats, projects, files, skills & workflows. Independent, not affiliated with Langdock.`
- **Non-Affiliation Notice:** Independent open-source project. Not affiliated with, endorsed by, or officially connected to Langdock GmbH.
- **Privacy Policy URL:** `https://github.com/samshady/langdock-exporter/blob/main/PRIVACY.md`
- **Homepage / Source URL:** `https://github.com/samshady/langdock-exporter`
- **Support / Issues URL:** `https://github.com/samshady/langdock-exporter/issues`
- **EU DSA Status (Chrome Web Store):** Non-Trader (free, open-source personal utility)

## 2. Full Store Description

```text
Back up your own Langdock chats, Canvas documents, attachments, Projects, Library files, Prompt library, Agents, Skills, Workflows, Knowledge bases, Scheduled tasks, and Meetings directly to your computer.

100% LOCAL & STRICTLY READ-ONLY
- Everything runs locally inside your browser. There are no external servers, no cloud sync, no analytics, and no tracking.
- Strictly read-only by design: every network request is restricted to HTTP GET against app.langdock.com. The extension never clicks buttons on Langdock pages and blocks any write, update, or delete calls at the network layer.
- Uses your existing signed-in browser session so you can only export data your own Langdock account already has access to. No API keys required.

BUILT FOR BOTH QUICK SAVES AND FULL BACKUPS
- This Page (1-click): Save the currently open chat or project in one click with its Canvas documents and attachments.
- Full Backup: Back up all 11 categories in one run, with optional Date range filtering and incremental history ("Only export new or changed items") so repeat backups finish in seconds.
- Clean, portable files: Readable Markdown (.md) with YAML frontmatter (ready for Obsidian, Notion, or plain text), original binary files and complete Skill .zip bundles, plus optional raw .json backups.
- Two delivery modes: Download as ZIP (works in every browser, handles 1+ GB archives cleanly) or Save to a folder directly without unzipping (works out of the box in Chrome and Edge; in Brave, enable brave://flags/#file-system-access-api).

INDEPENDENT OPEN-SOURCE TOOL
Not affiliated with, endorsed by, or officially connected to Langdock GmbH. Distributed as readable, unminified JavaScript for transparent security review.
```

## 3. Single-Purpose Statement (Chrome Web Store / Edge Add-ons)

> Enables a signed-in Langdock user to export a read-only local backup of their own authorized Langdock data (chats, projects, files, prompts, agents, skills, workflows, knowledge bases, and meetings) as a local ZIP archive or local folder.

## 4. Permission Justifications (Exact Store Form Answers)

| Permission | Justification |
| :--- | :--- |
| `host_permissions`: `https://app.langdock.com/*` | Required to run the read-only content script on the user's open Langdock tab and perform same-origin HTTP GET requests to read the user's authorized chats, projects, files, and workspace assets. No other domains are requested or reachable. |
| `sidePanel` (Chromium) / `sidebar_action` (Firefox) | Renders the persistent Side Panel / Sidebar user interface so the user can trigger exports and watch progress without interrupting long-running backups when switching tabs. |
| `downloads` | Saves the locally generated `.zip` backup archive (and optional diagnostic report JSON) directly to the user's Downloads folder. |
| `storage` | Persists the user's local preferences (default save method, date range, raw JSON toggle) and the most recent export summary between the Side Panel and the Settings page. |
| `unlimitedStorage` | Stores local incremental sync checkpoints (`itemId -> updatedAt`) in `chrome.storage.local` so repeat backups of 500 to 2,000+ chats skip unchanged items without hitting the default 10 MB quota. |
| Remote code declaration | **No remote code is used.** All code, UI icons, and the ZIP library (`fflate`) are bundled offline inside the extension package, and `content_security_policy` restricts `script-src` to `'self'`. |

## 5. Privacy Disclosures (Chrome Web Store / Edge Add-ons / AMO)

- **Data collected by developer:** None.
- **Data transmitted to external servers:** None (enforced at the browser level by `connect-src 'self' https://app.langdock.com;`).
- **Firefox `data_collection_permissions`:** `{ "required": ["none"] }`.
- **Single-use certification:** Does not sell user data, does not use data for unrelated purposes, does not use data for creditworthiness or lending.

## 6. Reviewer Testing Notes (SSO-Gated Site)

Because `https://app.langdock.com` requires an authenticated workspace account (often SSO-gated), attach a short 45-second unlisted screencast showing:
1. Opening the Side Panel on an authenticated `https://app.langdock.com` tab.
2. Clicking **Export this chat (ZIP)** on **This Page** and opening the downloaded `.zip` showing `chat.md` + `chat.raw.json`.
3. Opening **How It Works & Privacy** (`?` button) and **Diagnostics** -> **Run connection check**.

For **Firefox AMO**, upload:
- Extension bundle: `dist/packages/langdock-exporter-v<version>-firefox.zip`
- Source code archive: `dist/packages/langdock-exporter-v<version>-source.zip` (build steps in `SOURCE-BUILD.md`)

## 7. Included Visual Assets (`store/assets/`)

- `logo-300x300.png` (`300x300`) - Store logo (Microsoft Edge Add-ons Partner Center)
- `screenshot-1-sidepanel-light.png` (`1280x800`) - Full Backup Side Panel (Light mode)
- `screenshot-2-thispage-dark.png` (`1280x800`) - 1-Click This Page & Save Menu (Dark mode)
- `screenshot-3-options-general.png` (`1280x800`) - Full-Tab Settings, Help & Diagnostics page
- `promo-tile-440x280.png` (`440x280`) - Small promotional tile (Chrome Web Store / Edge Add-ons)

## 8. German Store Listing (DE - Recommended for DACH Users)

Roughly 90% of Langdock workspaces are in Germany, Austria, and Switzerland. Add a `German (de)` store listing alongside English in Chrome Web Store, Microsoft Edge Add-ons, and Firefox AMO:

- **Name (`de`, 27 chars, <= 75 limit):**
  `Daten-Exporter für Langdock`
- **Short Summary (`de`, 122 chars, <= 132 limit):**
  `Lokales, nur lesendes Backup für deine Langdock-Chats, Projekte, Dateien, Skills & Workflows. Unabhängiges Open-Source-Tool.`
- **Full Description (`de`):**

```text
Sichere deine eigenen Langdock-Chats, Canvas-Dokumente, Anhänge, Projekte, Library-Dateien, Prompt-Bibliothek, Agents, Skills, Workflows, Wissensdatenbanken (Knowledge Bases), geplante Aufgaben und Meetings direkt auf deinem Computer.

100 % LOKAL & STRIKT NUR LESEND (READ-ONLY)
- Alles läuft lokal in deinem Browser. Keine externen Server, keine Cloud, keine Analyse-Tools, kein Tracking.
- Strikt nur lesend: Jeder Netzwerkaufruf ist auf HTTP GET gegen app.langdock.com beschränkt. Die Erweiterung klickt nichts auf der Seite an und blockiert Schreib- oder Löschbefehle direkt auf Netzwerkebene.
- Nutzt deine bestehende Langdock-Anmeldung: Du kannst ausschließlich Daten exportieren, auf die dein eigenes Konto ohnehin Zugriff hat. Keine API-Keys nötig.

SCHNELLES EINZEL-BACKUP & VOLLSTÄNDIGE SICHERUNG
- Diese Seite (1 Klick): Speichert den aktuell geöffneten Chat oder das aktuelle Projekt inklusive Canvas-Dokumenten und Dateianhängen.
- Vollständiges Backup: Sichert alle 11 Kategorien in einem Durchlauf mit optionalem Zeitraum-Filter und inkrementellem Abgleich ("Nur neue oder geänderte Elemente exportieren").
- Saubere, offene Formate: Lesbares Markdown (.md) mit YAML-Frontmatter (direkt nutzbar in Obsidian, Notion oder Texteditoren), Original-Dateianhänge, komplette Skill-.zip-Pakete sowie optionale JSON-Rohdaten.
- Zwei Speicherarten: Als ZIP herunterladen (funktioniert in jedem Browser, auch für 1+ GB Archive) oder direkt in einen lokalen Ordner speichern (out of the box in Chrome und Edge; in Brave nach Aktivierung von brave://flags/#file-system-access-api).

UNABHÄNGIGES OPEN-SOURCE-PROJEKT
Nicht verbunden mit, unterstützt von oder offiziell assoziiert mit der Langdock GmbH. Ausgeliefert als lesbares, nicht minifiziertes JavaScript für transparente Sicherheitsprüfung.
```

- **Target Search Terms (`en` + `de`):**
  - English: `langdock export`, `langdock chat exporter`, `export langdock chats`, `langdock backup`, `langdock to markdown`, `langdock obsidian`
  - German: `langdock chat exportieren`, `langdock daten exportieren`, `langdock chatverlauf speichern`, `langdock backup`, `langdock markdown export`
