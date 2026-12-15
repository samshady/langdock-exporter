import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { ExporterRegistry } from "../src/core/exporter-registry.js";
import type { EntityAdapter, ExportFileEntry } from "../src/core/types.js";
import {
  deduplicateFilename,
  formatConversationMarkdown,
  sanitizeFilename,
  toMarkdownHref,
  wrapCodeFence,
} from "../src/formatters/markdown.js";
import { StreamingZipBuilder } from "../src/packaging/zip.js";
import { createDefaultLangdockRegistry } from "../src/adapters/langdock/index.js";
import { readCappedBytes } from "../src/adapters/langdock/trpc.js";

describe("markdown formatter and filename hygiene", () => {
  it("sanitizes illegal and Chromium-disallowed chars while preserving German umlauts", () => {
    expect(sanitizeFilename("Q4 / Budget: *Final*? ~draft")).toBe("Q4 - Budget- -Final-- -draft");
    expect(sanitizeFilename("261130_Lösungsraum_Störung.xlsx")).toBe(
      "261130_Lösungsraum_Störung.xlsx",
    );
    const used = new Set<string>();
    expect(deduplicateFilename("report.pdf", used)).toBe("report.pdf");
    expect(deduplicateFilename("report.pdf", used)).toBe("report-1.pdf");
    expect(deduplicateFilename("REPORT.PDF", used)).toBe("REPORT-2.PDF");
  });

  it("encodes parentheses in Markdown links and computes dynamic code fence length", () => {
    expect(toMarkdownHref("./assets/Workshop_Notizen (2).md")).toBe(
      "./assets/Workshop_Notizen%20%282%29.md",
    );
    const nested = wrapCodeFence("```ts\nconst x = 1;\n```", "markdown");
    expect(nested.startsWith("````markdown\n")).toBe(true);
    expect(nested.endsWith("\n````")).toBe(true);
  });

  it("renders Obsidian frontmatter, collapsible blocks, and preserves unknown parts as JSON", () => {
    const md = formatConversationMarkdown(
      {
        id: "conv-123",
        title: "Quarterly Review",
        sourceVersion: "v2",
        projectName: "Strategy",
        model: "claude-sonnet",
        createdAt: "2026-12-10T09:00:00Z",
        updatedAt: "2026-12-10T09:15:00Z",
        tags: ["work", "review"],
        messages: [
          {
            id: "m1",
            role: "user",
            parts: [
              { type: "text", text: "Summarize the file." },
              { type: "attachment", filename: "deck (1).pdf", relativePath: "./assets/deck (1).pdf" },
            ],
          },
          {
            id: "m2",
            role: "assistant",
            model: "claude-sonnet",
            parts: [
              { type: "thinking", text: "Checking key figures..." },
              { type: "text", text: "Here is the summary." },
              { type: "unknown", raw: { widget: "future_block_v9" } },
            ],
          },
        ],
        raw: {},
      },
      "2026-12-14T22:00:00Z",
    );

    expect(md).toContain('title: "Quarterly Review"');
    expect(md).toContain('project: "Strategy"');
    expect(md).toContain("<summary>Reasoning</summary>");
    expect(md).toContain("Attachment: [deck (1).pdf](./assets/deck%20%281%29.pdf)");
    expect(md).toContain("future_block_v9");
  });
});

describe("StreamingZipBuilder (fflate with Blob spilling)", () => {
  it("spills across multiple Blobs and still produces a valid UTF-8 ZIP", async () => {
    // Tiny 64-byte spill threshold forces multiple Blob spills in unit tests.
    const zip = new StreamingZipBuilder(64);
    zip.addFile({ path: "chats/Lösungsraum.md", content: "# Hello\n".repeat(30) });
    zip.addFile({
      path: "chats/assets/sample.bin",
      content: new Uint8Array([1, 2, 3, 4]),
    });

    const bytes = await zip.finalizeBytes();
    const extracted = unzipSync(bytes);
    expect(strFromU8(extracted["chats/Lösungsraum.md"]!)).toBe("# Hello\n".repeat(30));
    expect(Array.from(extracted["chats/assets/sample.bin"]!)).toEqual([1, 2, 3, 4]);
  });
});

