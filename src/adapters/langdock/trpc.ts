import { safeGet } from "../../core/safe-get.js";
import { RateLimitRetryError, RequestQueue } from "../../core/request-queue.js";

// Read-only tRPC and same-origin storage client for app.langdock.com.
// Every request goes through safeGet() (strictly GET, same-origin credentials).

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

export async function fetchStorageBinary(
  queue: RequestQueue,
  path: string,
  signal?: AbortSignal,
): Promise<{ status: number; bytes: Uint8Array | null; contentType: string | null }> {
  return queue.enqueue(async (taskSignal) => {
    const res = await safeGet(path, { signal: taskSignal });
    if (res.status === 429 || res.status === 503) {
      throw new RateLimitRetryError(res.status, res.headers.get("retry-after"));
    }
    if (!res.ok) {
      return { status: res.status, bytes: null, contentType: res.headers.get("content-type") };
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    return {
      status: res.status,
      bytes: buf,
      contentType: res.headers.get("content-type"),
    };
  }, signal);
}

export function buildAttachmentProxyPath(attachmentId: string, filename: string): string {
  return `/api/storage/attachment/${encodeURIComponent(attachmentId)}/${encodeURIComponent(filename)}?proxy=true`;
}

export function buildSkillZipPath(skillId: string): string {
  return `/api/storage/download-skill?skillId=${encodeURIComponent(skillId)}`;
}
