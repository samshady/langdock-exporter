import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getDirectoryExportUnavailableReason,
  isBraveBrowser,
  isFatalFileSystemError,
  supportsDirectoryExport,
} from "../src/packaging/folder.js";

describe("folder export capability detection and errors", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects Brave and returns the exact File System Access flag instructions", () => {
    vi.stubGlobal("navigator", { brave: { isBrave: async () => true } });
    expect(isBraveBrowser()).toBe(true);
    expect(getDirectoryExportUnavailableReason(true)).toContain(
      "brave://flags/#file-system-access-api",
    );
    expect(getDirectoryExportUnavailableReason(false)).toContain(
      "brave://flags/#file-system-access-api",
    );
  });

  it("returns generic browser guidance on non-Brave browsers", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 Firefox/140.0" });
    expect(isBraveBrowser()).toBe(false);
    expect(getDirectoryExportUnavailableReason(false)).toContain("Chrome, Edge");
  });

  it("checks showDirectoryPicker presence and identifies fatal FS errors", () => {
    expect(supportsDirectoryExport()).toBe(false);
    expect(isFatalFileSystemError({ name: "NotAllowedError" })).toBe(true);
    expect(isFatalFileSystemError({ name: "QuotaExceededError" })).toBe(true);
    expect(isFatalFileSystemError({ name: "AbortError" })).toBe(true);
    expect(isFatalFileSystemError(new Error("generic"))).toBe(false);
  });
});
