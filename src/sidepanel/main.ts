import { LANGDOCK_MODULES } from "../adapters/langdock/index.js";
import type {
  EntityModuleId,
  ExportOptions,
  ExportProgress,
  ExportReport,
  ProbeResult,
  SyncIndex,
} from "../core/types.js";
import {
  isFatalFileSystemError,
  pickExportDirectory,
  readSyncIndexFromDirectory,
  supportsDirectoryExport,
  writeEntryToDirectory,
  writeSyncIndexToDirectory,
} from "../packaging/folder.js";

const SYNC_STORAGE_KEY = "langdockExporterSyncIndex";
const PREFS_STORAGE_KEY = "langdockExporterPrefs";

const moduleListEl = document.getElementById("module-list") as HTMLDivElement;
const statusHeadlineEl = document.getElementById("status-headline") as HTMLParagraphElement;
const statusOutputEl = document.getElementById("status-output") as HTMLPreElement;
const etaLabelEl = document.getElementById("eta-label") as HTMLSpanElement;
const progressTrackEl = document.getElementById("progress-track") as HTMLDivElement;
const progressFillEl = document.getElementById("progress-fill") as HTMLDivElement;
const summaryGridEl = document.getElementById("summary-grid") as HTMLDivElement;
const errorActionsEl = document.getElementById("error-actions") as HTMLDivElement;
const syncCountBadgeEl = document.getElementById("sync-count-badge") as HTMLSpanElement;
const currentPageLabelEl = document.getElementById("current-page-label") as HTMLParagraphElement;

const btnRefreshCtx = document.getElementById("btn-refresh-ctx") as HTMLButtonElement;
const btnExportCurrentZip = document.getElementById("btn-export-current-zip") as HTMLButtonElement;
const btnExportCurrentFolder = document.getElementById("btn-export-current-folder") as HTMLButtonElement;
const btnPreflight = document.getElementById("btn-preflight") as HTMLButtonElement;
const btnExport = document.getElementById("btn-export") as HTMLButtonElement;
const btnCancel = document.getElementById("btn-cancel") as HTMLButtonElement;
const btnClearSync = document.getElementById("btn-clear-sync") as HTMLButtonElement;
const btnDownloadErrors = document.getElementById("btn-download-errors") as HTMLButtonElement;
const btnSelectTier1 = document.getElementById("btn-select-tier1") as HTMLButtonElement;
const btnSelectAll = document.getElementById("btn-select-all") as HTMLButtonElement;
const btnSelectNone = document.getElementById("btn-select-none") as HTMLButtonElement;

const optDelivery = document.getElementById("opt-delivery") as HTMLSelectElement;
const optDateRange = document.getElementById("opt-date-range") as HTMLSelectElement;
const optMaxItems = document.getElementById("opt-max-items") as HTMLInputElement;
const optIncremental = document.getElementById("opt-incremental") as HTMLInputElement;
const optRawJson = document.getElementById("opt-raw-json") as HTMLInputElement;
const optDryRun = document.getElementById("opt-dry-run") as HTMLInputElement;

interface DetectedEntity {
  kind: "chat" | "project";
  moduleId: EntityModuleId;
  id: string;
}

let activePort: chrome.runtime.Port | null = null;
let activeTabId: number | null = null;
let detectedEntity: DetectedEntity | null = null;
let lastReport: ExportReport | null = null;
let rateLimitTimer: ReturnType<typeof setInterval> | null = null;
let running = false;

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function formatDuration(sec: number): string {
  if (sec < 60) return `~${sec}s left`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `~${m}m ${s}s left`;
}

function clearRateLimitTimer(): void {
  if (rateLimitTimer) {
    clearInterval(rateLimitTimer);
    rateLimitTimer = null;
  }
}

async function loadSyncIndex(): Promise<SyncIndex> {
  try {
    const res = await chrome.storage.local.get(SYNC_STORAGE_KEY);
    const val = res[SYNC_STORAGE_KEY];
    return val && typeof val === "object" ? (val as SyncIndex) : {};
  } catch {
    return {};
  }
}