describe("readCappedBytes OOM guard", () => {
  it("skips responses exceeding maxBytes via content-length or stream cap", async () => {
    const bigHeaderRes = new Response("ok", {
      headers: { "content-length": String(100 * 1024 * 1024) },
    });
    const r1 = await readCappedBytes(bigHeaderRes, 1024);
    expect(r1.bytes).toBeNull();
    expect(r1.skippedReason).toContain("oversized");

    const streamRes = new Response(new Uint8Array(2048));
    const r2 = await readCappedBytes(streamRes, 1024);
    expect(r2.bytes).toBeNull();
    expect(r2.skippedReason).toContain("oversized");
  });
});

describe("ExporterRegistry safety, date range, current-item fast path, sync checkpoints, and feature flags", () => {
  it("registers Projects and optional feature-flagged Apps/Meetings in default registry", () => {
    const registry = createDefaultLangdockRegistry();
    expect(registry.get("projects")?.tier).toBe(1);
    expect(registry.get("apps")?.featureFlagged).toBe(true);
    expect(registry.get("meetings")?.featureFlagged).toBe(true);
  });

  it("supports currentEntityId fast path without calling list(), sinceIso date filter, and per-item checkpoints", async () => {
    const registry = new ExporterRegistry();
    let listCalled = 0;

    const chatsAdapter: EntityAdapter = {
      id: "chats-v1",
      label: "Chats (v1)",
      tier: 1,
      probe: async () => ({
        moduleId: "chats-v1",
        label: "Chats (v1)",
        status: "available",
        detail: "OK",
      }),
      list: async () => {
        listCalled += 1;
        return [
          { id: "c-old", title: "Old Chat", updatedAt: "2026-01-01T00:00:00Z" },
          { id: "c-new", title: "New Chat", updatedAt: "2026-12-14T00:00:00Z" },
          { id: "c-bad", title: "Broken Chat", updatedAt: "2026-12-14T01:00:00Z" },
        ];
      },
      exportItem: async (meta) => {
        if (meta.id === "c-bad") throw new Error("HTTP 404 vanished");
        return [{ path: `chats/${meta.id}.md`, content: `# ${meta.title}` }];
      },
    };

    const appsAdapter: EntityAdapter = {
      id: "apps",
      label: "Apps",
      tier: 3,
      featureFlagged: true,
      probe: async () => ({
        moduleId: "apps",
        label: "Apps",
        status: "unavailable",
        featureFlagged: true,
        detail: "Not enabled in workspace",
        httpStatus: 403,
      }),
      list: async () => [],
      exportItem: async () => [],
    };

    registry.register(chatsAdapter);
    registry.register(appsAdapter);

    // 1. Fast path for currentEntityId skips list() completely
    const singleFiles: ExportFileEntry[] = [];
    const singleRes = await registry.runExport(
      {
        modules: ["chats-v1"],
        currentEntityId: "c-direct",
        dryRun: false,
        incremental: false,
        includeRawJson: true,
        includeMarkdown: true,
      },
      {},
      { onFile: (f) => { singleFiles.push(f); } },
    );
    expect(listCalled).toBe(0);
    expect(singleFiles.map((f) => f.path)).toEqual(["chats/c-direct.md"]);
    expect(singleRes.report.modules[0]?.exported).toBe(1);

    // 2. Date filter (sinceIso) + incremental sync + per-item checkpoints + fault isolation
    const exportedFiles: ExportFileEntry[] = [];
    let checkpoints = 0;
    const realRes = await registry.runExport(
      {
        modules: ["chats-v1", "apps"],
        dryRun: false,
        incremental: true,
        includeRawJson: true,
        includeMarkdown: true,
        sinceIso: "2026-12-01T00:00:00Z",
      },
      {},
      {
        onFile: (f) => { exportedFiles.push(f); },
        onSyncCheckpoint: () => { checkpoints += 1; },
      },
    );

    expect(listCalled).toBe(1);
    expect(exportedFiles.map((f) => f.path)).toEqual(["chats/c-new.md"]);
    expect(checkpoints).toBe(1);
    expect(realRes.report.modules[0]?.listed).toBe(2); // c-old filtered out by sinceIso
    expect(realRes.report.modules[0]?.exported).toBe(1);
    expect(realRes.report.modules[0]?.failed).toBe(1);
    expect(realRes.report.errors).toHaveLength(1);
    expect(realRes.syncIndex["chats-v1:c-new"]?.files).toEqual(["chats/c-new.md"]);
  });
});
