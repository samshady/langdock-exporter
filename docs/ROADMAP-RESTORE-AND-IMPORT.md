# Roadmap: Restoring Backups Back Into Langdock

The **Data Exporter for Langdock** browser extension will **always remain strictly read-only (`GET`-only)**. Keeping mutations mathematically impossible in the extension is a core security guarantee for users, store reviewers, and enterprise IT teams.

Any future restore workflow should either use Langdock's own import UI / official public REST API (`api.langdock.com`) or live in a separate, explicitly opt-in CLI helper.

## Restore Feasibility by Category (Verified Against Current Langdock Capabilities)

| Category | Can Restore Back Into Langdock? | Recommended Restore Path | Notes |
| :--- | :--- | :--- | :--- |
| **Skills (`skills/*.zip`)** | **Yes (1-to-1, lossless)** | Upload `.zip` directly in Langdock UI (**Skills -> Import**) or via official API `POST /skills/v1/import` (`upsert`). | Exported ZIPs are byte-for-byte identical to Langdock's own Skill export packages (including scripts, templates, and binary assets). |
| **Knowledge Bases (`knowledge-bases/*/files/*`)** | **Yes (lossless files)** | Create a Knowledge Folder in Langdock (or via API) and bulk-upload the original files from `files/`. | Original binaries (`.pdf`, `.docx`, `.xlsx`, `.md`, etc.) are preserved intact. |
| **Library Files (`library/*`)** | **Yes (lossless files)** | Recreate folders in Langdock Library and upload original files from `library/<folder>/`. | Original filenames and binaries are preserved. |
| **Agents (`agents/*`)** | **Mostly (instructions + config)** | Recreate via Langdock UI (`instructions.md`) or official Agents API (`POST /agent/v1/create` + `PATCH /agent/v1/update`) using `agent.raw.json`. | Re-attaching workspace-specific integrations, OAuth connections, or KB/Skill UUIDs requires mapping IDs in the target workspace. |
| **Projects (`projects/*`)** | **Partial (instructions + files)** | Create a new Project, paste `instructions.md`, and upload `files/*`. | Nested `chats/*` cannot be re-imported into Langdock's chat timeline, but remain searchable locally (e.g., in Obsidian). |
| **Workflows (`workflows/*.json`)** | **Reference / Partial** | Use `workflows/<name>.json` (full `nodes`, `edges`, `integrations`, `callInterface`) and `<name>.md` step list as a complete blueprint; test whether Langdock's Workflow Import accepts the canvas JSON directly or needs a lightweight field mapper. | Node integration/credential IDs are workspace-specific and must be rebound after import. |
| **Prompt Library (`prompts/*`)** | **Manual / Easy** | Copy/paste from `prompts/<folder>/*.md` back into Langdock Prompt Library. | Clean Markdown makes migration into any other AI tool (Claude, ChatGPT, Obsidian) trivial as well. |
| **Scheduled Tasks (`automations/`)** | **Reference / Manual** | Recreate schedules from `automations/scheduled-tasks.json`. | Preserves prompt text, cron/schedule cadence, and linked agent IDs. |
| **Chats (`chats/*`) & Meetings (`meetings/*`)** | **Archive-only (no import API)** | Open directly as a local Obsidian vault / Markdown archive, or upload specific `chat.md` summaries into a new Langdock Project or Knowledge Base as context. | Langdock does not provide a conversation/transcript import endpoint. |

## Candidate Next-Version Verification Tests

1. **Skill round-trip test:** Import an exported `skills/<slug>.zip` into a test skill slot in Langdock UI and verify all inner files and `SKILL.md` mount identically.
2. **Workflow JSON import compatibility check:** Compare a native Langdock UI workflow export file against our `workflows/<name>.json` (`workflows.getWorkflowCanvas` output) to see if adding a tiny `workflows/<name>.import.json` converter enables 1-click native re-import into Langdock.
3. **Standalone restore CLI (separate tool, not in extension):** Optional Node script that reads a local backup folder and uses the user's own official Langdock REST API key (`POST /skills/v1/import`, `POST /agent/v1/create`, Knowledge Folder upload) to restore Skills, Agents, and Knowledge Bases cleanly without compromising the extension's read-only guarantee.