async function saveSyncIndex(index: SyncIndex): Promise<void> {
  try {
    await chrome.storage.local.set({ [SYNC_STORAGE_KEY]: index });
    syncCountBadgeEl.textContent = `${Object.keys(index).length} synced`;
  } catch {
    // Non-fatal
  }
}

async function loadPrefs(): Promise<void> {
  try {
    const res = await chrome.storage.local.get(PREFS_STORAGE_KEY);
    const p = res[PREFS_STORAGE_KEY] as Record<string, unknown> | undefined;
    if (!p) return;
    if (typeof p.delivery === "string") optDelivery.value = p.delivery;
    if (typeof p.dateRange === "string") optDateRange.value = p.dateRange;
    if (typeof p.maxItems === "string") optMaxItems.value = p.maxItems;
    if (typeof p.incremental === "boolean") optIncremental.checked = p.incremental;
    if (typeof p.rawJson === "boolean") optRawJson.checked = p.rawJson;
    if (typeof p.dryRun === "boolean") optDryRun.checked = p.dryRun;
  } catch {
    // Ignore
  }
}

function persistPrefs(): void {
  void chrome.storage.local.set({
    [PREFS_STORAGE_KEY]: {
      delivery: optDelivery.value,
      dateRange: optDateRange.value,
      maxItems: optMaxItems.value,
      incremental: optIncremental.checked,
      rawJson: optRawJson.checked,
      dryRun: optDryRun.checked,
    },
  });
}

function renderModules(probeMap?: Map<EntityModuleId, ProbeResult>): void {
  const prevChecked = new Set(getSelectedModules());
  const isInitial = moduleListEl.children.length === 0;
  moduleListEl.innerHTML = "";

  for (const mod of LANGDOCK_MODULES) {
    const row = document.createElement("label");
    row.className = "module-item";

    const left = document.createElement("span");
    left.className = "toggle-row";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = mod.id;
    checkbox.checked = isInitial ? mod.tier === 1 : prevChecked.has(mod.id);
    checkbox.disabled = running;
    checkbox.dataset.moduleId = mod.id;

    const text = document.createElement("span");
    text.textContent = mod.label;

    left.appendChild(checkbox);
    left.appendChild(text);
    row.appendChild(left);

    const badges = document.createElement("span");
    badges.className = "module-badges";

    const probe = probeMap?.get(mod.id);
    if (probe) {
      const statusBadge = document.createElement("span");
      if (probe.status === "available") {
        statusBadge.className = "badge badge-safe";
        statusBadge.textContent = "OK";
      } else if (probe.featureFlagged) {
        statusBadge.className = "badge badge-neutral";
        statusBadge.textContent = "Not enabled";
      } else {
        statusBadge.className = "badge badge-error";
        statusBadge.textContent = probe.status;
      }
      statusBadge.title = probe.detail;
      badges.appendChild(statusBadge);
    } else if (mod.featureFlagged) {
      const optBadge = document.createElement("span");
      optBadge.className = "badge badge-optional";
      optBadge.textContent = "Optional";
      badges.appendChild(optBadge);
    }

    row.appendChild(badges);
    moduleListEl.appendChild(row);
  }
}

function getSelectedModules(): EntityModuleId[] {
  const checked = moduleListEl.querySelectorAll<HTMLInputElement>(
    "input[type='checkbox']:checked",
  );
  return Array.from(checked).map((el) => el.value as EntityModuleId);
}

function setRunningState(isRunning: boolean): void {
  running = isRunning;
  btnExport.disabled = isRunning;
  btnPreflight.disabled = isRunning;
  btnExportCurrentZip.disabled = isRunning || !detectedEntity;
  btnExportCurrentFolder.disabled =
    isRunning || !detectedEntity || !supportsDirectoryExport();
  btnCancel.disabled = !isRunning;
  optDelivery.disabled = isRunning;
  optDateRange.disabled = isRunning;
  optMaxItems.disabled = isRunning;
  for (const el of moduleListEl.querySelectorAll<HTMLInputElement>("input[type='checkbox']")) {
    el.disabled = isRunning;
  }
}

async function getActiveLangdockTab(): Promise<chrome.tabs.Tab | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs.find((t) => t.url?.startsWith("https://app.langdock.com/")) ?? null;
}

