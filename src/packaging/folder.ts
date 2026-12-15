import type { ExportFileEntry, SyncIndex } from "../core/types.js";

const SYNC_INDEX_FILENAME = ".langdock-export-index.json";

export interface DirectoryPickerWindow {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: "read" | "readwrite";
  }) => Promise<FileSystemDirectoryHandle>;
}

const FATAL_FS_ERROR_NAMES = new Set([
  "NotAllowedError",
  "SecurityError",
  "AbortError",
  "QuotaExceededError",
]);

export function isFatalFileSystemError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: string }).name;
  return typeof name === "string" && FATAL_FS_ERROR_NAMES.has(name);
}

export function isBraveBrowser(): boolean {
  const nav = globalThis.navigator as
    | (Navigator & { brave?: { isBrave?: () => Promise<boolean> } })
    | undefined;
  return Boolean(nav && "brave" in nav && nav.brave);
}

export function getDirectoryExportUnavailableReason(compact = false): string {
  if (isBraveBrowser()) {
    return compact
      ? "In Brave, enable brave://flags/#file-system-access-api and relaunch"
      : "Disabled in Brave by default. Open brave://flags/#file-system-access-api, set it to Enabled, and relaunch Brave.";
  }
  return compact
    ? "Available in Chrome, Edge, or Brave (with File System Access enabled)"
    : "Not supported in this browser. Available in Chrome, Edge, or Brave (after enabling brave://flags/#file-system-access-api).";
}

export function supportsDirectoryExport(): boolean {
  const win = globalThis as unknown as DirectoryPickerWindow;
  return typeof win.showDirectoryPicker === "function";
}

export async function pickExportDirectory(): Promise<FileSystemDirectoryHandle> {
  const win = globalThis as unknown as DirectoryPickerWindow;
  if (!win.showDirectoryPicker) {
    throw new Error(getDirectoryExportUnavailableReason(false));
  }
  return win.showDirectoryPicker({ id: "langdock-exporter", mode: "readwrite" });
}

export async function writeEntryToDirectory(
  rootHandle: FileSystemDirectoryHandle,
  entry: ExportFileEntry,
): Promise<void> {
  const segments = entry.path
    .replace(/^\/+/, "")
    .split("/")
    .filter((s) => s.length > 0 && s !== "." && s !== "..");

  if (segments.length === 0) {
    throw new Error(`Invalid empty export path: ${entry.path}`);
  }

  let dir = rootHandle;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const folderName = segments[i];
    if (!folderName) continue;
    dir = await dir.getDirectoryHandle(folderName, { create: true });
  }

  const fileName = segments[segments.length - 1]!;
  const fileHandle = await dir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    if (typeof entry.content === "string") {
      await writable.write(entry.content);
    } else {
      const copy = new Uint8Array(entry.content.byteLength);
      copy.set(entry.content);
      await writable.write(copy);
    }
    await writable.close();
  } catch (err) {
    // Atomic rollback: never leave a truncated file overwriting an existing good export.
    await writable.abort().catch(() => {});
    throw err;
  }
}

export async function readSyncIndexFromDirectory(
  rootHandle: FileSystemDirectoryHandle,
): Promise<SyncIndex> {
  try {
    const fileHandle = await rootHandle.getFileHandle(SYNC_INDEX_FILENAME);
    const file = await fileHandle.getFile();
    const parsed = JSON.parse(await file.text()) as SyncIndex;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function writeSyncIndexToDirectory(
  rootHandle: FileSystemDirectoryHandle,
  index: SyncIndex,
): Promise<void> {
  await writeEntryToDirectory(rootHandle, {
    path: SYNC_INDEX_FILENAME,
    content: JSON.stringify(index, null, 2) + "\n",
  });
}
