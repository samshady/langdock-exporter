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
import { ICONS, type IconName } from "./icons.js";

const SYNC_STORAGE_KEY = "langdockExporterSyncIndex";
const PREFS_STORAGE_KEY = "langdockExporterPrefs";

const MODULE_ICONS: Record<EntityModuleId, IconName> = {
  "chats-v1": "message-square",
  "chats-v2": "message-square",
  canvas: "sparkles",
  projects: "folder-kanban",
  skills: "package",
  library: "folder",
  agents: "bot",
  workflows: "git-branch",
  prompts: "bookmark",
  knowledge: "database",
  automations: "clock",
  meetings: "video",
  apps: "blocks",
};

type DeliveryMode = "zip" | "folder" | "dry-run";
type ActiveTabMode = "current" | "bulk";

interface DetectedEntity {
  kind: "chat" | "project";
  moduleId: EntityModuleId;
  id: string;
}

// DOM references
const syncCountBadgeEl = document.getElementById("sync-count-badge") as HTMLSpanElement;
const btnPreflight = document.getElementById("btn-preflight") as HTMLButtonElement;
const tabCurrent = document.getElementById("tab-current") as HTMLButtonElement;
const tabBulk = document.getElementById("tab-bulk") as HTMLButtonElement;
const panelCurrent = document.getElementById("panel-current") as HTMLElement;
const panelBulk = document.getElementById("panel-bulk") as HTMLElement;

const contextIconEl = document.getElementById("context-icon") as HTMLDivElement;
const contextTitleEl = document.getElementById("context-title") as HTMLParagraphElement;
const contextSubtitleEl = document.getElementById("context-subtitle") as HTMLParagraphElement;
const openLangdockRowEl = document.getElementById("open-langdock-row") as HTMLDivElement;
const btnOpenLangdock = document.getElementById("btn-open-langdock") as HTMLButtonElement;

const moduleListEl = document.getElementById("module-list") as HTMLDivElement;
const btnSelectTier1 = document.getElementById("btn-select-tier1") as HTMLButtonElement;
const btnSelectAll = document.getElementById("btn-select-all") as HTMLButtonElement;
const btnSelectNone = document.getElementById("btn-select-none") as HTMLButtonElement;

const optRawJsonCurrent = document.getElementById("opt-raw-json-current") as HTMLInputElement;
const optRawJson = document.getElementById("opt-raw-json") as HTMLInputElement;
const optDateRange = document.getElementById("opt-date-range") as HTMLSelectElement;
const optMaxItems = document.getElementById("opt-max-items") as HTMLInputElement;
const optIncremental = document.getElementById("opt-incremental") as HTMLInputElement;
const btnClearSync = document.getElementById("btn-clear-sync") as HTMLButtonElement;
const currentOptsSummaryEl = document.getElementById("current-opts-summary") as HTMLSpanElement;
const bulkOptsSummaryEl = document.getElementById("bulk-opts-summary") as HTMLSpanElement;

const jobSectionEl = document.getElementById("job-section") as HTMLElement;
const jobHeadlineEl = document.getElementById("job-headline") as HTMLSpanElement;
const jobEtaEl = document.getElementById("job-eta") as HTMLSpanElement;
const progressFillEl = document.getElementById("progress-fill") as HTMLDivElement;
const activityFeedEl = document.getElementById("activity-feed") as HTMLDivElement;
const summaryStripEl = document.getElementById("summary-strip") as HTMLDivElement;
const errorTriageEl = document.getElementById("error-triage") as HTMLDivElement;
const errorListEl = document.getElementById("error-list") as HTMLDivElement;
const btnRetryFailed = document.getElementById("btn-retry-failed") as HTMLButtonElement;
const btnDownloadErrors = document.getElementById("btn-download-errors") as HTMLButtonElement;
const btnCopyDebug = document.getElementById("btn-copy-debug") as HTMLButtonElement;
const statusOutputEl = document.getElementById("status-output") as HTMLPreElement;

