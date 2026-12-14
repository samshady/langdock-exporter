import type {
  CanonicalConversation,
  CanonicalMessage,
  CanonicalPart,
} from "../../core/types.js";

export interface LangdockRawPart {
  type?: string;
  text?: string;
  toolCallId?: string;
  input?: unknown;
  output?: unknown;
  state?: string;
  [key: string]: unknown;
}

export interface LangdockRawMessage {
  id?: string;
  role?: string;
  parts?: LangdockRawPart[];
  metadata?: {
    createdAt?: string;
    parentId?: string | null;
    modelName?: string | null;
    modelProvider?: string | null;
    attachments?: Array<{ id?: string; name?: string }> | null;
    hidden?: boolean;
  };
}

export interface LangdockRawConversation {
  id: string;
  name?: string | null;
  createdAt?: string;
  updatedAt?: string;
  projectId?: string | null;
  model?: string | null;
}

function normalizeRole(role?: string): CanonicalMessage["role"] {
  if (role === "user" || role === "assistant" || role === "system" || role === "tool") {
    return role;
  }
  return "assistant";
}

export function normalizeLangdockParts(rawParts: LangdockRawPart[] = []): CanonicalPart[] {
  const out: CanonicalPart[] = [];

  for (const part of rawParts) {
    const type = part.type ?? "unknown";

    if (type === "step-start") {
      continue;
    }
    if (type === "text") {
      out.push({ type: "text", text: typeof part.text === "string" ? part.text : "" });
      continue;
    }
    if (type === "reasoning") {
      out.push({ type: "thinking", text: typeof part.text === "string" ? part.text : "" });
      continue;
    }
    if (type.startsWith("tool-")) {
      const toolName = type.slice("tool-".length) || "tool";
      if (part.input !== undefined) {
        out.push({
          type: "tool_call",
          name: toolName,
          raw: { toolCallId: part.toolCallId, input: part.input },
        });
      }
      if (part.output !== undefined) {
        out.push({
          type: "tool_result",
          name: toolName,
          raw: { toolCallId: part.toolCallId, state: part.state, output: part.output },
        });
      }
      continue;
    }

    out.push({ type: "unknown", raw: part });
  }

  return out;
}

export function normalizeLangdockConversation(params: {
  meta: { id: string; title: string; createdAt?: string; updatedAt?: string; projectId?: string | null; projectName?: string | null };
  detail: LangdockRawConversation | null;
  messages: LangdockRawMessage[];
  attachmentMap?: Map<string, { filename: string; relativePath: string }>;
  rawBundle: unknown;
}): CanonicalConversation {
  const { meta, detail, messages, attachmentMap, rawBundle } = params;
  const canonicalMessages: CanonicalMessage[] = [];
  let detectedModel: string | undefined;

  for (const msg of messages) {
    if (msg.metadata?.hidden) continue;
    const modelLabel = msg.metadata?.modelName ?? undefined;
    if (modelLabel && !detectedModel) detectedModel = modelLabel;

    const parts = normalizeLangdockParts(msg.parts ?? []);
    const msgAttachments = msg.metadata?.attachments ?? [];
    if (Array.isArray(msgAttachments)) {
      for (const att of msgAttachments) {
        const mapped = att.id ? attachmentMap?.get(att.id) : undefined;
        parts.push({
          type: "attachment",
          filename: mapped?.filename ?? att.name ?? att.id ?? "attachment",
          relativePath: mapped?.relativePath,
        });
      }
    }

    canonicalMessages.push({
      id: msg.id ?? `msg-${canonicalMessages.length + 1}`,
      parentId: msg.metadata?.parentId ?? null,
      role: normalizeRole(msg.role),
      createdAt: msg.metadata?.createdAt,
      model: modelLabel,
      parts,
    });
  }

  const title = (detail?.name || meta.title || "Untitled Chat").trim();
  return {
    id: meta.id,
    title,
    sourceVersion: "v1",
    sourceUrl: `https://app.langdock.com/chat/${meta.id}`,
    projectId: detail?.projectId ?? meta.projectId ?? null,
    projectName: meta.projectName ?? null,
    model: detectedModel ?? detail?.model ?? undefined,
    createdAt: detail?.createdAt ?? meta.createdAt,
    updatedAt: detail?.updatedAt ?? meta.updatedAt,
    messages: canonicalMessages,
    raw: rawBundle,
  };
}
