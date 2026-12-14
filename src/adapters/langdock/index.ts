import type {
  EntityAdapter,
  EntityItemMeta,
  EntityModuleId,
  ExportFileEntry,
  ExportOptions,
  ProbeResult,
} from "../../core/types.js";
import { ExporterRegistry } from "../../core/exporter-registry.js";
import { RequestQueue } from "../../core/request-queue.js";
import {
  deduplicateFilename,
  formatConversationMarkdown,
  sanitizeFilename,
} from "../../formatters/markdown.js";
import {
  normalizeLangdockConversation,
  type LangdockRawConversation,
  type LangdockRawMessage,
} from "./normalizer.js";
import {
  buildAttachmentProxyPath,
  buildSkillZipPath,
  fetchStorageBinary,
  trpcQuery,
} from "./trpc.js";

export interface LangdockModuleDescriptor {
  id: EntityModuleId;
  label: string;
  tier: 1 | 2 | 3;
  featureFlagged?: boolean;
  notes: string;
}

export const LANGDOCK_MODULES: readonly LangdockModuleDescriptor[] = [
  {
    id: "chats-v1",
    label: "Chats (Conversations, Canvas & Attachments)",
    tier: 1,
    notes: "Paginates all chat buckets, messages, Canvas docs, and attached files.",
  },
  {
    id: "projects",
    label: "Projects (Instructions, Files & Chats)",
    tier: 1,
    notes: "Exports each Project's instructions, attached folder files, and child chats.",
  },
  {
    id: "skills",
    label: "Skills (Full ZIP Bundles)",
    tier: 2,
    notes: "Downloads full skill .zip archives including binary assets blocked by the public API.",
  },
  {
    id: "library",
    label: "Library Folders (Raw Files)",
    tier: 2,
    notes: "Mirrors Library folders and downloads original files via same-origin proxy.",
  },
  {
    id: "knowledge",
    label: "Knowledge Bases (Metadata)",
    tier: 2,
    notes: "Exports user-accessible Knowledge Base definitions.",
  },
  {
    id: "agents",
    label: "Agents / Assistants",
    tier: 2,
    notes: "Exports user-accessible agents and instructions.",
  },
  {
    id: "workflows",
    label: "Workflows",
    tier: 2,
    notes: "Exports draft and shared workflow definitions.",
  },
  {
    id: "prompts",
    label: "Prompt Library",
    tier: 2,
    notes: "Exports private, workspace, and folder-grouped prompts.",
  },
  {
    id: "automations",
    label: "Scheduled Tasks",
    tier: 2,
    notes: "Exports personal scheduled prompts.",
  },
  {
    id: "meetings",
    label: "Meetings (Notes & Transcripts)",
    tier: 3,
    featureFlagged: true,
    notes: "Optional: auto-skipped if Meetings is disabled in your workspace.",
  },
  {
    id: "apps",
    label: "Apps (Pilot / Optional)",
    tier: 3,
    featureFlagged: true,
    notes: "Optional: auto-skipped if Apps is not rolled out to your account.",
  },
];

const CHAT_BUCKETS = ["pinned", "today", "last7Days", "last30Days", "older"] as const;

interface ConvListResponse {
  conversations?: Array<{
    id: string;
    name?: string | null;
    createdAt?: string;
    updatedAt?: string;
    projectId?: string | null;
  }>;
  nextSkip?: number | null;
  totalCount?: number;
}

interface ConvFileEntry {
  path?: string;
  _metadata?: {
    name?: string;
    sizeInKb?: number;
    mimeType?: string;
    attachmentId?: string;
  };
}

interface ProjectSummary {
  id: string;
  name?: string;
  chatsCount?: number;
}

interface ProjectDetail {
  id: string;
  name?: string;
  description?: string | null;
  instruction?: string | null;
  Folder?: {
    id?: string;
    name?: string;
    Attachments?: Array<{ id: string; name: string; mimeType?: string; fileSize?: number }>;
  } | null;
}