const btnPrimaryCta = document.getElementById("btn-primary-cta") as HTMLButtonElement;
const btnSplitMenu = document.getElementById("btn-split-menu") as HTMLButtonElement;
const splitMenuEl = document.getElementById("split-menu") as HTMLDivElement;
const trustIconEl = document.getElementById("trust-icon") as HTMLSpanElement;

let activeMode: ActiveTabMode = "current";
let deliveryMode: DeliveryMode = "zip";
let activePort: chrome.runtime.Port | null = null;
let activeTabId: number | null = null;
let detectedEntity: DetectedEntity | null = null;
let detectedTitle = "";
let lastReport: ExportReport | null = null;
let lastOptions: ExportOptions | null = null;
let rateLimitTimer: ReturnType<typeof setInterval> | null = null;
let ctxDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let syncedCount = 0;

function setSvgIcon(container: HTMLElement, name: IconName): void {
  const parser = new DOMParser();
  const doc = parser.parseFromString(ICONS[name], "image/svg+xml");
  const svg = doc.documentElement;
  container.replaceChildren(document.importNode(svg, true));
}

function hydrateStaticIcons(): void {
  setSvgIcon(btnPreflight, "refresh-cw");
  setSvgIcon(btnSplitMenu, "chevron-up");
  setSvgIcon(trustIconEl, "lock");
  setSvgIcon(contextIconEl, "message-square");

  for (const el of document.querySelectorAll<HTMLElement>("[data-icon]")) {
    const iconName = el.dataset.icon as IconName | undefined;
    if (iconName && iconName in ICONS) {
      setSvgIcon(el, iconName);
    }
  }
  for (const check of document.querySelectorAll<HTMLElement>(".custom-check")) {
    setSvgIcon(check, "check");
  }
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

// Coarse, honest ETA (NN/g guidance: never show jittery hyper-precise countdowns).
function formatCoarseEta(sec: number): string {
  if (sec < 15) return "Less than 15s left";
  if (sec < 60) return `About ${Math.ceil(sec / 10) * 10}s left`;
  const mins = Math.max(1, Math.round(sec / 60));
  return `About ${mins} min left`;
}

function clearRateLimitTimer(): void {
  if (rateLimitTimer) {
    clearInterval(rateLimitTimer);
    rateLimitTimer = null;
  }
}

const hasChromeApi = typeof chrome !== "undefined";

async function loadSyncIndex(): Promise<SyncIndex> {
  if (!hasChromeApi || !chrome.storage?.local) return {};
  try {
    const res = await chrome.storage.local.get(SYNC_STORAGE_KEY);
    const val = res[SYNC_STORAGE_KEY];
    return val && typeof val === "object" ? (val as SyncIndex) : {};
  } catch {
    return {};
  }
}

async function saveSyncIndex(index: SyncIndex): Promise<void> {
  syncedCount = Object.keys(index).length;
  syncCountBadgeEl.textContent = `${syncedCount} synced`;
  updateDisclosureSummaries();
  if (!hasChromeApi || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [SYNC_STORAGE_KEY]: index });
  } catch {
    // Non-fatal in standalone preview
  }
}

async function loadPrefs(): Promise<void> {
  if (!hasChromeApi || !chrome.storage?.local) return;
  try {
    const res = await chrome.storage.local.get(PREFS_STORAGE_KEY);
    const p = res[PREFS_STORAGE_KEY] as Record<string, unknown> | undefined;
    if (!p) return;
    if (p.delivery === "zip" || p.delivery === "folder" || p.delivery === "dry-run") {
      deliveryMode = p.delivery;
    }
    if (typeof p.dateRange === "string") optDateRange.value = p.dateRange;
    if (typeof p.maxItems === "string") optMaxItems.value = p.maxItems;
    if (typeof p.incremental === "boolean") optIncremental.checked = p.incremental;
    if (typeof p.rawJson === "boolean") {
      optRawJson.checked = p.rawJson;
      optRawJsonCurrent.checked = p.rawJson;
    }
  } catch {
    // Standalone preview
  }
}

