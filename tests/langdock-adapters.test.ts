import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultLangdockRegistry } from "../src/adapters/langdock/index.js";
import { RequestQueue } from "../src/core/request-queue.js";
import type { ExportOptions } from "../src/core/types.js";

function trpcJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ result: { data: { json: data } } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeOptions(overrides: Partial<ExportOptions> = {}): ExportOptions {
  return {
    modules: [],
    includeMarkdown: true,
    includeRawJson: true,
    incremental: false,
    dryRun: false,
    ...overrides,
  };
}

describe("Langdock upgraded entity adapters", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("registers all 11 adapters in the default registry", () => {
    const queue = new RequestQueue({ minDelayMs: 0, maxDelayMs: 0 });
    const registry = createDefaultLangdockRegistry(queue);
    const ids = registry.listAdapters().map((a) => a.id);
    expect(ids).toHaveLength(11);
    for (const expected of [
      "chats-v1",
      "projects",
      "library",
      "prompts",
      "agents",
      "skills",
      "workflows",
      "knowledge",
      "automations",
      "meetings",
      "apps",
    ]) {
      expect(ids).toContain(expected);
    }
  });

  it("exports Projects with both Folder.Attachments and direct Attachment plus paginated chats", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const proc = url.pathname.replace("/api/trpc/", "");
      const parsedInput = url.searchParams.get("input")
        ? (JSON.parse(url.searchParams.get("input")!) as { json?: Record<string, unknown> }).json
        : undefined;

      if (proc === "projects.getProject") {
        return trpcJsonResponse({
          id: "proj-11111111",
          name: "Demo Project",
          instruction: "Follow demo guidelines.",
          Folder: {
            id: "f-1",
            name: "Folder",
            Attachments: [{ id: "att-folder", name: "brief.pdf" }],
          },
          Attachment: [
            { id: "att-direct", name: "direct-spec.md" },
            { id: "att-folder", name: "brief.pdf" }, // duplicate id should dedupe
          ],
        });
      }
      if (proc === "conversation.getConversationsWithPreviews") {
        if (parsedInput?.cursor === 1) {
          return trpcJsonResponse({
            conversations: [{ id: "chat-22222222", name: "Second Chat", updatedAt: "2026-12-10T10:00:00Z" }],
            nextSkip: null,
            totalCount: 2,
          });
        }
        return trpcJsonResponse({
          conversations: [{ id: "chat-11111111", name: "First Chat", updatedAt: "2026-12-09T10:00:00Z" }],
          nextSkip: 1,
          totalCount: 2,
        });
      }
      if (proc === "conversation.getConversationById") {
        return trpcJsonResponse({
          id: parsedInput?.conversationId,
          name: parsedInput?.conversationId === "chat-11111111" ? "First Chat" : "Second Chat",
          updatedAt: "2026-12-10T10:00:00Z",
        });
      }
      if (proc === "message.getChatMessages") {
        return trpcJsonResponse([
          { id: "m1", role: "user", parts: [{ type: "text", text: "Hello project" }] },
        ]);
      }
      if (proc === "canvas.getAllCanvasFromConversation" || proc === "attachment.getFilesForConversation") {
        return trpcJsonResponse([]);
      }
      if (url.pathname.startsWith("/api/storage/attachment/")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    vi.stubGlobal("fetch", mockFetch);

    const queue = new RequestQueue({ minDelayMs: 0, maxDelayMs: 0 });
    const adapter = createDefaultLangdockRegistry(queue).get("projects")!;
    const files = await adapter.exportItem(
      { id: "proj-11111111", title: "Demo Project" },
      makeOptions(),
    );

    const paths = files.map((f) => f.path);
    expect(paths).toContain("projects/Demo Project_proj-111/instructions.md");
    expect(paths).toContain("projects/Demo Project_proj-111/files/brief.pdf");
    expect(paths).toContain("projects/Demo Project_proj-111/files/direct-spec.md");
    expect(paths.filter((p) => p.includes("/files/"))).toHaveLength(2);
    expect(paths.filter((p) => p.endsWith("/chat.md"))).toHaveLength(2);
  });

  it("unwraps Prompt Library folder objects into readable Markdown files", async () => {
    const mockFetch = vi.fn(async () =>
      trpcJsonResponse({
        private: {
          id: "private",
          name: "Private",
          prompts: [
            { id: "p1", title: "Weekly Summary", prompt: "Summarize key updates." },
            { id: "p2", title: "Weekly Summary", prompt: "Duplicate title test." },
          ],
        },
        "folder-uuid-1": {
          id: "folder-uuid-1",
          name: "Team Templates",
          prompts: [{ id: "p3", title: "Release Note", prompt: "Draft release notes." }],
        },
        workspace: { id: "workspace", name: "Workspace", prompts: [] },
      }),
    );

    vi.stubGlobal("fetch", mockFetch);
    const queue = new RequestQueue({ minDelayMs: 0, maxDelayMs: 0 });
    const adapter = createDefaultLangdockRegistry(queue).get("prompts")!;
    const files = await adapter.exportItem({ id: "prompt-library", title: "Prompt Library" }, makeOptions());

    const paths = files.map((f) => f.path);
    expect(paths).toContain("prompts/prompts.raw.json");
    expect(paths).toContain("prompts/Private/Weekly Summary.md");
    expect(paths).toContain("prompts/Private/Weekly Summary-1.md");
    expect(paths).toContain("prompts/Team Templates/Release Note.md");
    expect(files.filter((f) => f.path.endsWith(".md"))).toHaveLength(3);
  });

  it("paginates Knowledge Base attachments and downloads original files", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const proc = url.pathname.replace("/api/trpc/", "");
      const parsedInput = url.searchParams.get("input")
        ? (JSON.parse(url.searchParams.get("input")!) as { json?: Record<string, unknown> }).json
        : undefined;

      if (proc === "knowledgeFolder.getKnowledgeFolder") {
        return trpcJsonResponse({ id: "kb-12345678", name: "Docs KB", totalAttachmentsCount: 2 });
      }
      if (proc === "knowledgeFolder.searchAttachmentsOfKnowledgeFolders") {
        if (parsedInput?.cursor === 1) {
          return trpcJsonResponse({
            attachments: [{ id: "a2", name: "guide-archive.pdf", fileSize: 4 }],
            nextSkip: null,
            totalCount: 2,
          });
        }
        return trpcJsonResponse({
          attachments: [{ id: "a1", name: "intro.md", fileSize: 5 }],
          nextSkip: 1,
          totalCount: 2,
        });
      }
      if (url.pathname.startsWith("/api/storage/attachment/")) {
        return new Response(new Uint8Array([65, 66, 67, 68]), {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    vi.stubGlobal("fetch", mockFetch);
    const queue = new RequestQueue({ minDelayMs: 0, maxDelayMs: 0 });
    const adapter = createDefaultLangdockRegistry(queue).get("knowledge")!;
    const files = await adapter.exportItem({ id: "kb-12345678", title: "Docs KB" }, makeOptions());

    const paths = files.map((f) => f.path);
    expect(paths).toContain("knowledge-bases/Docs KB_kb-12345/kb.json");
    expect(paths).toContain("knowledge-bases/Docs KB_kb-12345/_files.json");
    expect(paths).toContain("knowledge-bases/Docs KB_kb-12345/files/intro.md");
    expect(paths).toContain("knowledge-bases/Docs KB_kb-12345/files/guide-archive.pdf");
  });

  it("exports full Workflow canvas graphs with Markdown step overview and falls back gracefully", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const proc = url.pathname.replace("/api/trpc/", "");
      if (proc === "workflows.getWorkflowCanvas") {
        return trpcJsonResponse({
          id: "wf-12345678",
          name: "Daily Digest",
          status: "ACTIVE",
          description: "Sends a summary.",
          nodes: [
            { id: "n1", type: "trigger", data: { label: "Schedule" } },
            { id: "n2", type: "agent", data: { label: "Summarize" } },
          ],
          edges: [{ id: "e1", source: "n1", target: "n2" }],
        });
      }
      return new Response("not found", { status: 404 });
    });

    vi.stubGlobal("fetch", mockFetch);
    const queue = new RequestQueue({ minDelayMs: 0, maxDelayMs: 0 });
    const adapter = createDefaultLangdockRegistry(queue).get("workflows")!;
    const files = await adapter.exportItem({ id: "wf-12345678", title: "Daily Digest" }, makeOptions());

    expect(files.map((f) => f.path)).toEqual([
      "workflows/Daily Digest_wf-12345.json",
      "workflows/Daily Digest_wf-12345.md",
    ]);
    const md = String(files[1]?.content ?? "");
    expect(md).toContain("- **Steps (nodes):** 2");
    expect(md).toContain("1. Schedule (`trigger`)");
    expect(md).toContain("2. Summarize (`agent`)");
  });
});