interface FolderSummary {
  id: string;
  name?: string;
  updatedAt?: string;
  attachmentCount?: number;
}

interface FolderAttachment {
  id: string;
  name: string;
  mimeType?: string;
  fileSize?: number;
}

interface SkillSummary {
  id: string;
  name?: string;
  slug?: string;
  updatedAt?: string;
}

async function getProductAccessSet(
  queue: RequestQueue,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const res = await trpcQuery<string[]>(queue, "auth.getUserProductAccess", undefined, signal);
  return new Set(Array.isArray(res.data) ? res.data : []);
}

async function exportSingleConversation(params: {
  queue: RequestQueue;
  baseDir: string;
  meta: EntityItemMeta & { createdAt?: string; projectId?: string | null; projectName?: string | null };
  options: ExportOptions;
  signal?: AbortSignal;
}): Promise<ExportFileEntry[]> {
  const { queue, baseDir, meta, options, signal } = params;
  const files: ExportFileEntry[] = [];

  const detailRes = await trpcQuery<LangdockRawConversation>(
    queue,
    "conversation.getConversationById",
    { conversationId: meta.id },
    signal,
  );
  const msgsRes = await trpcQuery<LangdockRawMessage[]>(
    queue,
    "message.getChatMessages",
    { conversationId: meta.id },
    signal,
  );
  const canvasRes = await trpcQuery<unknown[]>(
    queue,
    "canvas.getAllCanvasFromConversation",
    { conversationId: meta.id },
    signal,
  );
  const convFilesRes = await trpcQuery<ConvFileEntry[]>(
    queue,
    "attachment.getFilesForConversation",
    { conversationId: meta.id },
    signal,
  );

  const datePrefix = (meta.updatedAt || meta.createdAt || new Date().toISOString()).slice(0, 10);
  const folderName = `${datePrefix}_${sanitizeFilename(meta.title, 60)}_${meta.id.slice(0, 8)}`;
  const folder = `${baseDir}/${folderName}`;

  const usedAssetNames = new Set<string>();
  const attachmentMap = new Map<string, { filename: string; relativePath: string }>();

  const convFiles = Array.isArray(convFilesRes.data) ? convFilesRes.data : [];
  for (const f of convFiles) {
    const attId = f._metadata?.attachmentId;
    const rawName = f._metadata?.name;
    if (!attId || !rawName) continue;
    const safeName = deduplicateFilename(rawName, usedAssetNames);
    const dl = await fetchStorageBinary(
      queue,
      buildAttachmentProxyPath(attId, rawName),
      signal,
    );
    if (dl.bytes) {
      files.push({ path: `${folder}/assets/${safeName}`, content: dl.bytes });
      attachmentMap.set(attId, { filename: safeName, relativePath: `./assets/${safeName}` });
    }
  }

  const canvases = Array.isArray(canvasRes.data) ? canvasRes.data : [];
  for (let i = 0; i < canvases.length; i += 1) {
    const cv = canvases[i] as { id?: string; title?: string; content?: string; markdown?: string };
    const cvTitle = sanitizeFilename(cv?.title || `canvas-${i + 1}`, 60);
    if (typeof cv?.content === "string" || typeof cv?.markdown === "string") {
      files.push({
        path: `${folder}/canvas/${cvTitle}.md`,
        content: (cv.content ?? cv.markdown ?? "") + "\n",
      });
    }
    if (options.includeRawJson) {
      files.push({
        path: `${folder}/canvas/${cvTitle}.raw.json`,
        content: JSON.stringify(cv, null, 2) + "\n",
      });
    }
  }

  const rawBundle = {
    conversation: detailRes.data,
    messages: msgsRes.data ?? [],
    canvases,
    files: convFiles,
  };

  const canonical = normalizeLangdockConversation({
    meta,
    detail: detailRes.data,
    messages: Array.isArray(msgsRes.data) ? msgsRes.data : [],
    attachmentMap,
    rawBundle,
  });

  if (options.includeMarkdown) {
    files.push({
      path: `${folder}/chat.md`,
      content: formatConversationMarkdown(canonical),
    });
  }
  if (options.includeRawJson) {
    files.push({
      path: `${folder}/chat.raw.json`,
      content: JSON.stringify(rawBundle, null, 2) + "\n",
    });
  }

  return files;
}