function persistPrefs(): void {
  updateDisclosureSummaries();
  updatePrimaryCta();
  if (!hasChromeApi || !chrome.storage?.local) return;
  try {
    void chrome.storage.local.set({
      [PREFS_STORAGE_KEY]: {
        delivery: deliveryMode,
        dateRange: optDateRange.value,
        maxItems: optMaxItems.value,
        incremental: optIncremental.checked,
        rawJson: optRawJson.checked,
      },
    });
  } catch {
    // Standalone preview
  }
}

function updateDisclosureSummaries(): void {
  currentOptsSummaryEl.textContent = optRawJsonCurrent.checked
    ? "Markdown + Raw JSON"
    : "Markdown only";

  const dateText =
    optDateRange.value === "all" ? "All time" : `Last ${optDateRange.value}d`;
  const syncText = optIncremental.checked
    ? `Incremental (${syncedCount})`
    : "Full re-export";
  const capVal = Number.parseInt(optMaxItems.value, 10);
  const capText = Number.isFinite(capVal) && capVal > 0 ? `, Cap ${capVal}` : "";
  bulkOptsSummaryEl.textContent = `${dateText}, ${syncText}${capText}`;
}

function setActiveTab(mode: ActiveTabMode): void {
  if (running) return;
  activeMode = mode;
  const isCurrent = mode === "current";
  tabCurrent.classList.toggle("is-active", isCurrent);
  tabBulk.classList.toggle("is-active", !isCurrent);
  tabCurrent.setAttribute("aria-selected", String(isCurrent));
  tabBulk.setAttribute("aria-selected", String(!isCurrent));
  tabCurrent.tabIndex = isCurrent ? 0 : -1;
  tabBulk.tabIndex = isCurrent ? -1 : 0;
  panelCurrent.hidden = !isCurrent;
  panelBulk.hidden = isCurrent;
  updatePrimaryCta();
}

function setDeliveryMode(mode: DeliveryMode): void {
  deliveryMode = mode;
  for (const item of splitMenuEl.querySelectorAll<HTMLButtonElement>("[data-mode]")) {
    item.setAttribute("aria-checked", String(item.dataset.mode === mode));
  }
  closeSplitMenu();
  persistPrefs();
}

function openSplitMenu(): void {
  splitMenuEl.hidden = false;
  btnSplitMenu.setAttribute("aria-expanded", "true");
}

function closeSplitMenu(): void {
  splitMenuEl.hidden = true;
  btnSplitMenu.setAttribute("aria-expanded", "false");
}

function getSelectedModules(): EntityModuleId[] {
  const checked = moduleListEl.querySelectorAll<HTMLInputElement>(
    "input[type='checkbox']:checked",
  );
  return Array.from(checked).map((el) => el.value as EntityModuleId);
}

function updatePrimaryCta(): void {
  const splitWrap = btnPrimaryCta.parentElement;
  if (running) {
    btnPrimaryCta.textContent = "Cancel (keep completed)";
    btnPrimaryCta.classList.add("is-cancel");
    btnPrimaryCta.disabled = false;
    btnSplitMenu.disabled = true;
    splitWrap?.classList.remove("is-disabled");
    return;
  }

  btnPrimaryCta.classList.remove("is-cancel");
  btnSplitMenu.disabled = false;

  const targetSuffix =
    deliveryMode === "folder"
      ? "to Folder"
      : deliveryMode === "dry-run"
        ? "(Dry Run)"
        : "(ZIP)";

  if (activeMode === "current") {
    if (!detectedEntity) {
      btnPrimaryCta.textContent = "Open a Chat or Project to Export";
      btnPrimaryCta.disabled = true;
      splitWrap?.classList.add("is-disabled");
      return;
    }
    const what = detectedEntity.kind === "chat" ? "Current Chat" : "Current Project";
    btnPrimaryCta.textContent = `Export ${what} ${targetSuffix}`;
    btnPrimaryCta.disabled = false;
    splitWrap?.classList.remove("is-disabled");
  } else {
    const count = getSelectedModules().length;
    if (count === 0) {
      btnPrimaryCta.textContent = "Select at least 1 module";
      btnPrimaryCta.disabled = true;
      splitWrap?.classList.add("is-disabled");
      return;
    }
    const verb = deliveryMode === "folder" ? "Sync" : "Export";
    btnPrimaryCta.textContent = `${verb} ${count} ${count === 1 ? "Module" : "Modules"} ${targetSuffix}`;
    btnPrimaryCta.disabled = false;
    splitWrap?.classList.remove("is-disabled");
  }
}

