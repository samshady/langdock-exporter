import { LANGDOCK_MODULES } from "../adapters/langdock/index.js";
import type { ExportReport, ProbeResult } from "../core/types.js";
import {
  getDirectoryExportUnavailableReason,
  supportsDirectoryExport,
} from "../packaging/folder.js";
import { ICONS, setSvgIcon, type IconName } from "../shared/icons.js";
import {
  DEFAULT_PREFS,
  LAST_REPORT_STORAGE_KEY,
  PREFS_STORAGE_KEY,
  SYNC_STORAGE_KEY,
  hasChromeApi,
  loadLastReport,
  loadPrefs,
  loadSyncIndex,
  savePrefs,
  saveSyncIndex,
  type DeliveryMode,
  type ExporterPrefs,
  type OptionsSection,
} from "../shared/prefs.js";

const VALID_SECTIONS: ReadonlySet<OptionsSection> = new Set([
  "general",
  "advanced",
  "help",
  "diagnostics",
]);

const saveToastEl = document.getElementById("save-toast") as HTMLDivElement;
const extVersionEl = document.getElementById("ext-version") as HTMLDivElement;
const optDefaultDate = document.getElementById("opt-default-date") as HTMLSelectElement;
const optRawJson = document.getElementById("opt-raw-json") as HTMLInputElement;
const optIncremental = document.getElementById("opt-incremental") as HTMLInputElement;
const optMaxItems = document.getElementById("opt-max-items") as HTMLInputElement;
const historyCountLabelEl = document.getElementById("history-count-label") as HTMLElement;
const folderSupportNoteEl = document.getElementById("folder-support-note") as HTMLSpanElement;

const btnClearHistory = document.getElementById("btn-clear-history") as HTMLButtonElement;
const btnResetPrefs = document.getElementById("btn-reset-prefs") as HTMLButtonElement;
const btnRunCheck = document.getElementById("btn-run-check") as HTMLButtonElement;
const checkStatusEl = document.getElementById("check-status") as HTMLParagraphElement;
const checkTableEl = document.getElementById("check-table") as HTMLTableElement;
const checkTableBodyEl = document.getElementById("check-table-body") as HTMLTableSectionElement;
const categoryTableBodyEl = document.getElementById("category-table-body") as HTMLTableSectionElement;
const lastReportPreEl = document.getElementById("last-report-pre") as HTMLPreElement;
const btnCopyReport = document.getElementById("btn-copy-report") as HTMLButtonElement;
const btnDownloadReport = document.getElementById("btn-download-report") as HTMLButtonElement;

let prefs: ExporterPrefs = { ...DEFAULT_PREFS };
let lastReport: ExportReport | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showSavedToast(text: string = "Saved"): void {
  saveToastEl.textContent = text;
  saveToastEl.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    saveToastEl.hidden = true;
  }, 1600);
}

function hydrateIcons(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-icon]")) {
    const iconName = el.dataset.icon as IconName | undefined;
    if (iconName && iconName in ICONS) {
      setSvgIcon(el, iconName);
    }
  }
}

function resolveSectionFromHash(): OptionsSection {
  const raw = window.location.hash.replace(/^#/, "") as OptionsSection;
  return VALID_SECTIONS.has(raw) ? raw : "general";
}

function activateSection(section: OptionsSection): void {
  for (const link of document.querySelectorAll<HTMLAnchorElement>(".nav-item")) {
    link.classList.toggle("is-active", link.dataset.section === section);
  }
  for (const panel of document.querySelectorAll<HTMLElement>(".page-section")) {
    panel.hidden = panel.dataset.panel !== section;
  }
}

function applyPrefsToForm(): void {
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="delivery"]')) {
    radio.checked = radio.value === prefs.delivery;
  }
  optDefaultDate.value = prefs.dateRange;
  optRawJson.checked = prefs.rawJson;
  optIncremental.checked = prefs.incremental;
  optMaxItems.value = prefs.maxItems;
}

function renderCategoryTable(): void {
  categoryTableBodyEl.replaceChildren();
  for (const mod of LANGDOCK_MODULES) {
    const tr = document.createElement("tr");
    const tdName = document.createElement("td");
    const strong = document.createElement("strong");
    strong.textContent = mod.label;
    tdName.appendChild(strong);

    const tdDesc = document.createElement("td");
    tdDesc.textContent = mod.notes;

    tr.append(tdName, tdDesc);
    categoryTableBodyEl.appendChild(tr);
  }
}

async function refreshHistoryCount(): Promise<void> {
  const idx = await loadSyncIndex();
  const count = Object.keys(idx).length;
  historyCountLabelEl.textContent =
    count === 1
      ? "1 item remembered on this computer"
      : `${count} items remembered on this computer`;
}

async function refreshLastReport(): Promise<void> {
  lastReport = await loadLastReport();
  lastReportPreEl.textContent = lastReport
    ? JSON.stringify(lastReport, null, 2)
    : "No export has been run in this browser profile yet.";
}

async function persistAndNotify(next: ExporterPrefs): Promise<void> {
  prefs = next;
  await savePrefs(prefs);
  showSavedToast("Saved");
}

// Form auto-save bindings
for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="delivery"]')) {
  radio.addEventListener("change", () => {
    if (radio.checked) {
      void persistAndNotify({ ...prefs, delivery: radio.value as DeliveryMode });
    }
  });
}