class LangdockChatsAdapter implements EntityAdapter {
  readonly id: EntityModuleId = "chats-v1";
  readonly label = "Chats (Conversations, Canvas & Attachments)";
  readonly tier = 1 as const;

  constructor(private readonly queue: RequestQueue) {}

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    const res = await trpcQuery<ConvListResponse>(
      this.queue,
      "conversation.getConversations",
      { type: "older", limit: 1, cursor: 0 },
      signal,
    );
    if (res.status === 200 && res.data && Array.isArray(res.data.conversations)) {
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        detail: `OK (older bucket reports ${res.data.totalCount ?? "?"} conversations).`,
        httpStatus: 200,
      };
    }
    return {
      moduleId: this.id,
      label: this.label,
      status: res.status === 200 ? "schema_changed" : "unavailable",
      detail: `Unexpected response (HTTP ${res.status}).`,
      httpStatus: res.status,
    };
  }

  async list(signal?: AbortSignal, limitHint?: number): Promise<EntityItemMeta[]> {
    const items: EntityItemMeta[] = [];
    const seen = new Set<string>();

    for (const bucket of CHAT_BUCKETS) {
      if (limitHint && items.length >= limitHint) break;
      let cursor: number | null = 0;
      while (cursor !== null) {
        if (limitHint && items.length >= limitHint) break;
        const pageSize = limitHint ? Math.min(50, Math.max(1, limitHint - items.length)) : 50;
        const res: { status: number; data: ConvListResponse | null; raw: unknown } =
          await trpcQuery<ConvListResponse>(
            this.queue,
            "conversation.getConversations",
            { type: bucket, limit: pageSize, cursor },
            signal,
          );
        if (res.status !== 200 || !res.data) break;
        const page = res.data.conversations ?? [];
        let added = 0;
        for (const c of page) {
          if (!c?.id || seen.has(c.id)) continue;
          seen.add(c.id);
          items.push({
            id: c.id,
            title: c.name || "Untitled Chat",
            updatedAt: c.updatedAt ?? c.createdAt,
          });
          added += 1;
          if (limitHint && items.length >= limitHint) break;
        }
        const next: number | null = res.data.nextSkip ?? null;
        if (next === null || next === cursor || added === 0) break;
        cursor = next;
      }
    }
    return items;
  }

  async exportItem(
    meta: EntityItemMeta,
    options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    return exportSingleConversation({
      queue: this.queue,
      baseDir: "chats",
      meta,
      options,
      signal,
    });
  }
}

class LangdockProjectsAdapter implements EntityAdapter {
  readonly id: EntityModuleId = "projects";
  readonly label = "Projects (Instructions, Files & Chats)";
  readonly tier = 1 as const;

