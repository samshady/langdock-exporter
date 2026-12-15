export type EntityModuleId =
  | "chats-v1"
  | "chats-v2"
  | "canvas"
  | "projects"
  | "library"
  | "knowledge"
  | "skills"
  | "agents"
  | "workflows"
  | "prompts"
  | "automations"
  | "meetings"
  | "apps";

export type ProbeStatus =
  | "available"
  | "unavailable"
  | "schema_changed"
  | "phase_0_stub";

export interface ProbeResult {
  moduleId: EntityModuleId;
  label: string;
  status: ProbeStatus;
  featureFlagged?: boolean;
  detail: string;
  httpStatus?: number;
}

export interface CanonicalPart {
  type: "text" | "thinking" | "tool_call" | "tool_result" | "artifact" | "attachment" | "unknown";
  text?: string;
  name?: string;
  mimeType?: string;
  filename?: string;
  relativePath?: string;
  raw?: unknown;
}

export interface CanonicalMessage {
  id: string;
  parentId?: string | null;
  role: "user" | "assistant" | "system" | "tool";
  createdAt?: string;
  model?: string;
  parts: CanonicalPart[];
}

export interface CanonicalConversation {
  id: string;
  title: string;
  sourceVersion: "v1" | "v2";
  sourceUrl?: string;
  projectId?: string | null;
  projectName?: string | null;
  model?: string;
  createdAt?: string;
  updatedAt?: string;
  tags?: string[];
  messages: CanonicalMessage[];
  raw: unknown;
}

export interface ExportFileEntry {
  path: string;
  content: string | Uint8Array;
}

export interface EntityItemMeta {
  id: string;
  title: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SyncIndexEntry {
  updatedAt?: string;
  exportedAt: string;
  files: string[];
}

export type SyncIndex = Record<string, SyncIndexEntry>;

export interface ExportOptions {
  modules: EntityModuleId[];
  dryRun: boolean;
  incremental: boolean;
  includeRawJson: boolean;
  includeMarkdown: boolean;
  maxItemsPerModule?: number;
  currentEntityId?: string;
  sinceIso?: string;
}

export interface ExportErrorRecord {
  moduleId: EntityModuleId;
  itemId?: string;
  message: string;
  httpStatus?: number;
}

export interface ExportModuleSummary {
  moduleId: EntityModuleId;
  probeStatus: ProbeStatus;
  listed: number;
  exported: number;
  skippedUnchanged: number;
  failed: number;
}

export interface ExportReport {
  startedAt: string;
  finishedAt: string;
  dryRun: boolean;
  cancelled: boolean;
  abortedByFatalError?: string;
  appRelease?: string;
  modules: ExportModuleSummary[];
  errors: ExportErrorRecord[];
}

export interface ExportProgress {
  phase: "preflight" | "listing" | "exporting" | "rate_limited" | "packaging" | "done" | "cancelled";
  moduleId?: EntityModuleId;
  completed: number;
  total: number;
  message: string;
  rateLimitWaitMs?: number;
  etaSeconds?: number;
}

export interface EntityAdapter {
  readonly id: EntityModuleId;
  readonly label: string;
  readonly tier: 1 | 2 | 3;
  readonly featureFlagged?: boolean;
  probe(signal?: AbortSignal): Promise<ProbeResult>;
  list(signal?: AbortSignal, limitHint?: number): Promise<EntityItemMeta[]>;
  exportItem(
    meta: EntityItemMeta,
    options: ExportOptions,
    signal?: AbortSignal,
  ): Promise<ExportFileEntry[]>;
}
