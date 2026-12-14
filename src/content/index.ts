// Content script running in the ISOLATED world on https://app.langdock.com/*.
// Unaffected by page CSP; same-origin GET requests automatically attach HttpOnly cookies.

import { createDefaultLangdockRegistry } from "../adapters/langdock/index.js";
import { RequestQueue } from "../core/request-queue.js";
import type { EntityModuleId, ExportOptions } from "../core/types.js";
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

function triggerZipDownload(bytes: Uint8Array, filename: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: "application/zip" });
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
  }, 5000);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "PREFLIGHT") {
    const moduleIds = message.moduleIds as EntityModuleId[] | undefined;
    void (async () => {
      const results = await registry.preflightAll(moduleIds);
      sendResponse({
        appRelease: readCurrentAppRelease(),
        url: window.location.href,
        results,
      });
    })();
    return true;
  }

  if (message.type === "RUN_EXPORT") {
    const options = message.options as ExportOptions;
    activeController?.abort();
    activeController = new AbortController();

    void (async () => {
      try {
        const zip = options.dryRun ? null : new StreamingZipBuilder();
        let fileCount = 0;

        const { report, syncIndex } = await registry.runExport(
          options,
          {},
          {
            onProgress: (progress) => {
              void chrome.runtime
                .sendMessage({ type: "EXPORT_PROGRESS", progress })
                .catch(() => {});
            },
            onFile: (entry) => {
              fileCount += 1;
              zip?.addFile(entry);
            },
          },
          activeController?.signal,
          readCurrentAppRelease(),
        );

        let downloadedFilename: string | null = null;
        if (zip && !report.cancelled) {
          zip.addFile({
            path: "export-report.json",
            content: JSON.stringify(report, null, 2) + "\n",
          });
          zip.addFile({
            path: ".langdock-export-index.json",
            content: JSON.stringify(syncIndex, null, 2) + "\n",
          });
          const stamp = new Date().toISOString().slice(0, 10);
          downloadedFilename = `langdock-export-${stamp}.zip`;
          triggerZipDownload(zip.finalize(), downloadedFilename);
        }

        sendResponse({ report, fileCount, downloadedFilename });
      } catch (err) {
        sendResponse({
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        activeController = null;
      }
    })();
    return true;
  }

  if (message.type === "CANCEL_EXPORT") {
    activeController?.abort();
    activeController = null;
    sendResponse({ cancelled: true });
    return false;
  }

  return false;
});