  constructor(private readonly queue: RequestQueue) {}

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    const res = await trpcQuery<ProjectSummary[]>(
      this.queue,
      "projects.getProjectsForUser",
      undefined,
      signal,
    );
    if (res.status === 200 && Array.isArray(res.data)) {
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        detail: `OK (${res.data.length} projects visible).`,
        httpStatus: 200,
      };
    }
    return {
      moduleId: this.id,
      label: this.label,
      status: res.status === 200 ? "schema_changed" : "unavailable",
      detail: `HTTP ${res.status}`,
      httpStatus: res.status,
    };
  }

  async list(signal?: AbortSignal): Promise<EntityItemMeta[]> {
    const res = await trpcQuery<ProjectSummary[]>(
      this.queue,
      "projects.getProjectsForUser",
      undefined,
      signal,
    );
    if (res.status !== 200 || !Array.isArray(res.data)) return [];
    return res.data.map((p) => ({
      id: p.id,
      title: p.name || "Untitled Project",
    }));
  }

  async exportItem(
    meta: EntityItemMeta,
    options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    const files: ExportFileEntry[] = [];
    const projRes = await trpcQuery<ProjectDetail>(
      this.queue,
      "projects.getProject",
      { projectId: meta.id },
      signal,
    );
    const detail = projRes.data;
    const projDir = `projects/${sanitizeFilename(detail?.name || meta.title, 60)}_${meta.id.slice(0, 8)}`;

    if (options.includeRawJson && detail) {
      files.push({
        path: `${projDir}/project.raw.json`,
        content: JSON.stringify(detail, null, 2) + "\n",
      });
    }
    if (options.includeMarkdown && detail?.instruction) {
      files.push({
        path: `${projDir}/instructions.md`,
        content: `# ${detail.name || meta.title}\n\n${detail.instruction}\n`,
      });
    }

    const used = new Set<string>();
    const attachments = detail?.Folder?.Attachments ?? [];
    for (const att of attachments) {
      const safeName = deduplicateFilename(att.name, used);
      const dl = await fetchStorageBinary(
        this.queue,
        buildAttachmentProxyPath(att.id, att.name),
        signal,
      );
      if (dl.bytes) {
        files.push({ path: `${projDir}/files/${safeName}`, content: dl.bytes });
      }
    }

    const chatsRes = await trpcQuery<
      Array<{ id: string; name?: string | null; createdAt?: string; updatedAt?: string }>
    >(
      this.queue,
      "conversation.getConversationsWithPreviews",
      { projectId: meta.id },
      signal,
    );
    const chats = Array.isArray(chatsRes.data) ? chatsRes.data : [];
    for (const c of chats) {
      const chatFiles = await exportSingleConversation({
        queue: this.queue,
        baseDir: `${projDir}/chats`,
        meta: {
          id: c.id,
          title: c.name || "Untitled Project Chat",
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          projectId: meta.id,
          projectName: detail?.name || meta.title,
        },
        options,
        signal,
      });
      files.push(...chatFiles);
    }

    return files;
  }
}

class LangdockSkillsAdapter implements EntityAdapter {
  readonly id: EntityModuleId = "skills";
  readonly label = "Skills (Full ZIP Bundles)";
  readonly tier = 2 as const;

  constructor(private readonly queue: RequestQueue) {}

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    const res = await trpcQuery<{ items?: SkillSummary[] }>(
      this.queue,
      "skills.listSkills",
      { filter: "yours", limit: 1, sortBy: "newest", direction: "forward" },
      signal,
    );
    if (res.status === 200 && res.data && Array.isArray(res.data.items)) {
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        detail: "OK (full ZIP downloads enabled).",
        httpStatus: 200,
      };
    }
    return {
      moduleId: this.id,
      label: this.label,
      status: res.status === 200 ? "schema_changed" : "unavailable",
      detail: `HTTP ${res.status}`,
      httpStatus: res.status,
    };
  }

  async list(signal?: AbortSignal, limitHint?: number): Promise<EntityItemMeta[]> {
    const items: EntityItemMeta[] = [];
    const seen = new Set<string>();
    for (const filter of ["yours", "shared"] as const) {
      if (limitHint && items.length >= limitHint) break;
      let cursor: string | undefined;
      while (true) {
        if (limitHint && items.length >= limitHint) break;
        const res: {
          status: number;
          data: { items?: SkillSummary[]; nextCursor?: string | null } | null;
          raw: unknown;
        } = await trpcQuery<{ items?: SkillSummary[]; nextCursor?: string | null }>(
          this.queue,
          "skills.listSkills",
          { filter, limit: 50, sortBy: "newest", direction: "forward", ...(cursor ? { cursor } : {}) },
          signal,
        );
        if (res.status !== 200 || !res.data?.items) break;
        let added = 0;
        for (const s of res.data.items) {
          if (!s?.id || seen.has(s.id)) continue;
          seen.add(s.id);
          items.push({
            id: s.id,
            title: s.slug || s.name || s.id,
            updatedAt: s.updatedAt,
          });
          added += 1;
          if (limitHint && items.length >= limitHint) break;
        }
        const next: string | undefined = res.data.nextCursor ?? undefined;
        if (!next || next === cursor || added === 0) break;
        cursor = next;
      }
    }
    return items;
  }

  async exportItem(
    meta: EntityItemMeta,
    _options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    const dl = await fetchStorageBinary(this.queue, buildSkillZipPath(meta.id), signal);
    if (!dl.bytes) {
      throw new Error(`Skill ZIP download failed (HTTP ${dl.status})`);
    }
    const name = `${sanitizeFilename(meta.title, 64)}_${meta.id.slice(0, 8)}.zip`;
    return [{ path: `skills/${name}`, content: dl.bytes }];
  }
}

