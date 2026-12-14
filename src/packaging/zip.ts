import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from "fflate";
import type { ExportFileEntry } from "../core/types.js";

const ALREADY_COMPRESSED_EXT = /\.(zip|png|jpe?g|webp|gif|pdf|docx|xlsx|pptx|mp3|mp4|m4a|gz|br)$/i;

// Streaming ZIP builder backed by fflate to avoid JSZip RAM bloat on large exports.
export class StreamingZipBuilder {
  private readonly chunks: Uint8Array[] = [];
  private readonly zip: Zip;
  private finished = false;
  private finishError: unknown = null;

  constructor() {
    this.zip = new Zip((err, data, final) => {
      if (err) {
        this.finishError = err;
        return;
      }
      if (data.length > 0) {
        this.chunks.push(data);
      }
      if (final) {
        this.finished = true;
      }
    });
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

    // Mark as UNIX OS so UTF-8 filenames (e.g. German umlauts) unpack cleanly across unzip/Finder/Explorer.
    stream.os = 3;
    stream.attrs = 0o100644 << 16;

    this.zip.add(stream);
    stream.push(bytes, true);
  }

  finalize(): Uint8Array {
    this.zip.end();
    if (this.finishError) {
      throw this.finishError;
    }
    if (!this.finished) {
      throw new Error("ZIP stream did not finish cleanly");
    }
    const totalLength = this.chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}
