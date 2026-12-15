import { LANGDOCK_MODULES } from "../adapters/langdock/index.js";
import type {
  EntityModuleId,
  ExportOptions,
  ExportProgress,
  ExportReport,
  SyncIndex,
} from "../core/types.js";
import {
  getDirectoryExportUnavailableReason,
  isFatalFileSystemError,
  pickExportDirectory,
  readSyncIndexFromDirectory,
  supportsDirectoryExport,
  writeEntryToDirectory,
  writeSyncIndexToDirectory,
} from "../packaging/folder.js";
import { ICONS, setSvgIcon, type IconName } from "../shared/icons.js";
import {
  DEFAULT_PREFS,
  PREFS_STORAGE_KEY,
  SYNC_STORAGE_KEY,
  hasChromeApi,
  loadPrefs,
  loadSyncIndex,
  openOptionsSection,
  saveLastReport,
  savePrefs,
  saveSyncIndex,
  type DeliveryMode,
  type ExporterPrefs,
} from "../shared/prefs.js";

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

const CORE_SUBTITLES: Partial<Record<EntityModuleId, string>> = {
  "chats-v1": "Messages, Canvas docs & attachments",
  projects: "Instructions, files & project chats",
};

type ActiveTabMode = "current" | "bulk";

interface DetectedEntity {
  kind: "chat" | "project";
  moduleId: EntityModuleId;
  id: string;
}

// DOM references
const btnHelp = document.getElementById("btn-help") as HTMLButtonElement;
const btnSettings = document.getElementById("btn-settings") as HTMLButtonElement;
const tabCurrent = document.getElementById("tab-current") as HTMLButtonElement;
const tabBulk = document.getElementById("tab-bulk") as HTMLButtonElement;
const panelCurrent = document.getElementById("panel-current") as HTMLElement;
const panelBulk = document.getElementById("panel-bulk") as HTMLElement;

const contextIconEl = document.getElementById("context-icon") as HTMLDivElement;
const contextTitleEl = document.getElementById("context-title") as HTMLParagraphElement;
const contextSubtitleEl = document.getElementById("context-subtitle") as HTMLParagraphElement;
const openLangdockRowEl = document.getElementById("open-langdock-row") as HTMLDivElement;
const btnOpenLangdock = document.getElementById("btn-open-langdock") as HTMLButtonElement;
const currentFormatNoteEl = document.getElementById("current-format-note") as HTMLSpanElement;
const btnCurrentMoreSettings = document.getElementById("btn-current-more-settings") as HTMLButtonElement;

const moduleListEl = document.getElementById("module-list") as HTMLDivElement;
const btnSelectRecommended = document.getElementById("btn-select-recommended") as HTMLButtonElement;
const btnSelectAll = document.getElementById("btn-select-all") as HTMLButtonElement;
const btnSelectNone = document.getElementById("btn-select-none") as HTMLButtonElement;

const optDateRange = document.getElementById("opt-date-range") as HTMLSelectElement;
const optIncremental = document.getElementById("opt-incremental") as HTMLInputElement;
const bulkOptsSummaryEl = document.getElementById("bulk-opts-summary") as HTMLSpanElement;
const btnBulkMoreSettings = document.getElementById("btn-bulk-more-settings") as HTMLButtonElement;

const jobSectionEl = document.getElementById("job-section") as HTMLElement;
const jobHeadlineEl = document.getElementById("job-headline") as HTMLSpanElement;
const jobEtaEl = document.getElementById("job-eta") as HTMLSpanElement;
const progressFillEl = document.getElementById("progress-fill") as HTMLDivElement;
const activityFeedEl = document.getElementById("activity-feed") as HTMLDivElement;
const summaryStripEl = document.getElementById("summary-strip") as HTMLDivElement;
const errorTriageEl = document.getElementById("error-triage") as HTMLDivElement;
const errorListEl = document.getElementById("error-list") as HTMLDivElement;
const btnRetryFailed = document.getElementById("btn-retry-failed") as HTMLButtonElement;
const btnOpenDiagnostics = document.getElementById("btn-open-diagnostics") as HTMLButtonElement;

const btnPrimaryCta = document.getElementById("btn-primary-cta") as HTMLButtonElement;
const btnSplitMenu = document.getElementById("btn-split-menu") as HTMLButtonElement;
const splitMenuEl = document.getElementById("split-menu") as HTMLDivElement;
const trustIconEl = document.getElementById("trust-icon") as HTMLSpanElement;
const btnHowItWorks = document.getElementById("btn-how-it-works") as HTMLButtonElement;