function renderModules(probeMap?: Map<EntityModuleId, ProbeResult>): void {
  const prevChecked = new Set(getSelectedModules());
  const isInitial = moduleListEl.children.length === 0;
  moduleListEl.replaceChildren();

  for (const mod of LANGDOCK_MODULES) {
    const row = document.createElement("label");
    row.className = "module-row";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "sr-only";
    checkbox.value = mod.id;
    checkbox.checked = isInitial ? mod.tier === 1 : prevChecked.has(mod.id);
    checkbox.disabled = running;
    checkbox.addEventListener("change", updatePrimaryCta);

    const checkBoxVisual = document.createElement("span");
    checkBoxVisual.className = "custom-check";
    checkBoxVisual.setAttribute("aria-hidden", "true");
    setSvgIcon(checkBoxVisual, "check");

    const ico = document.createElement("span");
    ico.className = "module-icon";
    ico.setAttribute("aria-hidden", "true");
    setSvgIcon(ico, MODULE_ICONS[mod.id] ?? "folder");

    const label = document.createElement("span");
    label.className = "module-label";
    label.textContent = mod.label;
    label.title = mod.notes;

    row.append(checkbox, checkBoxVisual, ico, label);

    const probe = probeMap?.get(mod.id);
    if (probe) {
      const badge = document.createElement("span");
      if (probe.status === "available") {
        badge.className = "pill pill-ok";
        badge.textContent = "Ready";
      } else if (probe.featureFlagged) {
        badge.className = "pill pill-muted";
        badge.textContent = "Not enabled";
      } else {
        badge.className = "pill pill-err";
        badge.textContent = "Unavailable";
      }
      badge.title = probe.detail;
      row.appendChild(badge);
    } else if (mod.featureFlagged) {
      const badge = document.createElement("span");
      badge.className = "pill pill-muted";
      badge.textContent = "Optional";
      row.appendChild(badge);
    }

    moduleListEl.appendChild(row);
  }
  updatePrimaryCta();
}

function appendFeedRow(
  kind: "ok" | "warn" | "err" | "muted",
  icon: IconName,
  title: string,
  meta: string,
): void {
  activityFeedEl.hidden = false;
  const nearBottom =
    activityFeedEl.scrollHeight - activityFeedEl.scrollTop - activityFeedEl.clientHeight < 28;

  const row = document.createElement("div");
  row.className = "feed-row";

  const ico = document.createElement("span");
  ico.className = `feed-ico ${kind}`;
  ico.setAttribute("aria-hidden", "true");
  setSvgIcon(ico, icon);

  const text = document.createElement("span");
  text.className = "feed-title";
  text.textContent = title;
  text.title = title;

  const right = document.createElement("span");
  right.className = "feed-meta tabular";
  right.textContent = meta;

  row.append(ico, text, right);
  activityFeedEl.appendChild(row);

  // Keep feed bounded so DOM never bloats on 1,000+ chat exports.
  while (activityFeedEl.children.length > 60) {
    activityFeedEl.firstElementChild?.remove();
  }
  if (nearBottom) {
    activityFeedEl.scrollTop = activityFeedEl.scrollHeight;
  }
}

function setRunningState(isRunning: boolean): void {
  running = isRunning;
  btnPreflight.disabled = isRunning;
  tabCurrent.disabled = isRunning;
  tabBulk.disabled = isRunning;
  for (const el of moduleListEl.querySelectorAll<HTMLInputElement>("input[type='checkbox']")) {
    el.disabled = isRunning;
  }
  updatePrimaryCta();
}

async function getActiveLangdockTab(): Promise<chrome.tabs.Tab | null> {
  if (!hasChromeApi || !chrome.tabs?.query) return null;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs.find((t) => t.url?.startsWith("https://app.langdock.com/")) ?? null;
}

