import { describe, expect, it, vi } from "vitest";
import {
  CloudflareChallengeError,
  ReadOnlyGuardError,
  assertSafeReadOnlyRequest,
  safeGet,
} from "../src/core/safe-get.js";

describe("safe-get read-only guard", () => {
  it("allows GET requests to allowlisted Langdock tRPC and storage paths", () => {
    const trpcUrl = assertSafeReadOnlyRequest(
      "/api/trpc/conversation.getConversationsWithPreviews?batch=1",
    );
    expect(trpcUrl.origin).toBe("https://app.langdock.com");

    const skillZipUrl = assertSafeReadOnlyRequest(
      "https://app.langdock.com/api/storage/download-skill?skillId=123",
    );
    expect(skillZipUrl.pathname).toBe("/api/storage/download-skill");

    const blobUrl = assertSafeReadOnlyRequest(
      "https://langdockprodstg.blob.core.windows.net/attachments/file.pdf?sig=abc",
    );
    expect(blobUrl.origin).toBe("https://langdockprodstg.blob.core.windows.net");
  });

  it("blocks every non-GET HTTP method before fetch is ever called", async () => {
    const fetchMock = vi.fn();
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post"]) {
      await expect(
        safeGet("/api/trpc/conversation.getConversationsWithPreviews", {
          method,
          fetchImpl: fetchMock as unknown as typeof fetch,
        }),
      ).rejects.toThrow(ReadOnlyGuardError);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks external third-party origins and non-HTTPS schemes", () => {
    expect(() =>
      assertSafeReadOnlyRequest("https://evil.example.com/collect"),
    ).toThrow(ReadOnlyGuardError);

    expect(() =>
      assertSafeReadOnlyRequest("http://app.langdock.com/api/trpc/user.me"),
    ).toThrow(ReadOnlyGuardError);

    expect(() => assertSafeReadOnlyRequest("javascript:alert(1)")).toThrow(
      ReadOnlyGuardError,
    );
  });

  it("blocks potentially mutating Langdock paths even under GET", () => {
    const dangerousPaths = [
      "/api/trpc/conversation.delete",
      "/api/trpc/projects.remove",
      "/api/trpc/skills.create",
      "/api/trpc/workflows.publish",
      "/api/auth/logout",
    ];
    for (const path of dangerousPaths) {
      expect(() => assertSafeReadOnlyRequest(path)).toThrow(ReadOnlyGuardError);
    }
  });

  it("throws CloudflareChallengeError when cf-mitigated challenge header is returned", async () => {
    const fetchMock = vi.fn(async () =>
      new Response("<html>Just a moment</html>", {
        status: 403,
        headers: {
          "content-type": "text/html",
          "cf-mitigated": "challenge",
        },
      }),
    );

    await expect(
      safeGet("/api/trpc/conversation.getConversationsWithPreviews", {
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toThrow(CloudflareChallengeError);
  });
});