class LangdockLibraryAdapter implements EntityAdapter {
  readonly id: EntityModuleId = "library";
  readonly label = "Library Folders (Raw Files)";
  readonly tier = 2 as const;

  constructor(private readonly queue: RequestQueue) {}

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    const res = await trpcQuery<FolderSummary[]>(this.queue, "folders.getFolders", undefined, signal);
    if (res.status === 200 && Array.isArray(res.data)) {
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        detail: `OK (${res.data.length} Library folders).`,
        httpStatus: 200,
      };
    }
    return {
      moduleId: this.id,
      label: this.label,
      status: "unavailable",
      detail: `HTTP ${res.status}`,
      httpStatus: res.status,
    };
  }

  async list(signal?: AbortSignal): Promise<EntityItemMeta[]> {
    const res = await trpcQuery<FolderSummary[]>(this.queue, "folders.getFolders", undefined, signal);
    if (res.status !== 200 || !Array.isArray(res.data)) return [];
    return res.data.map((f) => ({
      id: f.id,
      title: f.name || "Untitled Folder",
      updatedAt: f.updatedAt,
    }));
  }

  async exportItem(
    meta: EntityItemMeta,
    options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    const files: ExportFileEntry[] = [];
    const res = await trpcQuery<FolderAttachment[]>(
      this.queue,
      "folders.getFolderAttachments",
      { folderId: meta.id },
      signal,
    );
    const dir = `library/${sanitizeFilename(meta.title, 60)}_${meta.id.slice(0, 8)}`;
    const list = Array.isArray(res.data) ? res.data : [];
    if (options.includeRawJson) {
      files.push({ path: `${dir}/_files.json`, content: JSON.stringify(list, null, 2) + "\n" });
    }
    const used = new Set<string>();
    for (const att of list) {
      const safeName = deduplicateFilename(att.name, used);
      const dl = await fetchStorageBinary(
        this.queue,
        buildAttachmentProxyPath(att.id, att.name),
        signal,
      );
      if (dl.bytes) {
        files.push({ path: `${dir}/${safeName}`, content: dl.bytes });
      }
    }
    return files;
  }
}