async function refreshContext(): Promise<void> {
  if (!hasChromeApi || !chrome.tabs?.query) {
    // Standalone browser preview mode (for Playwright / design QA)
    detectedEntity = {
      kind: "chat",
      moduleId: "chats-v1",
      id: "00000000-0000-4000-8000-000000000001",
    };
    contextIconEl.classList.add("is-detected");
    setSvgIcon(contextIconEl, "message-square");
    contextTitleEl.textContent = "Current Chat detected";
    contextSubtitleEl.textContent = "Ready for instant 1-click Markdown + JSON export.";
    openLangdockRowEl.hidden = true;
    updatePrimaryCta();
    return;
  }

  const tab = await getActiveLangdockTab();
  if (!tab?.id) {
    activeTabId = null;
    detectedEntity = null;
    contextIconEl.classList.remove("is-detected");
    setSvgIcon(contextIconEl, "external-link");
    contextTitleEl.textContent = "Not on Langdock";
    contextSubtitleEl.textContent =
      "Switch to an authenticated Langdock tab to export chats, projects, or files.";
    openLangdockRowEl.hidden = false;
    updatePrimaryCta();
    return;
  }

  activeTabId = tab.id;
  openLangdockRowEl.hidden = true;

  try {
    const ctx = (await chrome.tabs.sendMessage(tab.id, { type: "GET_CONTEXT" })) as {
      url?: string;
      title?: string;
      appRelease?: string;
      detectedEntity?: DetectedEntity | null;
    };
    detectedEntity = ctx?.detectedEntity ?? null;
    detectedTitle = (ctx?.title || "").replace(/\s*[-|]\s*Langdock\s*$/i, "").trim();

    if (detectedEntity) {
      contextIconEl.classList.add("is-detected");
      setSvgIcon(
        contextIconEl,
        detectedEntity.kind === "chat" ? "message-square" : "folder-kanban",
      );
      const kindLabel = detectedEntity.kind === "chat" ? "Chat" : "Project";
      contextTitleEl.textContent = detectedTitle || `${kindLabel} ready`;
      contextSubtitleEl.textContent = `${kindLabel} ${detectedEntity.id.slice(0, 8)} · ${ctx?.appRelease ?? "app.langdock.com"}`;
    } else {
      contextIconEl.classList.remove("is-detected");
      setSvgIcon(contextIconEl, "folder-kanban");
      contextTitleEl.textContent = "Langdock connected";
      contextSubtitleEl.textContent =
        "Open a specific Chat or Project for 1-click export, or switch to Bulk Backup.";
    }
  } catch {
    detectedEntity = null;
    contextIconEl.classList.remove("is-detected");
    setSvgIcon(contextIconEl, "refresh-cw");
    contextTitleEl.textContent = "Refresh Langdock tab";
    contextSubtitleEl.textContent =
      "Reload app.langdock.com once after updating the extension to connect.";
  }

  updatePrimaryCta();
}

function scheduleContextRefresh(): void {
  if (ctxDebounceTimer) clearTimeout(ctxDebounceTimer);
  ctxDebounceTimer = setTimeout(() => {
    void refreshContext();
  }, 200);
}