async function refreshContext(): Promise<void> {
  const tab = await getActiveLangdockTab();
  if (!tab?.id) {
    activeTabId = null;
    detectedEntity = null;
    currentPageLabelEl.textContent = "Open https://app.langdock.com in the active tab.";
    setRunningState(running);
    return;
  }

  activeTabId = tab.id;
  try {
    const ctx = (await chrome.tabs.sendMessage(tab.id, { type: "GET_CONTEXT" })) as {
      url?: string;
      appRelease?: string;
      detectedEntity?: DetectedEntity | null;
    };
    detectedEntity = ctx?.detectedEntity ?? null;
    if (detectedEntity) {
      const label = detectedEntity.kind === "chat" ? "Current Chat" : "Current Project";
      currentPageLabelEl.textContent = `Detected ${label} (${detectedEntity.id.slice(0, 8)}...)`;
      btnExportCurrentZip.textContent = `Export ${label} (ZIP)`;
    } else {
      currentPageLabelEl.textContent =
        "Navigate into any Chat or Project for 1-click export, or use Bulk Export below.";
      btnExportCurrentZip.textContent = "Export This Item (ZIP)";
    }
  } catch {
    detectedEntity = null;
    currentPageLabelEl.textContent =
      "Refresh your Langdock tab once after loading/reloading the extension.";
  }
  setRunningState(running);
}

