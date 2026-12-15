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
    label: "Chats",
    tier: 1,
    notes: "Your conversations, Canvas documents, and uploaded or generated files.",
  },
  {
    id: "projects",
    label: "Projects",
    tier: 1,
    notes: "Project instructions, attached files, and project chats.",
  },
  {
    id: "library",
    label: "Library files",
    tier: 2,
    notes: "Your saved Library folders and original files.",
  },
  {
    id: "prompts",
    label: "Prompt library",
    tier: 2,
    notes: "Your private, shared, and folder-grouped prompts.",
  },
  {
    id: "agents",
    label: "Agents",
    tier: 2,
    notes: "Custom assistants you have access to, with readable instructions.",
  },
  {
    id: "skills",
    label: "Skills",
    tier: 2,
    notes: "Complete downloadable skill packages (.zip), including templates and assets.",
  },
  {
    id: "workflows",
    label: "Workflows",
    tier: 2,
    notes: "Your draft and shared workflows with their complete step definitions.",
  },
  {
    id: "knowledge",
    label: "Knowledge bases",
    tier: 2,
    notes: "Knowledge base folders and all uploaded files.",
  },
  {
    id: "automations",
    label: "Scheduled tasks",
    tier: 2,
    notes: "Your recurring scheduled prompts.",
  },
  {
    id: "meetings",
    label: "Meetings",
    tier: 3,
    featureFlagged: true,
    notes: "Enhanced meeting notes and speaker-labeled transcripts, if enabled in your workspace.",
  },
  {
    id: "apps",
    label: "Apps",
    tier: 3,
    featureFlagged: true,
    notes: "Langdock Apps you have access to, if enabled in your workspace.",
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

interface ProjectAttachment {
  id: string;
  name: string;
  mimeType?: string;
  fileSize?: number;
}

interface ProjectDetail {
  id: string;
  name?: string;
  description?: string | null;
  instruction?: string | null;
  Attachment?: ProjectAttachment[] | null;
  Folder?: {
    id?: string;
    name?: string;
    Attachments?: ProjectAttachment[];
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

interface KnowledgeFolderSummary {
  id: string;
  name?: string;
  description?: string | null;
  updatedAt?: string;
  attachmentCount?: number;
}

interface AssistantSummary {
  id: string;
  name?: string;
  description?: string | null;
  instruction?: string | null;
  updatedAt?: string;
}

interface WorkflowSummary {
  id: string;
  name?: string;
  updatedAt?: string;
}

interface MeetingSummary {
  id: string;
  title?: string;
  startedAt?: string;
  updatedAt?: string;
}

interface MeetingTranscript {
  segments?: Array<{
    speaker?: string;
    speakerId?: string;
    text?: string;
    startTime?: number;
  }>;
  speakerNames?: Record<string, string>;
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

  const resolvedTitle =
    detailRes.data?.name || (meta.title !== meta.id ? meta.title : "Untitled Chat");
  const datePrefix = (
    detailRes.data?.updatedAt ||
    meta.updatedAt ||
    detailRes.data?.createdAt ||
    meta.createdAt ||
    new Date().toISOString()
  ).slice(0, 10);
  const folderName = `${datePrefix}_${sanitizeFilename(resolvedTitle, 60)}_${meta.id.slice(0, 8)}`;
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
    meta: { ...meta, title: resolvedTitle },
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
            createdAt: c.createdAt,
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
    const title = detail?.name || (meta.title !== meta.id ? meta.title : "Untitled Project");
    const projDir = `projects/${sanitizeFilename(title, 60)}_${meta.id.slice(0, 8)}`;

    if (options.includeRawJson && detail) {
      files.push({
        path: `${projDir}/project.raw.json`,
        content: JSON.stringify(detail, null, 2) + "\n",
      });
    }
    if (options.includeMarkdown && detail?.instruction) {
      files.push({
        path: `${projDir}/instructions.md`,
        content: `# ${title}\n\n${detail.instruction}\n`,
      });
    }

    const used = new Set<string>();
    const seenAttIds = new Set<string>();
    const attachments: ProjectAttachment[] = [];
    for (const att of [...(detail?.Folder?.Attachments ?? []), ...(detail?.Attachment ?? [])]) {
      if (!att?.id || !att?.name || seenAttIds.has(att.id)) continue;
      seenAttIds.add(att.id);
      attachments.push(att);
    }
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

    type ProjectChatItem = {
      id: string;
      name?: string | null;
      createdAt?: string;
      updatedAt?: string;
    };
    type ProjectChatsResponse =
      | ProjectChatItem[]
      | {
          conversations?: ProjectChatItem[];
          items?: ProjectChatItem[];
          nextCursor?: string | number | null;
          nextSkip?: number | null;
        };

    const projectChats: ProjectChatItem[] = [];
    const seenChatIds = new Set<string>();
    let chatCursor: string | number | undefined;
    while (true) {
      const chatsRes: { status: number; data: ProjectChatsResponse | null; raw: unknown } =
        await trpcQuery<ProjectChatsResponse>(
          this.queue,
          "conversation.getConversationsWithPreviews",
          chatCursor === undefined
            ? { projectId: meta.id, limit: 25 }
            : { projectId: meta.id, limit: 25, cursor: chatCursor },
          signal,
        );
      if (chatsRes.status !== 200 || !chatsRes.data) break;
      const page: ProjectChatItem[] = Array.isArray(chatsRes.data)
        ? chatsRes.data
        : (chatsRes.data.conversations ?? chatsRes.data.items ?? []);
      let added = 0;
      for (const c of page) {
        if (!c?.id || seenChatIds.has(c.id)) continue;
        seenChatIds.add(c.id);
        projectChats.push(c);
        added += 1;
      }
      const next: string | number | undefined = !Array.isArray(chatsRes.data)
        ? (chatsRes.data.nextCursor ?? chatsRes.data.nextSkip ?? undefined)
        : undefined;
      if (next === undefined || next === chatCursor || added === 0) break;
      chatCursor = next;
    }

    for (const c of projectChats) {
      const chatFiles = await exportSingleConversation({
        queue: this.queue,
        baseDir: `${projDir}/chats`,
        meta: {
          id: c.id,
          title: c.name || "Untitled Project Chat",
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          projectId: meta.id,
          projectName: title,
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
      throw new Error(`Skill ZIP download failed (${dl.skippedReason ?? `HTTP ${dl.status}`})`);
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

class LangdockKnowledgeAdapter implements EntityAdapter {
  readonly id: EntityModuleId = "knowledge";
  readonly label = "Knowledge Bases (Details & Metadata)";
  readonly tier = 2 as const;

  constructor(private readonly queue: RequestQueue) {}

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    const res = await trpcQuery<KnowledgeFolderSummary[]>(
      this.queue,
      "knowledgeFolder.getKnowledgeFolders",
      undefined,
      signal,
    );
    if (res.status === 200 && Array.isArray(res.data)) {
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        detail: `OK (${res.data.length} knowledge bases).`,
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
    const res = await trpcQuery<KnowledgeFolderSummary[]>(
      this.queue,
      "knowledgeFolder.getKnowledgeFolders",
      undefined,
      signal,
    );
    if (res.status !== 200 || !Array.isArray(res.data)) return [];
    return res.data.map((k) => ({
      id: k.id,
      title: k.name || "Untitled Knowledge Base",
      updatedAt: k.updatedAt,
    }));
  }

  async exportItem(
    meta: EntityItemMeta,
    options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    const files: ExportFileEntry[] = [];
    const detail = await trpcQuery<Record<string, unknown>>(
      this.queue,
      "knowledgeFolder.getKnowledgeFolder",
      { knowledgeFolderId: meta.id },
      signal,
    );
    const slug = `${sanitizeFilename(meta.title, 60)}_${meta.id.slice(0, 8)}`;
    const dir = `knowledge-bases/${slug}`;
    files.push({
      path: `${dir}/kb.json`,
      content: JSON.stringify(detail.data ?? meta, null, 2) + "\n",
    });

    type KbAttachment = {
      id: string;
      name: string;
      type?: string;
      mimeType?: string;
      fileSize?: number;
      url?: string | null;
      path?: string | null;
      createdAt?: string;
    };
    type KbSearchResponse = {
      attachments?: KbAttachment[];
      nextSkip?: number | null;
      totalCount?: number;
    };

    const allAttachments: KbAttachment[] = [];
    const seenIds = new Set<string>();
    let cursor: number | undefined;
    while (true) {
      const pageRes: { status: number; data: KbSearchResponse | null; raw: unknown } =
        await trpcQuery<KbSearchResponse>(
          this.queue,
          "knowledgeFolder.searchAttachmentsOfKnowledgeFolders",
          cursor === undefined
            ? { knowledgeFolderId: meta.id, limit: 50 }
            : { knowledgeFolderId: meta.id, limit: 50, cursor },
          signal,
        );
      if (pageRes.status !== 200 || !pageRes.data?.attachments) break;
      let added = 0;
      for (const att of pageRes.data.attachments) {
        if (!att?.id || seenIds.has(att.id)) continue;
        seenIds.add(att.id);
        allAttachments.push(att);
        added += 1;
      }
      const next: number | undefined = pageRes.data.nextSkip ?? undefined;
      if (next === undefined || next === cursor || added === 0) break;
      cursor = next;
    }

    if (options.includeRawJson && allAttachments.length > 0) {
      files.push({
        path: `${dir}/_files.json`,
        content: JSON.stringify(allAttachments, null, 2) + "\n",
      });
    }

    const used = new Set<string>();
    for (const att of allAttachments) {
      if (!att.id || !att.name) continue;
      const safeName = deduplicateFilename(att.name, used);
      const dl = await fetchStorageBinary(
        this.queue,
        buildAttachmentProxyPath(att.id, att.name),
        signal,
      );
      if (dl.bytes) {
        files.push({ path: `${dir}/files/${safeName}`, content: dl.bytes });
      }
    }

    return files;
  }
}

class LangdockAgentsAdapter implements EntityAdapter {
  readonly id: EntityModuleId = "agents";
  readonly label = "Agents (Instructions & Config)";
  readonly tier = 2 as const;
  private cachedAgents = new Map<string, AssistantSummary>();

  constructor(private readonly queue: RequestQueue) {}

  private searchInput(limit: number, cursor?: string): Record<string, unknown> {
    // Optional filter fields must be omitted (not null) to pass Langdock's Zod schema.
    return {
      limit,
      query: "",
      includeUnnamedAgents: false,
      orderBy: { uniqueUsers: "desc" },
      includeTemplates: false,
      direction: "forward",
      ...(cursor ? { cursor } : {}),
    };
  }

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    const res = await trpcQuery<unknown>(
      this.queue,
      "assistants.searchAssistantsForUser",
      this.searchInput(1),
      signal,
    );
    if (res.status === 200) {
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        detail: "OK (user-accessible agents reachable).",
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

  async list(signal?: AbortSignal, limitHint?: number): Promise<EntityItemMeta[]> {
    this.cachedAgents.clear();
    const items: EntityItemMeta[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;

    while (true) {
      if (limitHint && items.length >= limitHint) break;
      const res: {
        status: number;
        data: { items?: AssistantSummary[]; assistants?: AssistantSummary[]; nextCursor?: string | null } | AssistantSummary[] | null;
        raw: unknown;
      } = await trpcQuery(
        this.queue,
        "assistants.searchAssistantsForUser",
        this.searchInput(64, cursor),
        signal,
      );
      if (res.status !== 200 || !res.data) break;
      const page: AssistantSummary[] = Array.isArray(res.data)
        ? res.data
        : (res.data.items ?? res.data.assistants ?? []);
      let added = 0;
      for (const a of page) {
        if (!a?.id || seen.has(a.id)) continue;
        seen.add(a.id);
        this.cachedAgents.set(a.id, a);
        items.push({
          id: a.id,
          title: a.name || "Untitled Agent",
          updatedAt: a.updatedAt,
        });
        added += 1;
        if (limitHint && items.length >= limitHint) break;
      }
      const next: string | undefined = !Array.isArray(res.data)
        ? (res.data.nextCursor ?? undefined)
        : undefined;
      if (!next || next === cursor || added === 0) break;
      cursor = next;
    }

    return items;
  }

  async exportItem(
    meta: EntityItemMeta,
    options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    const files: ExportFileEntry[] = [];
    const cached = this.cachedAgents.get(meta.id);
    const detailRes = await trpcQuery<Record<string, unknown>>(
      this.queue,
      "assistants.getAssistant",
      { assistantId: meta.id },
      signal,
    );
    const record = (detailRes.status === 200 && detailRes.data) ? detailRes.data : cached ?? meta;
    const dir = `agents/${sanitizeFilename(meta.title, 60)}_${meta.id.slice(0, 8)}`;

    if (options.includeRawJson) {
      files.push({
        path: `${dir}/agent.raw.json`,
        content: JSON.stringify(record, null, 2) + "\n",
      });
    }
    const instruction =
      typeof (record as { instruction?: unknown }).instruction === "string"
        ? (record as { instruction: string }).instruction
        : "";
    if (options.includeMarkdown) {
      const desc =
        typeof (record as { description?: unknown }).description === "string"
          ? (record as { description: string }).description
          : "";
      files.push({
        path: `${dir}/instructions.md`,
        content: [
          `# ${meta.title}`,
          "",
          desc ? `> ${desc}\n` : "",
          instruction || "_No instructions returned for this agent._",
          "",
        ].join("\n"),
      });
    }
    return files;
  }
}

class LangdockWorkflowsAdapter implements EntityAdapter {
  readonly id: EntityModuleId = "workflows";
  readonly label = "Workflows (Full Graphs)";
  readonly tier = 2 as const;

  constructor(private readonly queue: RequestQueue) {}

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    const res = await trpcQuery<WorkflowSummary[]>(
      this.queue,
      "workflows.getDraftWorkflows",
      undefined,
      signal,
    );
    if (res.status === 200) {
      const count = Array.isArray(res.data) ? res.data.length : 0;
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        detail: `OK (${count} draft workflows + shared workflows).`,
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
    const [drafts, shared] = [
      await trpcQuery<WorkflowSummary[]>(this.queue, "workflows.getDraftWorkflows", undefined, signal),
      await trpcQuery<WorkflowSummary[]>(this.queue, "workflows.getSharedWorkflows", undefined, signal),
    ];
    const combined = [
      ...(Array.isArray(drafts.data) ? drafts.data : []),
      ...(Array.isArray(shared.data) ? shared.data : []),
    ];
    const seen = new Set<string>();
    const out: EntityItemMeta[] = [];
    for (const w of combined) {
      if (!w?.id || seen.has(w.id)) continue;
      seen.add(w.id);
      out.push({
        id: w.id,
        title: w.name || "Untitled Workflow",
        updatedAt: w.updatedAt,
      });
    }
    return out;
  }

  async exportItem(
    meta: EntityItemMeta,
    options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    // getWorkflowCanvas returns the full workflow graph (nodes, edges, versions, integrations, callInterface).
    const canvasRes = await trpcQuery<Record<string, unknown>>(
      this.queue,
      "workflows.getWorkflowCanvas",
      { workflowId: meta.id },
      signal,
    );
    let payload: Record<string, unknown> | null =
      canvasRes.status === 200 && canvasRes.data ? canvasRes.data : null;

    if (!payload) {
      const fallbackRes = await trpcQuery<Record<string, unknown>>(
        this.queue,
        "workflows.getWorkflow",
        { workflowId: meta.id },
        signal,
      );
      if (fallbackRes.status !== 200 || !fallbackRes.data) {
        throw new Error(`Failed to fetch workflow detail (HTTP ${canvasRes.status})`);
      }
      payload = fallbackRes.data;
    }

    const baseName = `${sanitizeFilename(meta.title, 60)}_${meta.id.slice(0, 8)}`;
    const files: ExportFileEntry[] = [
      {
        path: `workflows/${baseName}.json`,
        content: JSON.stringify(payload, null, 2) + "\n",
      },
    ];

    if (options.includeMarkdown) {
      const nodes = Array.isArray(payload.nodes)
        ? (payload.nodes as Array<{ id?: string; type?: string; data?: { label?: string; name?: string; title?: string } }>)
        : [];
      const edges = Array.isArray(payload.edges) ? payload.edges : [];
      const desc = typeof payload.description === "string" ? payload.description : "";
      const status = typeof payload.status === "string" ? payload.status : "unknown";
      const lines = [
        `# ${meta.title}`,
        "",
        `- **Status:** ${status}`,
        `- **Steps (nodes):** ${nodes.length}`,
        `- **Connections (edges):** ${edges.length}`,
      ];
      if (desc) {
        lines.push("", desc);
      }
      if (nodes.length > 0) {
        lines.push("", "## Steps", "");
        for (let i = 0; i < nodes.length; i += 1) {
          const n = nodes[i];
          const label = n?.data?.label || n?.data?.name || n?.data?.title || n?.id || `Step ${i + 1}`;
          const kind = n?.type ? ` (\`${n.type}\`)` : "";
          lines.push(`${i + 1}. ${label}${kind}`);
        }
      }
      lines.push("");
      files.push({
        path: `workflows/${baseName}.md`,
        content: lines.join("\n"),
      });
    }

    return files;
  }
}

class LangdockPromptsAdapter implements EntityAdapter {
  readonly id: EntityModuleId = "prompts";
  readonly label = "Prompt Library (Markdown & JSON)";
  readonly tier = 2 as const;

  constructor(private readonly queue: RequestQueue) {}

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    const res = await trpcQuery<Record<string, unknown>>(
      this.queue,
      "prompt.getPrompts",
      undefined,
      signal,
    );
    if (res.status === 200 && res.data && typeof res.data === "object") {
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        detail: `OK (${Object.keys(res.data).length} prompt groups).`,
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

  async list(): Promise<EntityItemMeta[]> {
    return [{ id: "prompt-library", title: "Prompt Library" }];
  }

  async exportItem(
    _meta: EntityItemMeta,
    options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    const res = await trpcQuery<Record<string, unknown>>(
      this.queue,
      "prompt.getPrompts",
      undefined,
      signal,
    );
    if (res.status !== 200 || !res.data) {
      throw new Error(`Failed to fetch prompts (HTTP ${res.status})`);
    }
    const files: ExportFileEntry[] = [];
    if (options.includeRawJson) {
      files.push({
        path: "prompts/prompts.raw.json",
        content: JSON.stringify(res.data, null, 2) + "\n",
      });
    }
    if (options.includeMarkdown) {
      type PromptEntry = {
        id?: string;
        title?: string;
        name?: string;
        prompt?: string;
        content?: string;
        text?: string;
      };
      const usedFolders = new Set<string>();
      for (const [groupKey, rawGroup] of Object.entries(res.data)) {
        const groupObj =
          rawGroup && typeof rawGroup === "object" && !Array.isArray(rawGroup)
            ? (rawGroup as { name?: string; prompts?: unknown })
            : null;
        const rawItems = Array.isArray(rawGroup)
          ? rawGroup
          : Array.isArray(groupObj?.prompts)
            ? groupObj.prompts
            : [];
        if (rawItems.length === 0) continue;

        const used = new Set<string>();
        const folderLabel = groupObj?.name?.trim() || groupKey;
        const groupDir = deduplicateFilename(sanitizeFilename(folderLabel, 48), usedFolders);
        for (const p of rawItems as PromptEntry[]) {
          const title = p.title || p.name || p.id || "prompt";
          const body = p.prompt || p.content || p.text || JSON.stringify(p, null, 2);
          const fileName = deduplicateFilename(`${sanitizeFilename(title, 60)}.md`, used);
          files.push({
            path: `prompts/${groupDir}/${fileName}`,
            content: `# ${title}\n\n${body}\n`,
          });
        }
      }
    }
    return files;
  }
}

class LangdockMeetingsAdapter implements EntityAdapter {
  readonly id: EntityModuleId = "meetings";
  readonly label = "Meetings (Notes & Transcripts)";
  readonly tier = 3 as const;
  readonly featureFlagged = true;

  constructor(private readonly queue: RequestQueue) {}

  async probe(signal?: AbortSignal): Promise<ProbeResult> {
    const access = await getProductAccessSet(this.queue, signal);
    if (!access.has("meetings")) {
      return {
        moduleId: this.id,
        label: this.label,
        status: "unavailable",
        featureFlagged: true,
        detail: "Meetings is not enabled in your workspace.",
      };
    }
    const res = await trpcQuery<{ items?: MeetingSummary[] }>(
      this.queue,
      "meetings.list",
      { limit: 1, ownedOnly: true, direction: "forward" },
      signal,
    );
    if (res.status === 200) {
      return {
        moduleId: this.id,
        label: this.label,
        status: "available",
        featureFlagged: true,
        detail: "OK (notes and transcripts enabled).",
        httpStatus: 200,
      };
    }
    return {
      moduleId: this.id,
      label: this.label,
      status: "unavailable",
      featureFlagged: true,
      detail: `HTTP ${res.status}`,
      httpStatus: res.status,
    };
  }

  async list(signal?: AbortSignal, limitHint?: number): Promise<EntityItemMeta[]> {
    const items: EntityItemMeta[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;

    while (true) {
      if (limitHint && items.length >= limitHint) break;
      const res: {
        status: number;
        data: { items?: MeetingSummary[]; nextCursor?: string | null } | null;
        raw: unknown;
      } = await trpcQuery(
        this.queue,
        "meetings.list",
        { limit: 25, ownedOnly: true, direction: "forward", ...(cursor ? { cursor } : {}) },
        signal,
      );
      if (res.status !== 200 || !res.data?.items) break;
      let added = 0;
      for (const m of res.data.items) {
        if (!m?.id || seen.has(m.id)) continue;
        seen.add(m.id);
        items.push({
          id: m.id,
          title: m.title || "Untitled Meeting",
          createdAt: m.startedAt,
          updatedAt: m.updatedAt ?? m.startedAt,
        });
        added += 1;
        if (limitHint && items.length >= limitHint) break;
      }
      const next: string | undefined = res.data.nextCursor ?? undefined;
      if (!next || next === cursor || added === 0) break;
      cursor = next;
    }
    return items;
  }

  async exportItem(
    meta: EntityItemMeta,
    options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]> {
    const files: ExportFileEntry[] = [];
    const detail = await trpcQuery<Record<string, unknown>>(
      this.queue,
      "meetings.get",
      { meetingId: meta.id },
      signal,
    );
    const notes = await trpcQuery<{ content?: string }>(
      this.queue,
      "meetings.getEnhancedNotes",
      { meetingId: meta.id },
      signal,
    );
    const transcript = await trpcQuery<MeetingTranscript>(
      this.queue,
      "meetings.getTranscript",
      { meetingId: meta.id },
      signal,
    );

    const datePrefix = (meta.createdAt || meta.updatedAt || new Date().toISOString()).slice(0, 10);
    const dir = `meetings/${datePrefix}_${sanitizeFilename(meta.title, 60)}_${meta.id.slice(0, 8)}`;

    if (options.includeRawJson) {
      files.push({
        path: `${dir}/meeting.raw.json`,
        content:
          JSON.stringify(
            {
              meeting: detail.data,
              enhancedNotes: notes.data,
              transcript: transcript.data,
            },
            null,
            2,
          ) + "\n",
      });
    }

    if (options.includeMarkdown && notes.data?.content) {
      files.push({
        path: `${dir}/notes.md`,
        content: `# ${meta.title}\n\n${notes.data.content}\n`,
      });
    }

    if (options.includeMarkdown && Array.isArray(transcript.data?.segments)) {
      const names = transcript.data.speakerNames ?? {};
      const lines = [`# Transcript: ${meta.title}`, ""];
      for (const seg of transcript.data.segments) {
        const speaker =
          (seg.speakerId && names[seg.speakerId]) ||
          seg.speaker ||
          seg.speakerId ||
          "Speaker";
        if (seg.text) {
          lines.push(`**${speaker}:** ${seg.text}`, "");
        }
      }
      files.push({ path: `${dir}/transcript.md`, content: lines.join("\n") });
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
  registry.register(new LangdockAgentsAdapter(queue));
  registry.register(new LangdockWorkflowsAdapter(queue));
  registry.register(new LangdockPromptsAdapter(queue));
  registry.register(new LangdockKnowledgeAdapter(queue));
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
  registry.register(new LangdockMeetingsAdapter(queue));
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