function computeSinceIso(): string | undefined {
  const days = Number.parseInt(optDateRange.value, 10);
  if (!Number.isFinite(days) || days <= 0) return undefined;
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

function humanizeError(msg: string): string {
  if (/401|403|unauthorized|forbidden/i.test(msg)) {
    return "Access denied or session expired (refresh Langdock tab and retry)";
  }
  if (/404|not found/i.test(msg)) {
    return "Item no longer exists or was deleted";
  }
  if (/429|rate limit/i.test(msg)) {
    return "Rate limited by site (wait a minute, then retry failed)";
  }
  if (/oversized|cap/i.test(msg)) {
    return "File exceeded 50 MB safety cap";
  }
  return msg.slice(0, 100);
}

function renderSummary(
  report: ExportReport,
  fileCount: number,
  downloadedFilename: string | null,
): void {
  lastReport = report;
  const exported = report.modules.reduce((s, m) => s + m.exported, 0);
  const skipped = report.modules.reduce((s, m) => s + m.skippedUnchanged, 0);
  const failed = report.modules.reduce((s, m) => s + m.failed, 0);

  progressFillEl.classList.remove("waiting");
  progressFillEl.classList.toggle("done", failed === 0 && !report.cancelled);
  progressFillEl.style.width = "100%";
  jobEtaEl.textContent = "";

  summaryStripEl.hidden = false;
  summaryStripEl.replaceChildren();
  const tiles: ReadonlyArray<readonly [string, string]> = [
    [String(exported), report.dryRun ? "Found" : "Exported"],
    [String(skipped), "Unchanged"],
    [String(failed), "Failed"],
  ];
  for (const [val, label] of tiles) {
    const cell = document.createElement("div");
    cell.className = "summary-cell tabular";
    const strong = document.createElement("strong");
    strong.textContent = val;
    const span = document.createElement("span");
    span.textContent = label;
    cell.append(strong, span);
    summaryStripEl.appendChild(cell);
  }

  jobHeadlineEl.textContent = report.abortedByFatalError
    ? `Stopped: ${report.abortedByFatalError}`
    : report.cancelled
      ? `Stopped early (${fileCount} files kept)`
      : report.dryRun
        ? `Dry-run complete across ${report.modules.length} module(s)`
        : downloadedFilename
          ? `Saved ${downloadedFilename} (${fileCount} files)`
          : `Saved ${fileCount} files to folder`;

  if (report.errors.length > 0) {
    errorTriageEl.hidden = false;
    errorListEl.replaceChildren();
    const grouped = new Map<string, number>();
    for (const err of report.errors) {
      const reason = humanizeError(err.message);
      grouped.set(reason, (grouped.get(reason) ?? 0) + 1);
    }
    for (const [reason, count] of grouped.entries()) {
      const line = document.createElement("div");
      line.textContent = `${count}x ${reason}`;
      errorListEl.appendChild(line);
    }
    btnRetryFailed.hidden = !lastOptions || report.dryRun;
  } else {
    errorTriageEl.hidden = true;
  }

  statusOutputEl.textContent = JSON.stringify(report, null, 2);
}

function handleProgress(progress: ExportProgress): void {
  clearRateLimitTimer();
  jobSectionEl.hidden = false;

  if (progress.phase === "rate_limited" && progress.rateLimitWaitMs) {
    progressFillEl.classList.add("waiting");
    let remainingSec = Math.max(1, Math.ceil(progress.rateLimitWaitMs / 1000));
    jobHeadlineEl.textContent = `Paused for rate limit. Resuming in ${remainingSec}s`;
    jobEtaEl.textContent = `${remainingSec}s`;
    appendFeedRow("warn", "clock", "Rate limit pause", `${remainingSec}s`);
    rateLimitTimer = setInterval(() => {
      remainingSec = Math.max(0, remainingSec - 1);
      jobHeadlineEl.textContent = `Paused for rate limit. Resuming in ${remainingSec}s`;
      jobEtaEl.textContent = remainingSec > 0 ? `${remainingSec}s` : "";
      if (remainingSec <= 0) clearRateLimitTimer();
    }, 1000);
    return;
  }

  progressFillEl.classList.remove("waiting");
  jobHeadlineEl.textContent = progress.message;
  jobEtaEl.textContent = progress.etaSeconds ? formatCoarseEta(progress.etaSeconds) : "";

  if (progress.total > 0) {
    const pct = Math.min(100, Math.round((progress.completed / progress.total) * 100));
    progressFillEl.style.width = `${pct}%`;
    if (progress.phase === "exporting") {
      const isUnchanged = progress.message.startsWith("Unchanged");
      appendFeedRow(
        isUnchanged ? "muted" : "ok",
        isUnchanged ? "clock" : "check",
        progress.message.replace(/^(Exporting|Unchanged)[^:]*:\s*/i, ""),
        `${progress.completed}/${progress.total}`,
      );
    }
  }
}

async function startExport(options: ExportOptions, delivery: "zip" | "folder"): Promise<void> {
  await refreshContext();
  if (!activeTabId) {
    jobSectionEl.hidden = false;
    jobHeadlineEl.textContent = "Open https://app.langdock.com in the active tab first.";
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
      jobSectionEl.hidden = false;
      jobHeadlineEl.textContent =
        err instanceof Error ? err.message : "Folder selection cancelled.";
      return;
    }
  }

  lastOptions = options;
  setRunningState(true);
  jobSectionEl.hidden = false;
  summaryStripEl.hidden = true;
  errorTriageEl.hidden = true;
  activityFeedEl.replaceChildren();
  activityFeedEl.hidden = true;
  progressFillEl.classList.remove("done", "waiting");
  progressFillEl.style.width = "6%";
  jobEtaEl.textContent = "";
  jobHeadlineEl.textContent = "Starting read-only export...";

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
      jobHeadlineEl.textContent = `Export failed: ${humanizeError(String(msg.error))}`;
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

// Mode tab listeners + ArrowLeft / ArrowRight keyboard navigation
tabCurrent.addEventListener("click", () => setActiveTab("current"));
tabBulk.addEventListener("click", () => setActiveTab("bulk"));
for (const btn of [tabCurrent, tabBulk]) {
  btn.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next = activeMode === "current" ? "bulk" : "current";
      setActiveTab(next);
      (next === "current" ? tabCurrent : tabBulk).focus();
    }
  });
}

