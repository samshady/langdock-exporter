import { safeGet } from "../../core/safe-get.js";
import { RateLimitRetryError, RequestQueue } from "../../core/request-queue.js";

// Read-only tRPC query helper for app.langdock.com.
// Uses HTTP GET exclusively via safeGet() so mutations cannot be issued.

export function buildTrpcGetUrl(
  procedure: string,
  input?: Record<string, unknown>,
  useBatch: boolean = true,
): string {
  const cleanProc = procedure.replace(/^\/+/, "");
  const base = `https://app.langdock.com/api/trpc/${encodeURIComponent(cleanProc)}`;
  const params = new URLSearchParams();

  if (useBatch) {
    params.set("batch", "1");
    const wrapped = input ? { "0": { json: input } } : { "0": { json: null } };
    params.set("input", JSON.stringify(wrapped));
  } else if (input !== undefined) {
    params.set("input", JSON.stringify({ json: input }));
  }

  return `${base}?${params.toString()}`;
}

export async function trpcQuery<T>(
  queue: RequestQueue,
  procedure: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ status: number; data: T | null; raw: unknown }> {
  const url = buildTrpcGetUrl(procedure, input, true);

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

    // Standard tRPC batch response shape: [{ result: { data: { json: ... } } }]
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
