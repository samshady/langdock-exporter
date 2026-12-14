# Research: Langdock API, Compliance API, Native Export, ToS, and Web Architecture

Date: 2026-12-14
Sources: Primary official documentation (`docs.langdock.com`, `docs.langdock.com/openapi.yaml`), legal pages (`langdock.com/terms`, `langdock.com/dpa`, `langdock.com/privacy-policy`), and public unauthenticated HTTP responses/static assets from `app.langdock.com`.

---

## 1. Official Public API Surface

- **Official OpenAPI 3.0.0 Spec:** `https://docs.langdock.com/openapi.yaml` (107 paths across 18 top-level prefixes, server `https://api.langdock.com`).
- **Documentation Indexes:** `docs.langdock.com/llms.txt`, `_llms/en/developer.txt`, `_llms/en/using-langdock.txt`, `_llms/en/admin.txt`.
- **Key Types** (`docs.langdock.com/en/developer/overview/api-keys`):
  - **Personal Model Gateway key:** Inference calls under the member's permissions and spend limit.
  - **Personal Platform API key:** Acts as the member for Platform APIs (agents, workflows, knowledge folders, skills, prompts, integrations, scheduled tasks).
  - **Workspace API key:** Acts as a headless service account; required for admin APIs (User Management, Usage Export, Audit Logs, Billing, Governance, Compliance).
- **Browser CORS Block:** Langdock intentionally blocks browser-origin requests to `api.langdock.com`, so official API calls must run from a server or CLI.

### Public OpenAPI Coverage Summary

| Domain | Official Public API Support | Key Export Gaps |
| :--- | :--- | :--- |
| **Agents** | `GET /agent/v1/{list,get,models}` | Only returns agents shared with the key; no chat history; action IDs only (no names). |
| **Skills** | `GET /skills/v1`, `GET /skills/v1/{id}`, `GET /skills/v1/{id}/files?path=` | Bundled text files up to 512 KB only; **binary files and `.zip` downloads are blocked**. |
| **Workflows** | `GET /workflows/v1/{list,get,runs}` | Scoped to workflows shared with the key; secret-like fields are redacted. |
| **Knowledge Bases** | `GET /knowledge`, `GET /knowledge/{id}/list`, `POST /knowledge/search` | **Metadata only; no endpoint to download raw uploaded files.** Separate from Library folders. |
| **Prompts & Automations** | `GET /prompts/v1`, `GET /prompts/v1/folders`, `GET /automations/v1` | Scoped to items accessible to the key/service account. |
| **Integrations** | `GET /integrations/v1/get` | Only returns integrations shared with the key. |
| **Governance** | `GET /governance/v1/agents`, `GET /governance/v1/agents/{id}` | Workspace-wide agent metadata + compliance status; does not include instructions or chats. |
| **Audit Logs & Usage** | `GET /audit-logs/{ws}` (90-day retention), `POST /export/{type}` | Admin audit diffs and aggregated usage CSV/JSON only (no chat text). |
| **Chats, Projects, Library Folders, File Templates, Canvas Docs, Meetings, Apps, Memory, Company Context** | **None (0 endpoints in OpenAPI)** | Completely absent from the public OpenAPI. |

---

## 2. Compliance API (Enterprise Conversation Export)

- Endpoint pattern: `GET https://app.langdock.com/api/compliance/{workspace_id}/conversations` (with `include_message_content=true`, `include_action_results=true`, `limit <= 50`).
- Unlisted from `openapi.yaml` and public Mintlify docs.
- On Langdock Cloud, returns `404` until Langdock enables it for the workspace, and requires a dedicated admin `COMPLIANCE_API` workspace key.
- Exports **all users' conversations workspace-wide**, making it an eDiscovery/compliance tool requiring DPO and works-council approval rather than a per-user personal export feature.

---

## 3. Native UI Exports and DPA Rights

- **No self-service bulk export in UI:** `Settings > Account > Privacy` offers cookie preferences, shared chats management, notifications, and "Delete all chats", with no export-all button.
- **Granular UI exports:** Single message copy, Document Editor/Canvas download (MD/DOCX/PDF), individual Library file download, Skill `.zip` download (`/api/storage/download-skill?skillId=<id>`), individual Meeting notes/transcripts, and Admin Usage CSVs.
- **DPA Section 11 (`langdock.com/dpa`):** The customer organization (Data Controller) has the right to request export functions from Langdock (Data Processor) during the contract term and within 30 days after termination.

---

## 4. Terms of Service Summary (`langdock.com/terms`, v2.2)

- **Section 9 (Customer Content & Backup Duty):** Customer owns all Customer Content and *"shall be responsible for independently creating backup copies of the Customer Content."*
- **Section 6 (Rights of Use):** Prohibits activating ungranted features, reverse-engineering/examining program components beyond mandatory law (`§6(iv)`), or circumventing technical protection measures (`§6(v)`).
- **Section 11 & 14 (Usage Restrictions & Suspension):** Prohibits unlawful collection or abusive automation interfering with availability or security mechanisms (`§11(iii)`), with suspension remedies (`§14`).
- **Practical takeaway:** Keep any browser exporter strictly user-triggered, read-only (`GET`-only), polite/rate-limited, and scoped exclusively to the user's own authorized workspace data.

---

## 5. Public Frontend & Web Architecture (`app.langdock.com`, `v7.29.36`)

Observed via unauthenticated public landing/login assets only:

- **SPA Stack:** React `19.2.3`, **Vite / Rolldown**, **TanStack Router**, **TanStack Query**, **tRPC** (`/api/trpc` with `httpBatchLink`, SuperJSON-style transformer, `credentials: "same-origin"`).
- **Coexisting Chat Routes:** Classic Chat v1 (`/chat/<conversationId>`) and Chat v2 (`/chat/v2/<sessionId>`).
- **Observed Public tRPC Namespaces:** `conversation`, `message`, `canvas`, `attachment`, `projects`, `folders` (Library), `knowledgeFolder`, `skills`, `assistants`, `workflows`, `prompt`, `automations`, `meetings`, `apps`, `user`, `workspace`, `auth`.
- **Storage & Edge Protection:**
  - Storage endpoints: `/api/storage/attachment/...`, `/api/storage/download-skill?skillId=<id>`, Azure Blob Storage (`langdockprodstg.blob.core.windows.net`).
  - Edge WAF: **Cloudflare** with invisible JS challenge (`/cdn-cgi/challenge-platform/scripts/jsd/main.js`).
  - Strict CSP: `default-src 'self'; script-src 'self' 'nonce-<per-request>' 'strict-dynamic' ...; frame-ancestors 'none';` -> blocks bookmarklets and injected inline `<script>` tags, while MV3 `ISOLATED`-world content scripts remain unaffected and automatically send same-origin `HttpOnly` cookies.