// Primary Split CTA + Upward Menu
btnPrimaryCta.addEventListener("click", () => {
  if (running) {
    activePort?.postMessage({ type: "CANCEL_EXPORT" });
    jobHeadlineEl.textContent = "Stopping and keeping completed items...";
    return;
  }

  const isDryRun = deliveryMode === "dry-run";
  const transport: "zip" | "folder" = deliveryMode === "folder" ? "folder" : "zip";

  if (activeMode === "current") {
    if (!detectedEntity) return;
    void startExport(
      {
        modules: [detectedEntity.moduleId],
        currentEntityId: detectedEntity.id,
        dryRun: isDryRun,
        incremental: false,
        includeRawJson: optRawJsonCurrent.checked,
        includeMarkdown: true,
      },
      transport,
    );
    return;
  }

  const modules = getSelectedModules();
  if (modules.length === 0) return;
  const maxItemsVal = Number.parseInt(optMaxItems.value, 10);
  void startExport(
    {
      modules,
      dryRun: isDryRun,
      incremental: optIncremental.checked,
      includeRawJson: optRawJson.checked,
      includeMarkdown: true,
      maxItemsPerModule: Number.isFinite(maxItemsVal) && maxItemsVal > 0 ? maxItemsVal : undefined,
      sinceIso: computeSinceIso(),
    },
    transport,
  );
});

btnSplitMenu.addEventListener("click", (e) => {
  e.stopPropagation();
  if (splitMenuEl.hidden) openSplitMenu();
  else closeSplitMenu();
});

for (const item of splitMenuEl.querySelectorAll<HTMLButtonElement>("[data-mode]")) {
  item.addEventListener("click", () => {
    const mode = item.dataset.mode as DeliveryMode;
    setDeliveryMode(mode);
  });
}

document.addEventListener("click", (e) => {
  if (!splitMenuEl.hidden && !splitMenuEl.contains(e.target as Node) && e.target !== btnSplitMenu) {
    closeSplitMenu();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !splitMenuEl.hidden) {
    closeSplitMenu();
    btnSplitMenu.focus();
  }
});

// Header Preflight / Refresh
btnPreflight.addEventListener("click", async () => {
  btnPreflight.classList.add("is-spinning");
  try {
    await refreshContext();
    if (!activeTabId) return;
    const res = (await chrome.tabs.sendMessage(activeTabId, {
      type: "PREFLIGHT",
      moduleIds: LANGDOCK_MODULES.map((m) => m.id),
    })) as { appRelease?: string; results: ProbeResult[] };
    const map = new Map<EntityModuleId, ProbeResult>();
    for (const r of res.results) map.set(r.moduleId, r);
    renderModules(map);
    const okCount = res.results.filter((r) => r.status === "available").length;
    jobSectionEl.hidden = false;
    jobHeadlineEl.textContent = `Connected (${res.appRelease ?? "Langdock"}): ${okCount} of ${res.results.length} modules ready`;
    progressFillEl.style.width = "100%";
    progressFillEl.classList.add("done");
    statusOutputEl.textContent = JSON.stringify(res, null, 2);
  } catch (err) {
    jobSectionEl.hidden = false;
    jobHeadlineEl.textContent =
      err instanceof Error ? err.message : "Could not reach Langdock tab. Refresh the page.";
  } finally {
    btnPreflight.classList.remove("is-spinning");
  }
});

