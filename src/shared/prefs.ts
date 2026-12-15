import type { ExportReport, SyncIndex } from "../core/types.js";

export const SYNC_STORAGE_KEY = "langdockExporterSyncIndex";
export const PREFS_STORAGE_KEY = "langdockExporterPrefs";
export const LAST_REPORT_STORAGE_KEY = "langdockExporterLastReport";

export type DeliveryMode = "zip" | "folder" | "dry-run";
export type OptionsSection = "general" | "advanced" | "help" | "diagnostics";

export interface ExporterPrefs {
  delivery: DeliveryMode;
  dateRange: "all" | "7" | "30" | "90";
  maxItems: string;
  incremental: boolean;
  rawJson: boolean;
}

export const DEFAULT_PREFS: ExporterPrefs = {
  delivery: "zip",
  dateRange: "all",
  maxItems: "",
  incremental: true,
  rawJson: true,
};

export const hasChromeApi = typeof chrome !== "undefined";

export async function loadPrefs(): Promise<ExporterPrefs> {
  if (!hasChromeApi || !chrome.storage?.local) return { ...DEFAULT_PREFS };
  try {
    const res = await chrome.storage.local.get(PREFS_STORAGE_KEY);
    const p = res[PREFS_STORAGE_KEY] as Partial<ExporterPrefs> | undefined;
    if (!p || typeof p !== "object") return { ...DEFAULT_PREFS };
    return {
      delivery:
        p.delivery === "zip" || p.delivery === "folder" || p.delivery === "dry-run"
          ? p.delivery
          : DEFAULT_PREFS.delivery,
      dateRange:
        p.dateRange === "all" || p.dateRange === "7" || p.dateRange === "30" || p.dateRange === "90"
          ? p.dateRange
          : DEFAULT_PREFS.dateRange,
      maxItems: typeof p.maxItems === "string" ? p.maxItems : DEFAULT_PREFS.maxItems,
      incremental:
        typeof p.incremental === "boolean" ? p.incremental : DEFAULT_PREFS.incremental,
      rawJson: typeof p.rawJson === "boolean" ? p.rawJson : DEFAULT_PREFS.rawJson,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export async function savePrefs(prefs: ExporterPrefs): Promise<void> {
  if (!hasChromeApi || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [PREFS_STORAGE_KEY]: prefs });
  } catch {
    // Non-fatal
  }
}

export async function loadSyncIndex(): Promise<SyncIndex> {
  if (!hasChromeApi || !chrome.storage?.local) return {};
  try {
    const res = await chrome.storage.local.get(SYNC_STORAGE_KEY);
    const val = res[SYNC_STORAGE_KEY];
    return val && typeof val === "object" ? (val as SyncIndex) : {};
  } catch {
    return {};
  }
}

export async function saveSyncIndex(index: SyncIndex): Promise<void> {
  if (!hasChromeApi || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [SYNC_STORAGE_KEY]: index });
  } catch {
    // Non-fatal
  }
}

export async function loadLastReport(): Promise<ExportReport | null> {
  if (!hasChromeApi || !chrome.storage?.local) return null;
  try {
    const res = await chrome.storage.local.get(LAST_REPORT_STORAGE_KEY);
    const val = res[LAST_REPORT_STORAGE_KEY];
    return val && typeof val === "object" ? (val as ExportReport) : null;
  } catch {
    return null;
  }
}

export async function saveLastReport(report: ExportReport): Promise<void> {
  if (!hasChromeApi || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [LAST_REPORT_STORAGE_KEY]: report });
  } catch {
    // Non-fatal
  }
}

// Singleton-tab opener for options.html with deep-link section hash (#general, #advanced, #help, #diagnostics).
// Querying our own extension's options.html URL requires zero extra permissions in MV3.
export async function openOptionsSection(section: OptionsSection): Promise<void> {
  if (!hasChromeApi || !chrome.runtime?.getURL) {
    window.open(`options.html#${section}`, "_blank");
    return;
  }
  const baseUrl = chrome.runtime.getURL("options.html");
  const targetUrl = `${baseUrl}#${section}`;

  try {
    if (chrome.tabs?.query) {
      const existingTabs = await chrome.tabs.query({ url: `${baseUrl}*` });
      const existing = existingTabs[0];
      if (existing?.id !== undefined) {
        await chrome.tabs.update(existing.id, { active: true, url: targetUrl });
        if (existing.windowId !== undefined && chrome.windows?.update) {
          await chrome.windows.update(existing.windowId, { focused: true });
        }
        return;
      }
    }
    if (chrome.tabs?.create) {
      await chrome.tabs.create({ url: targetUrl });
      return;
    }
  } catch {
    // Fallback below
  }

  if (chrome.runtime.openOptionsPage) {
    await chrome.runtime.openOptionsPage();
  }
}