let activeMode: ActiveTabMode = "current";
let prefs: ExporterPrefs = { ...DEFAULT_PREFS };
let activePort: chrome.runtime.Port | null = null;
let activeTabId: number | null = null;
let detectedEntity: DetectedEntity | null = null;
let detectedTitle = "";
let lastOptions: ExportOptions | null = null;
let rateLimitTimer: ReturnType<typeof setInterval> | null = null;
let ctxDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let running = false;

function hydrateStaticIcons(): void {
  setSvgIcon(btnHelp, "help-circle");
  setSvgIcon(btnSettings, "settings");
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

function applyPrefsToUi(): void {
  optDateRange.value = prefs.dateRange;
  optIncremental.checked = prefs.incremental;
  for (const item of splitMenuEl.querySelectorAll<HTMLButtonElement>("[data-mode]")) {
    item.setAttribute("aria-checked", String(item.dataset.mode === prefs.delivery));
  }
  currentFormatNoteEl.textContent = prefs.rawJson
    ? "Saves readable Markdown documents, attachments & data files."
    : "Saves readable Markdown documents and attachments.";

  const dateText = prefs.dateRange === "all" ? "All time" : `Last ${prefs.dateRange}d`;
  const syncText = prefs.incremental ? "new & changed" : "all items";
  const capVal = Number.parseInt(prefs.maxItems, 10);
  const capText = Number.isFinite(capVal) && capVal > 0 ? `, limit ${capVal}` : "";
  bulkOptsSummaryEl.textContent = `${dateText}, ${syncText}${capText}`;
  updatePrimaryCta();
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
  prefs = { ...prefs, delivery: mode };
  closeSplitMenu();
  applyPrefsToUi();
  void savePrefs(prefs);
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
    btnPrimaryCta.textContent = "Stop export (keeps saved items)";
    btnPrimaryCta.classList.add("is-cancel");
    btnPrimaryCta.disabled = false;
    btnSplitMenu.disabled = true;
    splitWrap?.classList.remove("is-disabled");
    return;
  }

  btnPrimaryCta.classList.remove("is-cancel");
  btnSplitMenu.disabled = false;

  const targetSuffix =
    prefs.delivery === "folder"
      ? "to folder"
      : prefs.delivery === "dry-run"
        ? "(preview)"
        : "(ZIP)";

  if (activeMode === "current") {
    if (!detectedEntity) {
      btnPrimaryCta.textContent = "Open a chat or project to export";
      btnPrimaryCta.disabled = true;
      splitWrap?.classList.add("is-disabled");
      return;
    }
    const what = detectedEntity.kind === "chat" ? "this chat" : "this project";
    btnPrimaryCta.textContent = `Export ${what} ${targetSuffix}`;
    btnPrimaryCta.disabled = false;
    splitWrap?.classList.remove("is-disabled");
  } else {
    const selected = getSelectedModules();
    if (selected.length === 0) {
      btnPrimaryCta.textContent = "Select at least 1 category";
      btnPrimaryCta.disabled = true;
      splitWrap?.classList.add("is-disabled");
      return;
    }
    if (selected.length === 1) {
      const mod = LANGDOCK_MODULES.find((m) => m.id === selected[0]);
      btnPrimaryCta.textContent = `Back up ${mod?.label ?? "1 category"} ${targetSuffix}`;
    } else if (selected.length === LANGDOCK_MODULES.length) {
      btnPrimaryCta.textContent = `Back up everything ${targetSuffix}`;
    } else {
      btnPrimaryCta.textContent = `Back up ${selected.length} categories ${targetSuffix}`;
    }
    btnPrimaryCta.disabled = false;
    splitWrap?.classList.remove("is-disabled");
  }
}