btnOpenLangdock.addEventListener("click", () => {
  if (hasChromeApi && chrome.tabs?.create) {
    void chrome.tabs.create({ url: "https://app.langdock.com/chat" });
  }
});

btnClearSync.addEventListener("click", async () => {
  await saveSyncIndex({});
  jobSectionEl.hidden = false;
  jobHeadlineEl.textContent = "Sync history cleared.";
});

btnRetryFailed.addEventListener("click", () => {
  if (!lastOptions) return;
  const transport: "zip" | "folder" = deliveryMode === "folder" ? "folder" : "zip";
  // With incremental sync on, already-succeeded items are skipped automatically.
  void startExport({ ...lastOptions, incremental: true, dryRun: false }, transport);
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

btnCopyDebug.addEventListener("click", async (e) => {
  e.preventDefault();
  e.stopPropagation();
  try {
    await navigator.clipboard.writeText(statusOutputEl.textContent || "{}");
    btnCopyDebug.textContent = "Copied";
    setTimeout(() => {
      btnCopyDebug.textContent = "Copy debug JSON";
    }, 1500);
  } catch {
    // Clipboard unavailable
  }
});

btnSelectTier1.addEventListener("click", () => {
  for (const el of moduleListEl.querySelectorAll<HTMLInputElement>("input[type='checkbox']")) {
    const mod = LANGDOCK_MODULES.find((m) => m.id === el.value);
    el.checked = mod?.tier === 1;
  }
  updatePrimaryCta();
});
btnSelectAll.addEventListener("click", () => {
  for (const el of moduleListEl.querySelectorAll<HTMLInputElement>("input[type='checkbox']")) {
    el.checked = true;
  }
  updatePrimaryCta();
});
btnSelectNone.addEventListener("click", () => {
  for (const el of moduleListEl.querySelectorAll<HTMLInputElement>("input[type='checkbox']")) {
    el.checked = false;
  }
  updatePrimaryCta();
});

// Sync both Raw JSON checkboxes together
optRawJsonCurrent.addEventListener("change", () => {
  optRawJson.checked = optRawJsonCurrent.checked;
  persistPrefs();
});
optRawJson.addEventListener("change", () => {
  optRawJsonCurrent.checked = optRawJson.checked;
  persistPrefs();
});
for (const ctrl of [optDateRange, optMaxItems, optIncremental]) {
  ctrl.addEventListener("change", persistPrefs);
}

// Auto-update active-tab context on tab switches and SPA URL updates (without disrupting in-flight jobs).
if (hasChromeApi && chrome.tabs?.onActivated) {
  chrome.tabs.onActivated.addListener(() => {
    if (!running) scheduleContextRefresh();
  });
}
if (hasChromeApi && chrome.tabs?.onUpdated) {
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
    if (!running && (changeInfo.url || changeInfo.status === "complete")) {
      scheduleContextRefresh();
    }
  });
}

// Disable Save-to-Folder on browsers without File System Access API (e.g. Firefox).
if (!supportsDirectoryExport()) {
  const folderItem = splitMenuEl.querySelector<HTMLButtonElement>('[data-mode="folder"]');
  if (folderItem) {
    folderItem.disabled = true;
    const sub = folderItem.querySelector(".menu-item-sub");
    if (sub) sub.textContent = "Chromium / Brave / Edge only";
  }
}

hydrateStaticIcons();
renderModules();
void (async () => {
  await loadPrefs();
  setDeliveryMode(deliveryMode);
  const idx = await loadSyncIndex();
  syncedCount = Object.keys(idx).length;
  syncCountBadgeEl.textContent = `${syncedCount} synced`;
  updateDisclosureSummaries();
  await refreshContext();
})();
