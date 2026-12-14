import type { ExportFileEntry, SyncIndex } from "../core/types.js";

const SYNC_INDEX_FILENAME = ".langdock-export-index.json";

export interface DirectoryPickerWindow {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
}

export function supportsDirectoryExport(): boolean {
  const win = globalThis as unknown as DirectoryPickerWindow;
  return typeof win.showDirectoryPicker === "function";
}

export async function pickExportDirectory(): Promise<FileSystemDirectoryHandle> {
  const win = globalThis as unknown as DirectoryPickerWindow;
  if (!win.showDirectoryPicker) {
    throw new Error(
      "Direct folder export is not supported in this browser. Use ZIP export instead.",
    );
  }
  return win.showDirectoryPicker({ mode: "readwrite" });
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
  } finally {
    await writable.close();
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
