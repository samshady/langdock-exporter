// Content script running in the ISOLATED world on https://app.langdock.com/*.
// Unaffected by page CSP; same-origin GET requests automatically attach HttpOnly cookies.

import { createDefaultLangdockRegistry } from "../adapters/langdock/index.js";
import { RequestQueue } from "../core/request-queue.js";
import type { EntityModuleId, ExportOptions } from "../core/types.js";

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
        const files: Array<{ path: string; text?: string; byteLength: number }> = [];
        const { report } = await registry.runExport(
          options,
          {},
          {
            onFile: (entry) => {
              files.push({
                path: entry.path,
                text: typeof entry.content === "string" ? entry.content : undefined,
                byteLength:
                  typeof entry.content === "string"
                    ? entry.content.length
                    : entry.content.byteLength,
              });
            },
          },
          activeController?.signal,
          readCurrentAppRelease(),
        );
        sendResponse({ report, fileCount: files.length });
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
