import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from "fflate";
import type { ExportFileEntry } from "../core/types.js";

const ALREADY_COMPRESSED_EXT =
  /\.(zip|png|jpe?g|webp|gif|pdf|docx|xlsx|pptx|mp3|mp4|m4a|gz|br|7z)$/i;

// Spill compressed bytes to disk-backed Blobs every 32 MB (from ai-chat-exporter ZipSink)
// so 500-2,000+ chat exports keep JS heap flat instead of OOMing the tab.
const DEFAULT_SPILL_BYTES = 32 * 1024 * 1024;

export class StreamingZipBuilder {
  private chunks: Uint8Array[] = [];
  private bufferedBytes = 0;
  private readonly blobParts: Blob[] = [];
  private readonly zip: Zip;
  private readonly spillBytes: number;
  private finished = false;
  private finishError: unknown = null;

  constructor(spillBytes: number = DEFAULT_SPILL_BYTES) {
    this.spillBytes = spillBytes;
    this.zip = new Zip((err, data, final) => {
      if (err) {
        this.finishError = err;
        return;
      }
      if (data.length > 0) {
        this.chunks.push(data);
        this.bufferedBytes += data.length;
        if (this.bufferedBytes >= this.spillBytes) {
          this.spillToBlob();
        }
      }
      if (final) {
        this.finished = true;
      }
    });
  }

  private spillToBlob(): void {
    if (this.chunks.length === 0) return;
    const copied = this.chunks.map((c) => {
      const copy = new Uint8Array(c.byteLength);
      copy.set(c);
      return copy;
    });
    this.blobParts.push(new Blob(copied));
    this.chunks = [];
    this.bufferedBytes = 0;
  }

  addFile(entry: ExportFileEntry): void {
    const cleanPath = entry.path.replace(/^\/+/, "");
    const bytes =
      typeof entry.content === "string"
        ? strToU8(entry.content)
        : entry.content;

    // Store already-compressed binaries without wasting CPU re-deflating.
    const stream = ALREADY_COMPRESSED_EXT.test(cleanPath)
      ? new ZipPassThrough(cleanPath)
      : new ZipDeflate(cleanPath, { level: 6 });

    // Mark as UNIX OS so UTF-8 filenames (e.g. German umlauts) unpack cleanly on Linux/macOS/Windows.
    stream.os = 3;
    stream.attrs = 0o100644 << 16;

    this.zip.add(stream);
    stream.push(bytes, true);
  }

  finalizeBlob(): Blob {
    this.zip.end();
    if (this.finishError) {
      throw this.finishError;
    }
    if (!this.finished) {
      throw new Error("ZIP stream did not finish cleanly");
    }
    this.spillToBlob();
    return new Blob(this.blobParts, { type: "application/zip" });
  }

  async finalizeBytes(): Promise<Uint8Array> {
    const blob = this.finalizeBlob();
    return new Uint8Array(await blob.arrayBuffer());
  }
}
