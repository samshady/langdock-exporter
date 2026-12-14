import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { ExporterRegistry } from "../src/core/exporter-registry.js";
import type { EntityAdapter, ExportFileEntry } from "../src/core/types.js";
import {
  deduplicateFilename,
  formatConversationMarkdown,
  sanitizeFilename,
} from "../src/formatters/markdown.js";
import { StreamingZipBuilder } from "../src/packaging/zip.js";
import { createDefaultLangdockRegistry } from "../src/adapters/langdock/index.js";

describe("markdown formatter and filename hygiene", () => {
  it("sanitizes illegal characters and deduplicates filename collisions", () => {
    expect(sanitizeFilename("Q4 / Budget: *Final*?")).toBe("Q4 - Budget- -Final--");
    const used = new Set<string>();
    expect(deduplicateFilename("report.pdf", used)).toBe("report.pdf");
    expect(deduplicateFilename("report.pdf", used)).toBe("report-1.pdf");
    expect(deduplicateFilename("REPORT.PDF", used)).toBe("REPORT-2.PDF");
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
              { type: "attachment", filename: "deck.pdf", relativePath: "./assets/deck.pdf" },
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
    expect(md).toContain("Attachment: [deck.pdf](./assets/deck.pdf)");
    expect(md).toContain("future_block_v9");
  });
});

describe("StreamingZipBuilder (fflate)", () => {
  it("creates a valid ZIP containing text and binary entries", () => {
    const zip = new StreamingZipBuilder();
    zip.addFile({ path: "chats/hello.md", content: "# Hello\n" });
    zip.addFile({
      path: "chats/assets/sample.bin",
      content: new Uint8Array([1, 2, 3, 4]),
    });

    const bytes = zip.finalize();
    const extracted = unzipSync(bytes);
    expect(strFromU8(extracted["chats/hello.md"]!)).toBe("# Hello\n");
    expect(Array.from(extracted["chats/assets/sample.bin"]!)).toEqual([1, 2, 3, 4]);
  });
});

describe("ExporterRegistry safety, dry-run, incremental sync, and feature flags", () => {
  it("registers Projects and optional feature-flagged Apps/Meetings in default registry", () => {
    const registry = createDefaultLangdockRegistry();
    expect(registry.get("projects")?.tier).toBe(1);
    expect(registry.get("apps")?.featureFlagged).toBe(true);
    expect(registry.get("meetings")?.featureFlagged).toBe(true);
  });

  it("supports dry-run, maxItemsPerModule cap, incremental skipping, fault isolation, and optional module skip", async () => {
    const registry = new ExporterRegistry();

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
      list: async () => [
        { id: "c1", title: "Unchanged Chat", updatedAt: "2026-12-01T00:00:00Z" },
        { id: "c2", title: "New Chat", updatedAt: "2026-12-14T00:00:00Z" },
        { id: "c3", title: "Broken Chat", updatedAt: "2026-12-14T01:00:00Z" },
      ],
      exportItem: async (meta) => {
        if (meta.id === "c3") throw new Error("HTTP 404 vanished");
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

    // 1. Dry-run with maxItemsPerModule=2
    const dryFiles: ExportFileEntry[] = [];
    const dryRunRes = await registry.runExport(
      {
        modules: ["chats-v1", "apps"],
        dryRun: true,
        incremental: true,
        includeRawJson: true,
        includeMarkdown: true,
        maxItemsPerModule: 2,
      },
      {},
      { onFile: (f) => { dryFiles.push(f); } },
    );
    expect(dryFiles).toHaveLength(0);
    expect(dryRunRes.report.modules[0]?.listed).toBe(2);
    expect(dryRunRes.report.modules[0]?.exported).toBe(0);
    // Optional unavailable Apps module produces zero errors.
    expect(dryRunRes.report.errors).toHaveLength(0);

    // 2. Full run with incremental sync (c1 unchanged, c2 exported, c3 isolated error)
    const exportedFiles: ExportFileEntry[] = [];
    const realRes = await registry.runExport(
      {
        modules: ["chats-v1", "apps"],
        dryRun: false,
        incremental: true,
        includeRawJson: true,
        includeMarkdown: true,
      },
      {
        "chats-v1:c1": {
          updatedAt: "2026-12-01T00:00:00Z",
          exportedAt: "2026-12-02T00:00:00Z",
          files: ["chats/c1.md"],
        },
      },
      { onFile: (f) => { exportedFiles.push(f); } },
    );

    expect(exportedFiles.map((f) => f.path)).toEqual(["chats/c2.md"]);
    expect(realRes.report.modules[0]?.skippedUnchanged).toBe(1);
    expect(realRes.report.modules[0]?.exported).toBe(1);
    expect(realRes.report.modules[0]?.failed).toBe(1);
    expect(realRes.report.errors).toHaveLength(1);
    expect(realRes.report.errors[0]?.itemId).toBe("c3");
    expect(realRes.syncIndex["chats-v1:c2"]?.files).toEqual(["chats/c2.md"]);
  });
});
