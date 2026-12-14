import type { CanonicalConversation, CanonicalPart } from "../core/types.js";

export function sanitizeFilename(name: string, maxLength: number = 80): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "");
  const fallback = cleaned.length > 0 ? cleaned : "untitled";
  return fallback.slice(0, maxLength).trim();
}

export function deduplicateFilename(filename: string, used: Set<string>): string {
  const safe = sanitizeFilename(filename, 120);
  if (!used.has(safe.toLowerCase())) {
    used.add(safe.toLowerCase());
    return safe;
  }
  const dot = safe.lastIndexOf(".");
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : "";
  let n = 1;
  while (true) {
    const candidate = `${stem}-${n}${ext}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
    n += 1;
  }
}

function yamlScalar(value: string): string {
  return JSON.stringify(value);
}

function renderPart(part: CanonicalPart): string {
  switch (part.type) {
    case "text":
      return part.text ?? "";
    case "thinking":
      return [
        "<details>",
        "<summary>Reasoning</summary>",
        "",
        part.text ?? "",
        "",
        "</details>",
      ].join("\n");
    case "tool_call":
      return [
        "<details>",
        `<summary>Tool call: ${part.name ?? "tool"}</summary>`,
        "",
        "```json",
        JSON.stringify(part.raw ?? part.text ?? {}, null, 2),
        "```",
        "",
        "</details>",
      ].join("\n");
    case "tool_result":
      return [
        "<details>",
        `<summary>Tool result: ${part.name ?? "tool"}</summary>`,
        "",
        "```json",
        JSON.stringify(part.raw ?? part.text ?? {}, null, 2),
        "```",
        "",
        "</details>",
      ].join("\n");
    case "artifact":
      return [
        `> **Artifact:** ${part.name ?? part.filename ?? "Document"}`,
        part.relativePath ? `> File: [${part.filename ?? part.name ?? "open"}](${part.relativePath})` : "",
        part.text ? `\n${part.text}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    case "attachment": {
      const label = part.filename ?? part.name ?? "attachment";
      const target = part.relativePath ?? label;
      return `Attachment: [${label}](${target})`;
    }
    default:
      return [
        "<details>",
        "<summary>Unrecognized block (preserved as raw JSON)</summary>",
        "",
        "```json",
        JSON.stringify(part.raw ?? part, null, 2),
        "```",
        "",
        "</details>",
      ].join("\n");
  }
}

export function formatConversationMarkdown(
  conv: CanonicalConversation,
  exportedAt: string = new Date().toISOString(),
): string {
  const frontmatter: string[] = [
    "---",
    `title: ${yamlScalar(conv.title)}`,
    `id: ${yamlScalar(conv.id)}`,
    `platform: "langdock"`,
    `chat_version: ${yamlScalar(conv.sourceVersion)}`,
  ];

  if (conv.sourceUrl) frontmatter.push(`source: ${yamlScalar(conv.sourceUrl)}`);
  if (conv.projectName) frontmatter.push(`project: ${yamlScalar(conv.projectName)}`);
  if (conv.projectId) frontmatter.push(`project_id: ${yamlScalar(conv.projectId)}`);
  if (conv.model) frontmatter.push(`model: ${yamlScalar(conv.model)}`);
  if (conv.createdAt) frontmatter.push(`created: ${yamlScalar(conv.createdAt)}`);
  if (conv.updatedAt) frontmatter.push(`updated: ${yamlScalar(conv.updatedAt)}`);
  frontmatter.push(`exported: ${yamlScalar(exportedAt)}`);
  if (conv.tags && conv.tags.length > 0) {
    frontmatter.push(`tags: [${conv.tags.map(yamlScalar).join(", ")}]`);
  }
  frontmatter.push("---", "");

  const body: string[] = [`# ${conv.title}`, ""];

  for (const msg of conv.messages) {
    const roleLabel =
      msg.role === "user"
        ? "User"
        : msg.role === "assistant"
          ? `Assistant${msg.model ? ` (${msg.model})` : ""}`
          : msg.role === "system"
            ? "System"
            : "Tool";
    const meta = msg.createdAt ? ` _(${msg.createdAt})_` : "";
    body.push(`## ${roleLabel}${meta}`, "");
    for (const part of msg.parts) {
      const rendered = renderPart(part).trim();
      if (rendered) {
        body.push(rendered, "");
      }
    }
  }

  return [...frontmatter, ...body].join("\n").trimEnd() + "\n";
}
