import type { CanonicalConversation, CanonicalPart } from "../core/types.js";

const UTF8_ENCODER = new TextEncoder();

// Cross-OS and Chromium File System Access API safe filename sanitizer (preserving German umlauts & Unicode).
// Enforces both UTF-16 code-unit limit (<=150) and UTF-8 byte limit (<=240) without splitting code points.
export function sanitizeFilename(
  name: string,
  maxLength: number = 80,
  maxBytes: number = 220,
): string {
  const cleaned = name
    // Strip illegal OS chars, tilde (rejected by Chromium FS Access API), and invisible/control Unicode.
    .replace(/[<>:"/\\|?*~\u0000-\u001F\u007F]/g, "-")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "");

  const fallback = cleaned.length > 0 ? cleaned : "untitled";
  let out = "";
  let byteCount = 0;

  for (const ch of fallback) {
    if (out.length + ch.length > maxLength) break;
    const chBytes = UTF8_ENCODER.encode(ch).length;
    if (byteCount + chBytes > maxBytes) break;
    out += ch;
    byteCount += chBytes;
  }

  return out.trim() || "untitled";
}

export function deduplicateFilename(filename: string, used: Set<string>): string {
  const safe = sanitizeFilename(filename, 140, 220);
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

// Encodes relative file paths for Markdown links, escaping "(" and ")" so names like
// "Workshop_Notizen (2).md" never break Markdown link syntax (pattern from chatgpt-exporter).
export function toMarkdownHref(relativePath: string): string {
  return relativePath
    .split("/")
    .map((seg) =>
      seg === "." || seg === ".."
        ? seg
        : encodeURIComponent(seg)
            .replace(/\(/g, "%28")
            .replace(/\)/g, "%29"),
    )
    .join("/");
}

// Dynamic code fence length (max(3, longestBacktickRun + 1)) so nested ``` blocks never break Markdown.
export function wrapCodeFence(content: string, lang: string = ""): string {
  let maxRun = 0;
  for (const m of content.matchAll(/`+/g)) {
    if (m[0].length > maxRun) maxRun = m[0].length;
  }
  const fence = "`".repeat(Math.max(3, maxRun + 1));
  return `${fence}${lang}\n${content}\n${fence}`;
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
        wrapCodeFence(JSON.stringify(part.raw ?? part.text ?? {}, null, 2), "json"),
        "",
        "</details>",
      ].join("\n");
    case "tool_result":
      return [
        "<details>",
        `<summary>Tool result: ${part.name ?? "tool"}</summary>`,
        "",
        wrapCodeFence(JSON.stringify(part.raw ?? part.text ?? {}, null, 2), "json"),
        "",
        "</details>",
      ].join("\n");
    case "artifact":
      return [
        `> **Artifact:** ${part.name ?? part.filename ?? "Document"}`,
        part.relativePath
          ? `> File: [${part.filename ?? part.name ?? "open"}](${toMarkdownHref(part.relativePath)})`
          : "",
        part.text ? `\n${part.text}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    case "attachment": {
      const label = part.filename ?? part.name ?? "attachment";
      const target = toMarkdownHref(part.relativePath ?? label);
      return `Attachment: [${label}](${target})`;
    }
    default:
      return [
        "<details>",
        "<summary>Unrecognized block (preserved as raw JSON)</summary>",
        "",
        wrapCodeFence(JSON.stringify(part.raw ?? part, null, 2), "json"),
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