optDefaultDate.addEventListener("change", () => {
  void persistAndNotify({
    ...prefs,
    dateRange: optDefaultDate.value as ExporterPrefs["dateRange"],
  });
});

optRawJson.addEventListener("change", () => {
  void persistAndNotify({ ...prefs, rawJson: optRawJson.checked });
});

optIncremental.addEventListener("change", () => {
  void persistAndNotify({ ...prefs, incremental: optIncremental.checked });
});

optMaxItems.addEventListener("change", () => {
  const raw = optMaxItems.value.trim();
  const n = Number.parseInt(raw, 10);
  const clean = Number.isFinite(n) && n > 0 ? String(n) : "";
  optMaxItems.value = clean;
  void persistAndNotify({ ...prefs, maxItems: clean });
});

btnClearHistory.addEventListener("click", async () => {
  await saveSyncIndex({});
  await refreshHistoryCount();
  showSavedToast("Export history cleared");
});

btnResetPrefs.addEventListener("click", async () => {
  prefs = { ...DEFAULT_PREFS };
  applyPrefsToForm();
  await savePrefs(prefs);
  showSavedToast("Defaults restored");
});

// Diagnostics: Live read-only connection check
btnRunCheck.addEventListener("click", async () => {
  if (!hasChromeApi || !chrome.tabs?.query) {
    checkStatusEl.textContent = "Open this page from the installed extension to run a live check.";
    return;
  }
  btnRunCheck.disabled = true;
  checkStatusEl.textContent = "Checking your open Langdock tab...";

  try {
    const tabs = await chrome.tabs.query({ url: "https://app.langdock.com/*" });
    const target = tabs.find((t) => t.id !== undefined);
    if (!target?.id) {
      checkStatusEl.textContent =
        "No open https://app.langdock.com tab found. Open Langdock and sign in first.";
      checkTableEl.hidden = true;
      return;
    }

    const res = (await chrome.tabs.sendMessage(target.id, {
      type: "PREFLIGHT",
      moduleIds: LANGDOCK_MODULES.map((m) => m.id),
    })) as { appRelease?: string; results: ProbeResult[] };

    checkTableBodyEl.replaceChildren();
    let readyCount = 0;
    for (const r of res.results) {
      if (r.status === "available") readyCount += 1;
      const tr = document.createElement("tr");

      const tdName = document.createElement("td");
      tdName.textContent = r.label;

      const tdStatus = document.createElement("td");
      const pill = document.createElement("span");
      if (r.status === "available") {
        pill.className = "status-pill status-ok";
        pill.textContent = "Ready";
      } else if (r.featureFlagged) {
        pill.className = "status-pill status-muted";
        pill.textContent = "Not enabled";
      } else {
        pill.className = "status-pill status-err";
        pill.textContent = "Unavailable";
      }
      tdStatus.appendChild(pill);

      const tdDetail = document.createElement("td");
      tdDetail.textContent = r.detail;

      tr.append(tdName, tdStatus, tdDetail);
      checkTableBodyEl.appendChild(tr);
    }

    checkTableEl.hidden = false;
    checkStatusEl.textContent = `Connected (${res.appRelease ?? "Langdock"}): ${readyCount} of ${res.results.length} categories ready.`;
  } catch (err) {
    checkStatusEl.textContent =
      err instanceof Error
        ? `Could not reach Langdock tab (${err.message}). Refresh the Langdock tab and try again.`
        : "Could not reach Langdock tab. Refresh the Langdock tab and try again.";
  } finally {
    btnRunCheck.disabled = false;
  }
});

btnCopyReport.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(lastReportPreEl.textContent || "{}");
    showSavedToast("Report copied");
  } catch {
    showSavedToast("Clipboard unavailable");
  }
});

btnDownloadReport.addEventListener("click", () => {
  const text = lastReportPreEl.textContent || "{}";
  const blob = new Blob([text + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `langdock-exporter-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});

// Live sync if preferences or history change from the Side Panel
if (hasChromeApi && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[PREFS_STORAGE_KEY]) {
      void loadPrefs().then((loaded) => {
        prefs = loaded;
        applyPrefsToForm();
      });
    }
    if (changes[SYNC_STORAGE_KEY]) {
      void refreshHistoryCount();
    }
    if (changes[LAST_REPORT_STORAGE_KEY]) {
      void refreshLastReport();
    }
  });
}

window.addEventListener("hashchange", () => {
  activateSection(resolveSectionFromHash());
});

if (!supportsDirectoryExport()) {
  const folderRadio = document.querySelector<HTMLInputElement>('input[name="delivery"][value="folder"]');
  if (folderRadio) folderRadio.disabled = true;
  folderSupportNoteEl.textContent = getDirectoryExportUnavailableReason(false);
}

if (hasChromeApi && chrome.runtime?.getManifest) {
  extVersionEl.textContent = `v${chrome.runtime.getManifest().version}`;
}

hydrateIcons();
renderCategoryTable();
activateSection(resolveSectionFromHash());

void (async () => {
  prefs = await loadPrefs();
  applyPrefsToForm();
  await refreshHistoryCount();
  await refreshLastReport();
})();
