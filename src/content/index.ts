// Content script running in the ISOLATED world on https://app.langdock.com/*.
// Unaffected by page CSP; same-origin GET requests automatically attach HttpOnly cookies.

import { createDefaultLangdockRegistry } from "../adapters/langdock/index.js";
import { RequestQueue } from "../core/request-queue.js";
import type { EntityModuleId, ExportOptions, SyncIndex } from "../core/types.js";
import { StreamingZipBuilder } from "../packaging/zip.js";

const queue = new RequestQueue();
const registry = createDefaultLangdockRegistry(queue);
let activeController: AbortController | null = null;

function readCurrentAppRelease(): string | undefined {
  try {
    const scripts = document.querySelectorAll("script");
    for (const s of scripts) {
      const match = s.textContent?.match(/"release"\s*:\s*"([^"]+)"/);
      if (match?.[1]) return match[1];
    }
  } catch {
    // Non-fatal
  }
  return undefined;
}

export function detectCurrentLangdockEntity(
  pathname: string,
): { kind: "chat" | "project"; moduleId: EntityModuleId; id: string } | null {
  const uuid = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
  const chatMatch = pathname.match(new RegExp(`^/chat(?:/v2)?/${uuid}`, "i"));
  if (chatMatch?.[1]) {
    return { kind: "chat", moduleId: "chats-v1", id: chatMatch[1] };
  }
  const projectMatch = pathname.match(new RegExp(`^/projects/${uuid}`, "i"));
  if (projectMatch?.[1]) {
    return { kind: "project", moduleId: "projects", id: projectMatch[1] };
  }
  return null;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 10_000);
}

// One-shot messages for context detection and preflight.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "GET_CONTEXT") {
    sendResponse({
      appRelease: readCurrentAppRelease(),
      url: window.location.href,
      title: document.title,
      detectedEntity: detectCurrentLangdockEntity(window.location.pathname),
    });
    return false;
  }

  if (message.type === "PREFLIGHT") {
    const moduleIds = message.moduleIds as EntityModuleId[] | undefined;
    void (async () => {
      const results = await registry.preflightAll(moduleIds);
      sendResponse({
        appRelease: readCurrentAppRelease(),
        url: window.location.href,
        detectedEntity: detectCurrentLangdockEntity(window.location.pathname),
        results,
      });
    })();
    return true;
  }

  if (message.type === "CANCEL_EXPORT") {
    activeController?.abort();
    queue.cancelAll();
    activeController = null;
    sendResponse({ cancelled: true });
    return false;
  }

  return false;
});

// Streaming Port connection for bulk exports (supports both 32 MB Blob-spilling ZIP and Folder streaming with backpressure).
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "langdock-export") return;

  let pendingAck: { resolve: () => void; reject: (err: Error) => void } | null = null;

  port.onDisconnect.addListener(() => {
    activeController?.abort();
    queue.cancelAll();
    pendingAck?.reject(new Error("Export channel disconnected"));
    pendingAck = null;
  });

  port.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "FILE_ACK") {
      if (msg.error) {
        const err = new Error(String(msg.error));
        if (msg.fatalName) err.name = String(msg.fatalName);
        pendingAck?.reject(err);
      } else {
        pendingAck?.resolve();
      }
      pendingAck = null;
      return;
    }

    if (msg.type === "CANCEL_EXPORT") {
      activeController?.abort();
      queue.cancelAll();
      return;
    }

    if (msg.type === "START_EXPORT") {
      const options = msg.options as ExportOptions;
      const delivery = (msg.delivery as "zip" | "folder") ?? "zip";
      const existingIndex = (msg.existingIndex as SyncIndex) ?? {};

      activeController?.abort();
      queue.cancelAll();
      activeController = new AbortController();
      const signal = activeController.signal;

      queue.setRateLimitHandler((waitMs, status, attempt) => {
        try {
          port.postMessage({
            type: "PROGRESS",
            progress: {
              phase: "rate_limited",
              completed: 0,
              total: 0,
              rateLimitWaitMs: waitMs,
              message: `HTTP ${status} rate limit (attempt ${attempt}): pausing ${Math.ceil(waitMs / 1000)}s...`,
            },
          });
        } catch {
          // Port closed
        }
      });

      void (async () => {
        try {
          const zip = !options.dryRun && delivery === "zip" ? new StreamingZipBuilder() : null;
          let fileCount = 0;

          const { report, syncIndex } = await registry.runExport(
            options,
            existingIndex,
            {
              onProgress: (progress) => {
                try {
                  port.postMessage({ type: "PROGRESS", progress });
                } catch {
                  // Port closed
                }
              },
              onSyncCheckpoint: (updatedIndex) => {
                try {
                  port.postMessage({ type: "SYNC_CHECKPOINT", syncIndex: updatedIndex });
                } catch {
                  // Port closed
                }
              },
              onFile: async (entry) => {
                fileCount += 1;
                if (zip) {
                  zip.addFile(entry);
                  return;
                }
                if (delivery === "folder") {
                  // Stream one file at a time with explicit ACK backpressure so memory stays flat.
                  const isText = typeof entry.content === "string";
                  const payload = isText
                    ? { encoding: "utf8", data: entry.content as string }
                    : { encoding: "base64", data: uint8ToBase64(entry.content as Uint8Array) };

                  await new Promise<void>((resolve, reject) => {
                    pendingAck = { resolve, reject };
                    port.postMessage({
                      type: "FILE_CHUNK",
                      path: entry.path,
                      ...payload,
                    });
                  });
                }
              },
            },
            signal,
            readCurrentAppRelease(),
          );

          let downloadedFilename: string | null = null;
          if (zip && !report.cancelled && !report.abortedByFatalError) {
            port.postMessage({
              type: "PROGRESS",
              progress: {
                phase: "packaging",
                completed: 1,
                total: 1,
                message: "Finalizing streaming ZIP archive...",
              },
            });
            zip.addFile({
              path: "export-report.json",
              content: JSON.stringify(report, null, 2) + "\n",
            });
            zip.addFile({
              path: ".langdock-export-index.json",
              content: JSON.stringify(syncIndex, null, 2) + "\n",
            });
            const stamp = new Date().toISOString().slice(0, 10);
            const suffix = options.currentEntityId
              ? `-${options.currentEntityId.slice(0, 8)}`
              : "";
            downloadedFilename = `langdock-export-${stamp}${suffix}.zip`;
            triggerBlobDownload(zip.finalizeBlob(), downloadedFilename);
          }

          port.postMessage({
            type: "DONE",
            report,
            syncIndex,
            fileCount,
            downloadedFilename,
          });
        } catch (err) {
          try {
            port.postMessage({
              type: "ERROR",
              error: err instanceof Error ? err.message : String(err),
            });
          } catch {
            // Port closed
          }
        } finally {
          queue.setRateLimitHandler(undefined);
          activeController = null;
        }
      })();
    }
  });
});
