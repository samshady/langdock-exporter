# Phase 0 Verified Live Schemas (`app.langdock.com` `v7.29.36`)

Verified read-only on 2026-12-15 against an authenticated `app.langdock.com` session. All examples below are structurally accurate and stripped of real IDs, names, and user content.

## 1. Transport & Encoding Rules

- **Endpoint:** `GET https://app.langdock.com/api/trpc/<procedure>?input=<URL-encoded JSON>`
- **Credentials:** `credentials: "same-origin"` (browser attaches `HttpOnly` session cookies automatically).
- **SuperJSON Input Format:**
  - Void / no-argument procedure: `{"json":null,"meta":{"values":["undefined"],"v":1}}`
  - Parameterized procedure: `{"json":{...}}`
- **Response Envelope:** `{"result":{"data":{"json": <payload>}}}`
- **Same-Origin Binary Downloads (No Cross-Origin Azure Blob Permission Needed):**
  - Attachments / Library / Project files: `GET /api/storage/attachment/<attachmentId>/<encodedFilename>?proxy=true` -> `200 OK` with original `content-type` and exact bytes.
  - Skill full `.zip` bundles (including binaries): `GET /api/storage/download-skill?skillId=<skillId>` -> `200 OK`, `content-type: application/zip`.

## 2. Verified Read-Only Procedures

| Module | Procedure / Path | Input Shape | Response Shape |
| :--- | :--- | :--- | :--- |
| **Feature Detection** | `auth.getUserProductAccess` | void | `string[]` (e.g. `["chat","assistants","workflows_2","skills","automations","meetings","apps",...]`) |
| **Chats (Paginated)** | `conversation.getConversations` | `{ type: "pinned"|"today"|"last7Days"|"last30Days"|"older"|"projects", limit: number, cursor?: number }` | `{ conversations: ConvMeta[], nextSkip: number | null, totalCount: number }` |
| **Chat Detail** | `conversation.getConversationById` | `{ conversationId: string }` | `{ id, name, model, modelMode, assistantId, workspaceId, pinned, extendedThinkingEnabled, reasoningEffort, contextWindowMode, createdBy, isSharedViaProject, creator }` |
| **Chat Messages** | `message.getChatMessages` | `{ conversationId: string }` | `UIMessage[]` (`{ id, role, parts: Part[], metadata: { createdAt, threadId, parentId, modelId, modelProvider, modelName, attachments, hidden } }`) |
| **Canvas Docs** | `canvas.getAllCanvasFromConversation` | `{ conversationId: string }` | `CanvasDoc[]` |
| **Chat Files** | `attachment.getFilesForConversation` | `{ conversationId: string }` | `Array<{ path, _metadata: { name, sizeInKb, mimeType, attachmentId } }>` |
| **Projects List** | `projects.getProjectsForUser` | void | `Array<{ id, assistantId, color, name, type, description, model, chatsCount, isCreator }>` |
| **Project Detail** | `projects.getProject` | `{ projectId: string }` | `{ id, name, description, instruction, model, Attachment[], Folder: { id, name, Attachments[] }, personalChatsCount, creator }` |
| **Project Chats** | `conversation.getConversationsWithPreviews` | `{ projectId: string, limit?: number, cursor?: number }` | `{ conversations: ConvMeta[], nextSkip: number \| null, totalCount: number, filterCounts }` |
| **Library Folders** | `folders.getFolders` | void | `Array<{ id, name, description, createdAt, updatedAt, projectId, role, attachmentCount, isShared }>` |
| **Library Files** | `folders.getFolderAttachments` | `{ folderId: string }` | `Array<{ id, folderId, name, type, mimeType, fileSize, path, createdAt, updatedAt, syncStatus }>` |
| **Recent Files** | `attachment.getRecentFiles` | `{}` | Recent attachment list |
| **Knowledge Bases** | `knowledgeFolder.getKnowledgeFolders`, `knowledgeFolder.getKnowledgeFolder`, `knowledgeFolder.searchAttachmentsOfKnowledgeFolders` | void / `{ knowledgeFolderId }` / `{ knowledgeFolderId, limit: 50, cursor?: number }` | Folder metadata + paginated `{ attachments: Attachment[], nextSkip, totalCount }` (downloadable via `/api/storage/attachment/<id>/<name>?proxy=true`) |
| **Skills List** | `skills.listSkills` | `{ filter: "yours"|"shared"|"added"|"all", limit: 50, sortBy: "newest", direction: "forward", cursor?: string }` | `{ items: SkillMeta[], nextCursor: string | null }` |
| **Skill ZIP** | `/api/storage/download-skill?skillId=<id>` | query param | Raw `.zip` binary (`application/zip`) |
| **Agents** | `assistants.searchAssistantsForUser` | `{ limit: 64, query: "", includeUnnamedAgents: false, filter: null, orderBy: { uniqueUsers: "desc" }, includeTemplates: false, labelIds: null, createdByUserIds: null, createdAtFrom: null, createdAtTo: null, integrationIds: null, sharedWithWorkspace: null, sharedWithGroupIds: null, direction: "forward", cursor?: string }` | Paginated user-accessible agents |
| **Workflows** | `workflows.getDraftWorkflows`, `workflows.getSharedWorkflows`, `workflows.getWorkflowCanvas` | void / `{ workflowId: string }` | Workflow lists + complete workflow canvas graph (`nodes`, `edges`, `version`, `versions`, `integrations`, `callInterface`, `activeVersion`) |
| **Prompt Library** | `prompt.getPrompts` | void | `{ [groupKey]: { id, name, prompts: Prompt[] } }` |
| **Scheduled Tasks** | `automations.list` | void | `Automation[]` |
| **Meetings (Optional)** | `meetings.list` | `{ limit: 25, ownedOnly: true, direction: "forward", cursor?: string }` | Paginated user meetings (gated by `"meetings"` in `auth.getUserProductAccess`) |
| **Apps (Optional)** | `apps.list` | void | User-accessible Langdock Apps (gated by `"apps"` in `auth.getUserProductAccess`) |

## 3. Observed Message `parts[]` Types (Vercel AI SDK Format)

- `{ type: "text", text: string }`
- `{ type: "reasoning", text: string }`
- `{ type: "step-start" }` (structural turn separator, omitted in prose)
- `{ type: "tool-<toolName>", toolCallId: string, input: unknown, state: string, output: unknown }` (combined tool call + output)
- Any unrecognized future `type` is preserved cleanly as fenced JSON in Markdown and untouched in `.raw.json`.