class SimpleJsonCollectionAdapter implements EntityAdapter {
  constructor(
    readonly id: EntityModuleId,
    readonly label: string,
    readonly tier: 1 | 2 | 3,
    private readonly queue: RequestQueue,
    private readonly procedure: string,
    private readonly input: Record<string, unknown> | undefined,
    private readonly outPath: string,
    readonly featureFlagged?: boolean,
    private readonly requiredProductFlag?: string,
  ) {}

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    if (this.requiredProductFlag) {
      const access = await getProductAccessSet(this.queue, signal);
      if (!access.has(this.requiredProductFlag)) {
        return {
          moduleId: this.id,
          label: this.label,
          status: "unavailable",
          featureFlagged: true,
          detail: `Feature "${this.requiredProductFlag}" is not enabled in your workspace.`,
        };
      }
    }
    const res = await trpcQuery<unknown>(this.queue, this.procedure, this.input, signal);
    if (res.status === 200) {
      const count = Array.isArray(res.data) ? `${res.data.length} items` : "available";
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        featureFlagged: this.featureFlagged,
        detail: `OK (${count}).`,
        httpStatus: 200,
      };
    }
    return {
      moduleId: this.id,
      label: this.label,
      status: "unavailable",
      featureFlagged: this.featureFlagged,
      detail: `HTTP ${res.status}`,
      httpStatus: res.status,
    };
  }

  async list(): Promise<EntityItemMeta[]> {
    return [{ id: "collection", title: this.label }];
  }

  async exportItem(
    _meta: EntityItemMeta,
    _options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    const res = await trpcQuery<unknown>(this.queue, this.procedure, this.input, signal);
    if (res.status !== 200) {
      throw new Error(`Failed reading ${this.procedure} (HTTP ${res.status})`);
    }
    return [{ path: this.outPath, content: JSON.stringify(res.data, null, 2) + "\n" }];
  }
}

export function createDefaultLangdockRegistry(
  queue: RequestQueue = new RequestQueue(),
): ExporterRegistry {
  const registry = new ExporterRegistry();
  registry.register(new LangdockChatsAdapter(queue));
  registry.register(new LangdockProjectsAdapter(queue));
  registry.register(new LangdockSkillsAdapter(queue));
  registry.register(new LangdockLibraryAdapter(queue));
  registry.register(
    new SimpleJsonCollectionAdapter(
      "knowledge",
      "Knowledge Bases (Metadata)",
      2,
      queue,
      "knowledgeFolder.getKnowledgeFolders",
      undefined,
      "knowledge-bases/folders.json",
    ),
  );
  registry.register(
    new SimpleJsonCollectionAdapter(
      "agents",
      "Agents / Assistants",
      2,
      queue,
      "assistants.searchAssistantsForUser",
      {
        limit: 64,
        query: "",
        includeUnnamedAgents: false,
        filter: null,
        orderBy: { uniqueUsers: "desc" },
        includeTemplates: false,
        labelIds: null,
        createdByUserIds: null,
        createdAtFrom: null,
        createdAtTo: null,
        integrationIds: null,
        sharedWithWorkspace: null,
        sharedWithGroupIds: null,
        direction: "forward",
      },
      "agents/agents.json",
    ),
  );
  registry.register(
    new SimpleJsonCollectionAdapter(
      "workflows",
      "Workflows",
      2,
      queue,
      "workflows.getDraftWorkflows",
      undefined,
      "workflows/drafts.json",
    ),
  );
  registry.register(
    new SimpleJsonCollectionAdapter(
      "prompts",
      "Prompt Library",
      2,
      queue,
      "prompt.getPrompts",
      undefined,
      "prompts/prompts.json",
    ),
  );
  registry.register(
    new SimpleJsonCollectionAdapter(
      "automations",
      "Scheduled Tasks",
      2,
      queue,
      "automations.list",
      undefined,
      "automations/scheduled-tasks.json",
    ),
  );
  registry.register(
    new SimpleJsonCollectionAdapter(
      "meetings",
      "Meetings (Notes & Transcripts)",
      3,
      queue,
      "meetings.list",
      { limit: 25, ownedOnly: true, direction: "forward" },
      "meetings/meetings.json",
      true,
      "meetings",
    ),
  );
  registry.register(
    new SimpleJsonCollectionAdapter(
      "apps",
      "Apps (Pilot / Optional)",
      3,
      queue,
      "apps.list",
      undefined,
      "apps/apps.json",
      true,
      "apps",
    ),
  );
  return registry;
}
