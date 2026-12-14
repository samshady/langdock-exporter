import { describe, expect, it } from "vitest";
import chatSample from "../fixtures/sanitized/chat-sample.json";
import {
  normalizeLangdockConversation,
  type LangdockRawConversation,
  type LangdockRawMessage,
} from "../src/adapters/langdock/normalizer.js";
import {
  buildAttachmentProxyPath,
  buildSkillZipPath,
  buildTrpcGetUrl,
} from "../src/adapters/langdock/trpc.js";
import { formatConversationMarkdown } from "../src/formatters/markdown.js";

describe("Langdock tRPC & storage URL builders", () => {
  it("encodes void queries with SuperJSON undefined meta", () => {
    const url = buildTrpcGetUrl("projects.getProjectsForUser");
    expect(url).toContain("https://app.langdock.com/api/trpc/projects.getProjectsForUser");
    const parsed = new URL(url);
    expect(JSON.parse(parsed.searchParams.get("input")!)).toEqual({
      json: null,
      meta: { values: ["undefined"], v: 1 },
    });
  });

  it("encodes parameterized queries and same-origin storage paths", () => {
    const url = buildTrpcGetUrl("conversation.getConversations", {
      type: "older",
      limit: 50,
      cursor: 0,
    });
    const parsed = new URL(url);
    expect(JSON.parse(parsed.searchParams.get("input")!)).toEqual({
      json: { type: "older", limit: 50, cursor: 0 },
    });

    expect(buildAttachmentProxyPath("att-1", "report final.pdf")).toBe(
      "/api/storage/attachment/att-1/report%20final.pdf?proxy=true",
    );
    expect(buildSkillZipPath("skill-1")).toBe(
      "/api/storage/download-skill?skillId=skill-1",
    );
  });
});

describe("Langdock live fixture normalizer", () => {
  it("normalizes sanitized live chat fixture with reasoning, tool-* calls, and attachments into Obsidian Markdown", () => {
    const raw = chatSample as unknown as {
      conversation: LangdockRawConversation;
      messages: LangdockRawMessage[];
    };

    const attMap = new Map([
      [
        "00000000-0000-4000-8000-000000000201",
        { filename: "q4-summary.pdf", relativePath: "./assets/q4-summary.pdf" },
      ],
    ]);

    const canonical = normalizeLangdockConversation({
      meta: { id: raw.conversation.id, title: raw.conversation.name ?? "Untitled" },
      detail: raw.conversation,
      messages: raw.messages,
      attachmentMap: attMap,
      rawBundle: raw,
    });

    expect(canonical.title).toBe("Example Architecture Review");
    expect(canonical.model).toBe("Claude Sonnet");
    expect(canonical.messages).toHaveLength(2);
    // Assistant message skips step-start and splits tool-web_search into tool_call + tool_result.
    expect(canonical.messages[1]?.parts.map((p) => p.type)).toEqual([
      "thinking",
      "tool_call",
      "tool_result",
      "text",
    ]);

    const md = formatConversationMarkdown(canonical, "2026-12-15T00:00:00Z");
    expect(md).toContain('title: "Example Architecture Review"');
    expect(md).toContain("Attachment: [q4-summary.pdf](./assets/q4-summary.pdf)");
    expect(md).toContain("<summary>Tool call: web_search</summary>");
    expect(md).toContain("<summary>Tool result: web_search</summary>");
    expect(md).toContain("Everything matches the 2026 specification.");
  });
});
