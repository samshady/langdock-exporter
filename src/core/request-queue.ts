// Polite sequential request queue designed to coexist safely with Cloudflare WAF.
// - Concurrency = 1 with configurable base delay + random jitter
// - Global pause on HTTP 429 / 503 honoring Retry-After (seconds or RFC 7231 HTTP-date)
// - Capped exponential backoff when Retry-After is absent (never aborts long batches)
// - AbortSignal cancellation through both fetch() and sleep timers

export interface RequestQueueOptions {
  minDelayMs?: number;
  maxDelayMs?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  maxRetriesPerItem?: number;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  nowFn?: () => number;
  randomFn?: () => number;
  onRateLimitPause?: (waitMs: number, status: number, attempt: number) => void;
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.max(0, Number.parseInt(trimmed, 10) * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }
  return null;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class RateLimitRetryError extends Error {
  constructor(
    public readonly status: number,
    public readonly retryAfterHeader: string | null,
  ) {
    super(`HTTP ${status} rate limited`);
    this.name = "RateLimitRetryError";
  }
}

export class RequestQueue {
  private readonly minDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxRetriesPerItem: number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly randomFn: () => number;
  private readonly onRateLimitPause?: (
    waitMs: number,
    status: number,
    attempt: number,
  ) => void;

  private chain: Promise<unknown> = Promise.resolve();
  private hasRunOnce = false;
  private consecutiveRateLimits = 0;

  constructor(options: RequestQueueOptions = {}) {
    this.minDelayMs = options.minDelayMs ?? 600;
    this.maxDelayMs = options.maxDelayMs ?? 1200;
    this.initialBackoffMs = options.initialBackoffMs ?? 15_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 120_000;
    this.maxRetriesPerItem = options.maxRetriesPerItem ?? 6;
    this.sleepFn = options.sleepFn ?? abortableSleep;
    this.nowFn = options.nowFn ?? Date.now;
    this.randomFn = options.randomFn ?? Math.random;
    this.onRateLimitPause = options.onRateLimitPause;
  }

  enqueue<T>(
    task: (signal?: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const next = this.chain.then(() => this.executeWithBackoff(task, signal));
    // Keep the internal chain alive even if one item rejects.
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private nextJitterDelayMs(): number {
    if (this.maxDelayMs <= this.minDelayMs) return this.minDelayMs;
    const span = this.maxDelayMs - this.minDelayMs;
    return Math.round(this.minDelayMs + this.randomFn() * span);
  }

  private async executeWithBackoff<T>(
    task: (signal?: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    if (this.hasRunOnce) {
      await this.sleepFn(this.nextJitterDelayMs(), signal);
    }
    this.hasRunOnce = true;

    let attempt = 0;
    while (true) {
      if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      try {
        const result = await task(signal);
        this.consecutiveRateLimits = 0;
        return result;
      } catch (err) {
        if (err instanceof RateLimitRetryError && attempt < this.maxRetriesPerItem) {
          attempt += 1;
          this.consecutiveRateLimits += 1;
          const serverWait = parseRetryAfterMs(err.retryAfterHeader, this.nowFn());
          const localBackoff = Math.min(
            this.maxBackoffMs,
            this.initialBackoffMs * 2 ** (this.consecutiveRateLimits - 1),
          );
          // Server Retry-After always wins over local caps.
          const waitMs = serverWait !== null ? serverWait : localBackoff;
          this.onRateLimitPause?.(waitMs, err.status, attempt);
          await this.sleepFn(waitMs, signal);
          continue;
        }
        throw err;
      }
    }
  }
}