function computeSinceIso(): string | undefined {
  const days = Number.parseInt(optDateRange.value, 10);
  if (!Number.isFinite(days) || days <= 0) return undefined;
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

function renderSummary(report: ExportReport, fileCount: number, downloadedFilename: string | null): void {
  lastReport = report;
  const exported = report.modules.reduce((s, m) => s + m.exported, 0);
  const skipped = report.modules.reduce((s, m) => s + m.skippedUnchanged, 0);
  const failed = report.modules.reduce((s, m) => s + m.failed, 0);

  summaryGridEl.hidden = false;
  summaryGridEl.innerHTML = "";
  const tiles: ReadonlyArray<readonly [string, string]> = [
    [String(exported), report.dryRun ? "Previewed" : "Exported"],
    [String(skipped), "Unchanged"],
    [String(failed), "Failed"],
  ];
  for (const [val, label] of tiles) {
    const tile = document.createElement("div");
    tile.className = "summary-tile";
    const strong = document.createElement("strong");
    strong.textContent = val;
    const span = document.createElement("span");
    span.textContent = label;
    tile.appendChild(strong);
    tile.appendChild(span);
    summaryGridEl.appendChild(tile);
  }

  errorActionsEl.hidden = report.errors.length === 0;
  statusHeadlineEl.textContent = report.abortedByFatalError
    ? `Stopped: ${report.abortedByFatalError}`
    : report.cancelled
      ? `Cancelled after writing ${fileCount} files.`
      : report.dryRun
        ? `Dry-run complete across ${report.modules.length} module(s).`
        : downloadedFilename
          ? `Downloaded ${downloadedFilename} (${fileCount} files).`
          : `Saved ${fileCount} files directly to folder.`;

  statusOutputEl.textContent = JSON.stringify(report, null, 2);
}

function handleProgress(progress: ExportProgress): void {
  clearRateLimitTimer();
  progressTrackEl.hidden = false;

  if (progress.phase === "rate_limited" && progress.rateLimitWaitMs) {
    progressFillEl.classList.add("waiting");
    let remainingSec = Math.max(1, Math.ceil(progress.rateLimitWaitMs / 1000));
    statusHeadlineEl.textContent = `Rate limited: resuming in ${remainingSec}s...`;
    rateLimitTimer = setInterval(() => {
      remainingSec = Math.max(0, remainingSec - 1);
      statusHeadlineEl.textContent = `Rate limited: resuming in ${remainingSec}s...`;
      if (remainingSec <= 0) clearRateLimitTimer();
    }, 1000);
    return;
  }

  progressFillEl.classList.remove("waiting");
  statusHeadlineEl.textContent = progress.message;
  etaLabelEl.textContent = progress.etaSeconds ? formatDuration(progress.etaSeconds) : "";

  if (progress.total > 0) {
    const pct = Math.min(100, Math.round((progress.completed / progress.total) * 100));
    progressFillEl.style.width = `${pct}%`;
  } else if (progress.phase === "done") {
    progressFillEl.style.width = "100%";
  }
}

async function startExport(options: ExportOptions, delivery: "zip" | "folder"): Promise<void> {
  await refreshContext();
  if (!activeTabId) {
    statusHeadlineEl.textContent = "Open https://app.langdock.com in the active tab first.";
    return;
  }

  let dirHandle: FileSystemDirectoryHandle | null = null;
  let mergedIndex = await loadSyncIndex();

  if (!options.dryRun && delivery === "folder") {
    try {
      dirHandle = await pickExportDirectory();
      const folderIndex = await readSyncIndexFromDirectory(dirHandle);
      mergedIndex = { ...mergedIndex, ...folderIndex };
    } catch (err) {
      statusHeadlineEl.textContent =
        err instanceof Error ? err.message : "Folder selection cancelled.";
      return;
    }
  }

  setRunningState(true);
  summaryGridEl.hidden = true;
  errorActionsEl.hidden = true;
  progressTrackEl.hidden = false;
  progressFillEl.style.width = "5%";
  etaLabelEl.textContent = "";
  statusHeadlineEl.textContent = "Starting read-only export...";

  const port = chrome.tabs.connect(activeTabId, { name: "langdock-export" });
  activePort = port;

  port.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "PROGRESS") {
      handleProgress(msg.progress as ExportProgress);
      return;
    }

    if (msg.type === "SYNC_CHECKPOINT" && msg.syncIndex) {
      void saveSyncIndex(msg.syncIndex as SyncIndex);
      return;
    }

    if (msg.type === "FILE_CHUNK" && dirHandle) {
      void (async () => {
        try {
          const content =
            msg.encoding === "utf8"
              ? String(msg.data)
              : base64ToUint8(String(msg.data));
          await writeEntryToDirectory(dirHandle!, {
            path: String(msg.path),
            content,
          });
          port.postMessage({ type: "FILE_ACK" });
        } catch (err) {
          port.postMessage({
            type: "FILE_ACK",
            error: err instanceof Error ? err.message : String(err),
            fatalName: isFatalFileSystemError(err) ? (err as Error).name : undefined,
          });
        }
      })();
      return;
    }

    if (msg.type === "DONE") {
      clearRateLimitTimer();
      void (async () => {
        const finalIndex = (msg.syncIndex as SyncIndex) ?? mergedIndex;
        await saveSyncIndex(finalIndex);
        if (dirHandle && !options.dryRun) {
          await writeEntryToDirectory(dirHandle, {
            path: "export-report.json",
            content: JSON.stringify(msg.report, null, 2) + "\n",
          }).catch(() => {});
          await writeSyncIndexToDirectory(dirHandle, finalIndex).catch(() => {});
        }
        renderSummary(
          msg.report as ExportReport,
          Number(msg.fileCount ?? 0),
          (msg.downloadedFilename as string | null) ?? null,
        );
        port.disconnect();
        activePort = null;
        setRunningState(false);
      })();
      return;
    }

    if (msg.type === "ERROR") {
      clearRateLimitTimer();
      statusHeadlineEl.textContent = `Export failed: ${String(msg.error)}`;
      statusOutputEl.textContent = String(msg.error);
      port.disconnect();
      activePort = null;
      setRunningState(false);
    }
  });

  port.onDisconnect.addListener(() => {
    if (running) {
      clearRateLimitTimer();
      activePort = null;
      setRunningState(false);
    }
  });

  port.postMessage({
    type: "START_EXPORT",
    options,
    delivery,
    existingIndex: mergedIndex,
  });
}

// Event bindings
btnRefreshCtx.addEventListener("click", () => { void refreshContext(); });

btnExportCurrentZip.addEventListener("click", () => {
  if (!detectedEntity) return;
  void startExport(
    {
      modules: [detectedEntity.moduleId],
      currentEntityId: detectedEntity.id,
      dryRun: false,
      incremental: false,
      includeRawJson: optRawJson.checked,
      includeMarkdown: true,
    },
    "zip",
  );
});

