import { safeGet } from "../../core/safe-get.js";
import {
  RateLimitRetryError,
  RequestQueue,
  TransientNetworkError,
} from "../../core/request-queue.js";

// Read-only tRPC and same-origin storage client for app.langdock.com.
// Every request goes through safeGet() (strictly GET, same-origin credentials).

export const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB OOM guard (from ai-chat-exporter)

export function buildTrpcGetUrl(
  procedure: string,
  input?: Record<string, unknown>,
): string {
  const cleanProc = procedure.replace(/^\/+/, "");
  const base = `https://app.langdock.com/api/trpc/${encodeURIComponent(cleanProc)}`;
  const payload =
    input === undefined
      ? { json: null, meta: { values: ["undefined"], v: 1 } }
      : { json: input };
  const params = new URLSearchParams({ input: JSON.stringify(payload) });
  return `${base}?${params.toString()}`;
}

export async function trpcQuery<T>(
  queue: RequestQueue,
  procedure: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ status: number; data: T | null; raw: unknown }> {
  const url = buildTrpcGetUrl(procedure, input);

  return queue.enqueue(async (taskSignal) => {
    const res = await safeGet(url, {
      headers: { Accept: "application/json" },
      signal: taskSignal,
    });

    if (res.status === 429 || res.status === 503) {
      throw new RateLimitRetryError(res.status, res.headers.get("retry-after"));
    }
    if (res.status >= 500) {
      throw new TransientNetworkError(res.status, `Server HTTP ${res.status}`);
    }

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { status: res.status, data: null, raw: text };
    }

    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    const unwrapped =
      (first as { result?: { data?: { json?: T } } })?.result?.data?.json ??
      (first as { result?: { data?: T } })?.result?.data ??
      null;

    return {
      status: res.status,
      data: unwrapped as T | null,
      raw: parsed,
    };
  }, signal);
}

// Streaming capped reader: cancels mid-flight if a file exceeds maxBytes so huge binaries never OOM the tab.
export async function readCappedBytes(
  res: Response,
  maxBytes: number = DEFAULT_MAX_FILE_BYTES,
): Promise<{ bytes: Uint8Array | null; skippedReason?: string }> {
  const declared = Number.parseInt(res.headers.get("content-length") ?? "", 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    return {
      bytes: null,
      skippedReason: `Skipped oversized file (${Math.round(declared / (1024 * 1024))} MB > ${Math.round(maxBytes / (1024 * 1024))} MB cap)`,
    };
  }

  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      return { bytes: null, skippedReason: `Skipped oversized file (> ${Math.round(maxBytes / (1024 * 1024))} MB cap)` };
    }
    return { bytes: buf };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return {
          bytes: null,
          skippedReason: `Skipped oversized file (> ${Math.round(maxBytes / (1024 * 1024))} MB cap)`,
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return { bytes: out };
}

export async function fetchStorageBinary(
  queue: RequestQueue,
  path: string,
  signal?: AbortSignal,
  maxBytes: number = DEFAULT_MAX_FILE_BYTES,
): Promise<{
  status: number;
  bytes: Uint8Array | null;
  contentType: string | null;
  skippedReason?: string;
}> {
  return queue.enqueue(async (taskSignal) => {
    const res = await safeGet(path, { signal: taskSignal });
    if (res.status === 429 || res.status === 503) {
      throw new RateLimitRetryError(res.status, res.headers.get("retry-after"));
    }
    if (res.status >= 500) {
      throw new TransientNetworkError(res.status, `Storage HTTP ${res.status}`);
    }
    if (!res.ok) {
      return {
        status: res.status,
        bytes: null,
        contentType: res.headers.get("content-type"),
        skippedReason: `HTTP ${res.status}`,
      };
    }
    const { bytes, skippedReason } = await readCappedBytes(res, maxBytes);
    return {
      status: res.status,
      bytes,
      contentType: res.headers.get("content-type"),
      skippedReason,
    };
  }, signal);
}

export function buildAttachmentProxyPath(attachmentId: string, filename: string): string {
  return `/api/storage/attachment/${encodeURIComponent(attachmentId)}/${encodeURIComponent(filename)}?proxy=true`;
}

export function buildSkillZipPath(skillId: string): string {
  return `/api/storage/download-skill?skillId=${encodeURIComponent(skillId)}`;
}
