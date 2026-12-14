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

export interface LangdockModuleDescriptor {
  id: EntityModuleId;
  label: string;
  tier: 1 | 2 | 3;
  featureFlagged?: boolean;
  expectedNamespaces: string[];
  notes: string;
}

export const LANGDOCK_MODULES: readonly LangdockModuleDescriptor[] = [
  {
    id: "chats-v1",
    label: "Chats (Classic v1)",
    tier: 1,
    expectedNamespaces: ["conversation.getConversationsWithPreviews", "conversation.getConversationById", "message.getChatMessages"],
    notes: "Classic Langdock conversations, branches, tool calls, and attachments.",
  },
  {
    id: "chats-v2",
    label: "Chats (v2 Sessions)",
    tier: 1,
    expectedNamespaces: ["chat.v2 session procedures (confirm in Phase 0)"],
    notes: "Newer Chat v2 session architecture coexisting with Chat v1 in app.langdock.com.",
  },
  {
    id: "canvas",
    label: "Canvas / Documents",
    tier: 1,
    expectedNamespaces: ["canvas.getAllCanvasFromConversation", "canvas.getAllCanvasVersions", "canvas.getCanvas"],
    notes: "Document editor artifacts and version snapshots.",
  },
  {
    id: "projects",
    label: "Projects",
    tier: 1,
    expectedNamespaces: ["projects.getProjectsForUser", "projects.getProject", "projects.getProjectFolders"],
    notes: "Project instructions, attached files/folders, skills, and project chats.",
  },
  {
    id: "library",
    label: "Library Folders & Recent Files",
    tier: 2,
    expectedNamespaces: ["folders.getFolders", "folders.getFolder", "folders.getFolderAttachments", "attachment.getRecentFiles"],
    notes: "Working Library folders and recent uploaded/generated files.",
  },
  {
    id: "knowledge",
    label: "Knowledge Bases (Raw Files)",
    tier: 2,
    expectedNamespaces: ["knowledgeFolder.*", "/api/storage/..."],
    notes: "Downloads original Knowledge Base files unavailable through the public API.",
  },
  {
    id: "skills",
    label: "Skills (Full ZIP Bundles)",
    tier: 2,
    expectedNamespaces: ["skills.*", "/api/storage/download-skill?skillId=<id>"],
    notes: "Downloads full skill ZIP archives including binary templates and images.",
  },
  {
    id: "agents",
    label: "Agents / Assistants",
    tier: 2,
    expectedNamespaces: ["assistants.*"],
    notes: "User-accessible agent configurations, instructions, and attached references.",
  },
  {
    id: "workflows",
    label: "Workflows",
    tier: 2,
    expectedNamespaces: ["workflows.*"],
    notes: "Workflow node graphs (draft + published) accessible to your user.",
  },
  {
    id: "prompts",
    label: "Prompt Library",
    tier: 2,
    expectedNamespaces: ["prompt.*"],
    notes: "Saved prompts and prompt folders.",
  },
  {
    id: "automations",
    label: "Scheduled Tasks",
    tier: 2,
    expectedNamespaces: ["automations.*"],
    notes: "Personal scheduled agent prompts.",
  },
  {
    id: "meetings",
    label: "Meetings (Notes & Transcripts)",
    tier: 3,
    featureFlagged: true,
    expectedNamespaces: ["meetings.list", "meetings.getEnhancedNotes"],
    notes: "Optional module: auto-skipped cleanly if Meetings is not enabled in your workspace.",
  },
  {
    id: "apps",
    label: "Apps (Pilot / Optional)",
    tier: 3,
    featureFlagged: true,
    expectedNamespaces: ["apps.*"],
    notes: "Optional module: auto-skipped cleanly if Langdock Apps is not rolled out to your account.",
  },
];

// Phase 0 stub adapter: keeps every module safely registered and testable until
// live read-only DevTools schemas are captured and verified.
class Phase0StubAdapter implements EntityAdapter {
  readonly id: EntityModuleId;
  readonly label: string;
  readonly tier: 1 | 2 | 3;
  readonly featureFlagged?: boolean;

  constructor(
    private readonly descriptor: LangdockModuleDescriptor,
    private readonly _queue: RequestQueue,
  ) {
    this.id = descriptor.id;
    this.label = descriptor.label;
    this.tier = descriptor.tier;
    this.featureFlagged = descriptor.featureFlagged;
  }

  async probe(): Promise<ProbeResult> {
    return {
      moduleId: this.id,
      label: this.label,
      status: "phase_0_stub",
      featureFlagged: this.featureFlagged,
      detail: `Awaiting Phase 0 DevTools schema capture (${this.descriptor.expectedNamespaces.join(", ")}).`,
    };
  }

  async list(): Promise<EntityItemMeta[]> {
    return [];
  }

  async exportItem(
    _meta: EntityItemMeta,
    _options: ExportOptions,
  ): Promise<ExportFileEntry[]> {
    return [];
  }
}

export function createDefaultLangdockRegistry(
  queue: RequestQueue = new RequestQueue(),
): ExporterRegistry {
  const registry = new ExporterRegistry();
  for (const descriptor of LANGDOCK_MODULES) {
    registry.register(new Phase0StubAdapter(descriptor, queue));
  }
  return registry;
}