btnExportCurrentFolder.addEventListener("click", () => {
  if (!detectedEntity) return;
  void startExport(
    {
      modules: [detectedEntity.moduleId],
      currentEntityId: detectedEntity.id,
      dryRun: false,
      incremental: false,
      includeRawJson: optRawJson.checked,
      includeMarkdown: true,
    },
    "folder",
  );
});

btnPreflight.addEventListener("click", async () => {
  await refreshContext();
  if (!activeTabId) return;
  statusHeadlineEl.textContent = "Testing read-only connection...";
  try {
    const res = (await chrome.tabs.sendMessage(activeTabId, {
      type: "PREFLIGHT",
      moduleIds: getSelectedModules(),
    })) as { appRelease?: string; results: ProbeResult[] };
    const map = new Map<EntityModuleId, ProbeResult>();
    for (const r of res.results) map.set(r.moduleId, r);
    renderModules(map);
    const okCount = res.results.filter((r) => r.status === "available").length;
    statusHeadlineEl.textContent = `Preflight complete (${res.appRelease ?? "Langdock"}): ${okCount}/${res.results.length} selected modules ready.`;
    statusOutputEl.textContent = JSON.stringify(res, null, 2);
  } catch (err) {
    statusHeadlineEl.textContent =
      err instanceof Error ? err.message : "Preflight failed. Refresh the Langdock tab.";
  }
});

btnExport.addEventListener("click", () => {
  const modules = getSelectedModules();
  if (modules.length === 0) {
    statusHeadlineEl.textContent = "Select at least one module to export.";
    return;
  }
  const maxItemsVal = Number.parseInt(optMaxItems.value, 10);
  const delivery = optDelivery.value === "folder" ? "folder" : "zip";
  void startExport(
    {
      modules,
      dryRun: optDryRun.checked,
      incremental: optIncremental.checked,
      includeRawJson: optRawJson.checked,
      includeMarkdown: true,
      maxItemsPerModule: Number.isFinite(maxItemsVal) && maxItemsVal > 0 ? maxItemsVal : undefined,
      sinceIso: computeSinceIso(),
    },
    delivery,
  );
});

btnCancel.addEventListener("click", () => {
  activePort?.postMessage({ type: "CANCEL_EXPORT" });
  statusHeadlineEl.textContent = "Cancelling export...";
});

btnClearSync.addEventListener("click", async () => {
  await saveSyncIndex({});
  statusHeadlineEl.textContent = "Sync history cleared. Next export will fetch all selected items.";
});

btnDownloadErrors.addEventListener("click", () => {
  if (!lastReport) return;
  const blob = new Blob([JSON.stringify(lastReport.errors, null, 2) + "\n"], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `langdock-export-errors-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});

btnSelectTier1.addEventListener("click", () => {
  for (const el of moduleListEl.querySelectorAll<HTMLInputElement>("input[type='checkbox']")) {
    const mod = LANGDOCK_MODULES.find((m) => m.id === el.value);
    el.checked = mod?.tier === 1;
  }
});
btnSelectAll.addEventListener("click", () => {
  for (const el of moduleListEl.querySelectorAll<HTMLInputElement>("input[type='checkbox']")) {
    el.checked = true;
  }
});
btnSelectNone.addEventListener("click", () => {
  for (const el of moduleListEl.querySelectorAll<HTMLInputElement>("input[type='checkbox']")) {
    el.checked = false;
  }
});

for (const ctrl of [optDelivery, optDateRange, optMaxItems, optIncremental, optRawJson, optDryRun]) {
  ctrl.addEventListener("change", persistPrefs);
}

// Disable Save-to-Folder option on browsers without File System Access API (e.g. Firefox).
if (!supportsDirectoryExport()) {
  const folderOpt = optDelivery.querySelector<HTMLOptionElement>('option[value="folder"]');
  if (folderOpt) {
    folderOpt.disabled = true;
    folderOpt.textContent = "Save to Folder (Chromium/Brave/Edge only)";
  }
  btnExportCurrentFolder.hidden = true;
}

renderModules();
void (async () => {
  await loadPrefs();
  const idx = await loadSyncIndex();
  syncCountBadgeEl.textContent = `${Object.keys(idx).length} synced`;
  await refreshContext();
})();
