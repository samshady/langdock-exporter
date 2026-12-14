# Phase 0: Read-Only DevTools Capture Guide

Before wiring live Langdock endpoints into `src/adapters/langdock/`, we need to record the exact live request URLs, query parameters, and response shapes used by `app.langdock.com`.

This takes **15-20 minutes** in Chrome/Edge/Firefox DevTools using normal read-only browsing (no scripts, no mutations).

> **Privacy Reminder:** Never commit raw `.har` files or unredacted JSON responses to git. `fixtures/live/` and `*.har` are gitignored by default. Always replace real prompt text, names, and UUIDs before copying examples into `fixtures/sanitized/`.

---

## Setup

1. Open `https://app.langdock.com` while logged in.
2. Open DevTools (`F12`) -> **Network** tab.
3. Check **Preserve log** and filter by `Fetch/XHR` (filter box: `api/trpc` or `api/storage`).
4. Note the current release string in DevTools Console (read-only):
   ```js
   window.__WEB_CONFIG__?.WEB_DEPLOYMENT
   ```

---

## Checklist of Flows to Browse and Record

For each item below, click the corresponding view in Langdock, then note the **exact tRPC procedure name**, **query parameter shape (`input=...`)**, **pagination cursor field**, and **top-level response keys**:

### 1. Chat List & Classic Chat (Chat v1)
- [ ] Open the Chat sidebar and scroll once to trigger pagination.
  - Expected namespace: `conversation.getConversationsWithPreviews` (or similar).
  - Record: batch format, `limit`, `cursor` parameter, and item keys (`id`, `title`, `updatedAt`, `projectId`, `version` / v1-vs-v2 discriminator).
- [ ] Open a classic chat (URL `/chat/<id>`).
  - Expected namespaces: `conversation.getConversationById`, `message.getChatMessages`, `message.getChildMessages`, `attachment.getFilesForConversation`.
  - Record: how message text, reasoning/thinking, tool calls, citations, and branching `parentId` are represented.

### 2. New Chat (Chat v2)
- [ ] Open a newer v2 chat (URL `/chat/v2/<sessionId>` if present in your account).
  - Record: which tRPC/REST endpoints load the v2 session list and message history (and how v1 vs v2 chats are distinguished in the sidebar list).

### 3. Canvas / Document Editor
- [ ] Open a chat that contains a Canvas document.
  - Expected namespaces: `canvas.getAllCanvasFromConversation`, `canvas.getAllCanvasVersions`, `canvas.getCanvas`.
  - Record: where the Markdown/document body lives and how versions are keyed.

### 4. Attachments & Generated Files
- [ ] Click preview or download on an uploaded file AND a sandbox-generated file inside a chat.
  - Expected routes: `attachment.getPreviewUrl`, `/api/storage/attachment/...`, or Azure Blob signed URL (`*.blob.core.windows.net`).
  - **Important check:** Does downloading the file return a `302` redirect to Azure Blob Storage? Check the response headers (`Access-Control-Allow-Origin`) to see whether the content script can `fetch()` the signed blob URL directly or whether the extension background service worker should fetch it.

### 5. Projects
- [ ] Open the **Projects** page and click into one private test Project.
  - Expected namespaces: `projects.getProjectsForUser`, `projects.getProject`, `projects.getProjectFolders`.
  - Record: where Project instructions, attached files/knowledge, skills, and child conversations come from.

### 6. Library Folders & Recent Files
- [ ] Open **Library** -> browse a Library Folder and **Recent Files**.
  - Expected namespaces: `folders.getFolders`, `folders.getFolder`, `folders.getFolderAttachments`, `attachment.getRecentFiles`.
  - Record: folder nesting structure (`parentFolderId`) and file download URL pattern.

### 7. Knowledge Bases
- [ ] Open a Knowledge Base and download one file.
  - Expected namespace: `knowledgeFolder.*` + download URL.
  - Record: how raw file download URLs are obtained (distinct from the public API, which only lists metadata).

### 8. Skills
- [ ] Open **Skills / Plugins**, view one skill, and click **Download**.
  - Expected routes: `skills.*` + `/api/storage/download-skill?skillId=<id>`.
  - Confirm whether `/api/storage/download-skill?skillId=<id>` returns a `.zip` directly with `credentials: "same-origin"`.

### 9. Agents, Workflows, Prompts, Scheduled Tasks
- [ ] Open **Agents** list + one agent detail (`assistants.*`).
- [ ] Open **Workflows** list + one workflow (`workflows.*`).
- [ ] Open **Prompts** (`prompt.*`) and **Scheduled Tasks** (`automations.*`).
- Record pagination cursors and read procedure names for each.

### 10. Feature-Flagged Modules (Meetings & Apps)
- [ ] If enabled in your account, open **Meetings** (`meetings.list`, `meetings.getEnhancedNotes`) and **Apps** (`apps.*`).
- Record both the enabled response shape and (if tested on a disabled feature) the exact HTTP status / tRPC error code returned when not enabled.

---

## Saving Sanitized Schemas

Save a sanitized summary of the discovered procedures and anonymized example responses in `fixtures/sanitized/` (e.g. `chat-v1.json`, `chat-v2.json`, `project.json`, `canvas.json`, `skill.json`). Once those fixtures exist, we can implement and unit-test each adapter module in `src/adapters/langdock/` before running a single live request!