function renderModules(): void {
  const prevChecked = new Set(getSelectedModules());
  const isInitial = moduleListEl.children.length === 0;
  moduleListEl.replaceChildren();

  for (const mod of LANGDOCK_MODULES) {
    const row = document.createElement("label");
    row.className = "module-row";
    row.title = mod.notes;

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

    const textCol = document.createElement("span");
    textCol.className = "module-text-col";

    const label = document.createElement("span");
    label.className = "module-label";
    label.textContent = mod.label;
    textCol.appendChild(label);

    const subText = CORE_SUBTITLES[mod.id];
    if (subText) {
      const sub = document.createElement("span");
      sub.className = "module-sub";
      sub.textContent = subText;
      textCol.appendChild(sub);
    }

    row.append(checkbox, checkBoxVisual, ico, textCol);

    if (mod.featureFlagged) {
      const badge = document.createElement("span");
      badge.className = "pill pill-muted";
      badge.textContent = "If enabled";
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

  while (activityFeedEl.children.length > 60) {
    activityFeedEl.firstElementChild?.remove();
  }
  if (nearBottom) {
    activityFeedEl.scrollTop = activityFeedEl.scrollHeight;
  }
}

function setRunningState(isRunning: boolean): void {
  running = isRunning;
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
    detectedEntity = {
      kind: "chat",
      moduleId: "chats-v1",
      id: "00000000-0000-4000-8000-000000000001",
    };
    contextIconEl.classList.add("is-detected");
    setSvgIcon(contextIconEl, "message-square");
    contextTitleEl.textContent = "Quarterly Strategy Review";
    contextSubtitleEl.textContent =
      "Ready to save this chat with its Canvas docs and attachments.";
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
    contextTitleEl.textContent = "Open Langdock to start";
    contextSubtitleEl.textContent =
      "Switch to a Langdock tab you're signed into, then export from here.";
    openLangdockRowEl.hidden = false;
    updatePrimaryCta();
    return;
  }

  activeTabId = tab.id;
  openLangdockRowEl.hidden = true;

  try {
    const ctx = (await chrome.tabs.sendMessage(tab.id, { type: "GET_CONTEXT" })) as {
      title?: string;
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
      if (detectedEntity.kind === "chat") {
        contextTitleEl.textContent = detectedTitle || "Current chat";
        contextSubtitleEl.textContent =
          "Ready to save this chat with its Canvas docs and attachments.";
      } else {
        contextTitleEl.textContent = detectedTitle || "Current project";
        contextSubtitleEl.textContent =
          "Ready to save project instructions, attached files, and project chats.";
      }
    } else {
      contextIconEl.classList.remove("is-detected");
      setSvgIcon(contextIconEl, "folder-kanban");
      contextTitleEl.textContent = "Connected to Langdock";
      contextSubtitleEl.textContent =
        "Open any chat or project to export it, or switch to Full Backup.";
    }
  } catch {
    detectedEntity = null;
    contextIconEl.classList.remove("is-detected");
    setSvgIcon(contextIconEl, "refresh-cw");
    contextTitleEl.textContent = "Reload your Langdock tab";
    contextSubtitleEl.textContent =
      "Refresh the Langdock page once so the extension can connect.";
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
  const days = Number.parseInt(prefs.dateRange, 10);
  if (!Number.isFinite(days) || days <= 0) return undefined;
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

function humanizeError(msg: string): string {
  if (/401|403|unauthorized|forbidden/i.test(msg)) {
    return "Your Langdock session expired. Refresh the Langdock tab and try again.";
  }
  if (/404|not found/i.test(msg)) {
    return "Item was deleted or is no longer accessible.";
  }
  if (/429|rate limit/i.test(msg)) {
    return "Langdock temporarily paused requests. Wait a moment, then retry failed items.";
  }
  if (/oversized|cap/i.test(msg)) {
    return "Skipped file over 50 MB (size limit).";
  }
  return msg.slice(0, 100);
}

function renderSummary(
  report: ExportReport,
  fileCount: number,
  downloadedFilename: string | null,
): void {
  void saveLastReport(report);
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
    [String(exported), report.dryRun ? "Found" : "Saved"],
    [String(skipped), "Unchanged"],
    [String(failed), "Could not save"],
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
        ? `Preview complete across ${report.modules.length} ${report.modules.length === 1 ? "category" : "categories"}`
        : downloadedFilename
          ? `Saved ${downloadedFilename} (${fileCount} files)`
          : `Saved ${fileCount} files to your folder`;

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
      line.textContent = count > 1 ? `${count} items: ${reason}` : reason;
      errorListEl.appendChild(line);
    }
    btnRetryFailed.hidden = !lastOptions || report.dryRun;
  } else {
    errorTriageEl.hidden = true;
  }
}

function handleProgress(progress: ExportProgress): void {
  clearRateLimitTimer();
  jobSectionEl.hidden = false;

  if (progress.phase === "rate_limited" && progress.rateLimitWaitMs) {
    progressFillEl.classList.add("waiting");
    let remainingSec = Math.max(1, Math.ceil(progress.rateLimitWaitMs / 1000));
    jobHeadlineEl.textContent = `Langdock asked us to slow down. Continuing in ${remainingSec}s...`;
    jobEtaEl.textContent = `${remainingSec}s`;
    appendFeedRow("warn", "clock", "Waiting briefly for Langdock", `${remainingSec}s`);
    rateLimitTimer = setInterval(() => {
      remainingSec = Math.max(0, remainingSec - 1);
      jobHeadlineEl.textContent = `Langdock asked us to slow down. Continuing in ${remainingSec}s...`;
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
    jobHeadlineEl.textContent = "Open Langdock and sign in to get started.";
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
  jobHeadlineEl.textContent = "Starting backup...";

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
      jobHeadlineEl.textContent = humanizeError(String(msg.error));
      errorTriageEl.hidden = false;
      errorListEl.replaceChildren();
      const line = document.createElement("div");
      line.textContent = humanizeError(String(msg.error));
      errorListEl.appendChild(line);
      btnRetryFailed.hidden = true;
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

// Header & Footer deep links to full-tab options.html (singleton tab!)
btnHelp.addEventListener("click", () => { void openOptionsSection("help"); });
btnSettings.addEventListener("click", () => { void openOptionsSection("general"); });
btnHowItWorks.addEventListener("click", () => { void openOptionsSection("help"); });
btnCurrentMoreSettings.addEventListener("click", () => { void openOptionsSection("general"); });
btnBulkMoreSettings.addEventListener("click", () => { void openOptionsSection("general"); });
btnOpenDiagnostics.addEventListener("click", () => { void openOptionsSection("diagnostics"); });

// Mode tabs + keyboard arrow support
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
    jobHeadlineEl.textContent = "Stopping and keeping items already saved...";
    return;
  }

  const isDryRun = prefs.delivery === "dry-run";
  const transport: "zip" | "folder" = prefs.delivery === "folder" ? "folder" : "zip";

  if (activeMode === "current") {
    if (!detectedEntity) return;
    void startExport(
      {
        modules: [detectedEntity.moduleId],
        currentEntityId: detectedEntity.id,
        dryRun: isDryRun,
        incremental: false,
        includeRawJson: prefs.rawJson,
        includeMarkdown: true,
      },
      transport,
    );
    return;
  }

  const modules = getSelectedModules();
  if (modules.length === 0) return;
  const maxItemsVal = Number.parseInt(prefs.maxItems, 10);
  void startExport(
    {
      modules,
      dryRun: isDryRun,
      incremental: prefs.incremental,
      includeRawJson: prefs.rawJson,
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
    setDeliveryMode(item.dataset.mode as DeliveryMode);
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

btnOpenLangdock.addEventListener("click", () => {
  if (hasChromeApi && chrome.tabs?.create) {
    void chrome.tabs.create({ url: "https://app.langdock.com/chat" });
  }
});

btnRetryFailed.addEventListener("click", () => {
  if (!lastOptions) return;
  const transport: "zip" | "folder" = prefs.delivery === "folder" ? "folder" : "zip";
  void startExport({ ...lastOptions, incremental: true, dryRun: false }, transport);
});

btnSelectRecommended.addEventListener("click", () => {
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

optDateRange.addEventListener("change", () => {
  prefs = { ...prefs, dateRange: optDateRange.value as ExporterPrefs["dateRange"] };
  applyPrefsToUi();
  void savePrefs(prefs);
});

optIncremental.addEventListener("change", () => {
  prefs = { ...prefs, incremental: optIncremental.checked };
  applyPrefsToUi();
  void savePrefs(prefs);
});

// Live two-way sync whenever user edits defaults in options.html!
if (hasChromeApi && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[PREFS_STORAGE_KEY]) {
      void loadPrefs().then((loaded) => {
        prefs = loaded;
        applyPrefsToUi();
      });
    }
    if (changes[SYNC_STORAGE_KEY]) {
      applyPrefsToUi();
    }
  });
}

// Auto-update active-tab context on tab switches and SPA URL updates.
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

if (!supportsDirectoryExport()) {
  const folderItem = splitMenuEl.querySelector<HTMLButtonElement>('[data-mode="folder"]');
  if (folderItem) {
    folderItem.disabled = true;
    const sub = folderItem.querySelector(".menu-item-sub");
    if (sub) sub.textContent = getDirectoryExportUnavailableReason(true);
  }
}

hydrateStaticIcons();
renderModules();
void (async () => {
  prefs = await loadPrefs();
  applyPrefsToUi();
  await refreshContext();
})();
