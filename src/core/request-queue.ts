// Polite sequential request queue hardened with patterns from pionxzh/chatgpt-exporter:
// - Concurrency = 1 with configurable base delay + random jitter
// - Global pause on HTTP 429 / 503 honouring Retry-After (seconds or RFC 7231 HTTP-date)
// - Never aborts a long batch solely because of 429 rate limits (caps backoff at 5m)
// - Separate transient retry budget (default 4) for network / 5xx errors
// - Stale-run cancellation guard (`runId`) + AbortSignal through fetch() and sleep timers

export interface RequestQueueOptions {
  minDelayMs?: number;
  maxDelayMs?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  maxRetriesPerItem?: number;
  maxTransientRetries?: number;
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

export class TransientNetworkError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "TransientNetworkError";
  }
}

export class RequestQueue {
  private readonly minDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxRetriesPerItem: number;
  private readonly maxTransientRetries: number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly randomFn: () => number;
  private onRateLimitPause?: (
    waitMs: number,
    status: number,
    attempt: number,
  ) => void;

  private chain: Promise<unknown> = Promise.resolve();
  private hasRunOnce = false;
  private consecutiveRateLimits = 0;
  private runId = 0;

  constructor(options: RequestQueueOptions = {}) {
    this.minDelayMs = options.minDelayMs ?? 450;
    this.maxDelayMs = options.maxDelayMs ?? 950;
    this.initialBackoffMs = options.initialBackoffMs ?? 30_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 300_000;
    this.maxRetriesPerItem = options.maxRetriesPerItem ?? Number.POSITIVE_INFINITY;
    this.maxTransientRetries = options.maxTransientRetries ?? 3;
    this.sleepFn = options.sleepFn ?? abortableSleep;
    this.nowFn = options.nowFn ?? Date.now;
    this.randomFn = options.randomFn ?? Math.random;
    this.onRateLimitPause = options.onRateLimitPause;
  }

  setRateLimitHandler(
    handler?: (waitMs: number, status: number, attempt: number) => void,
  ): void {
    this.onRateLimitPause = handler;
  }

  // Invalidates any queued/sleeping tasks from an earlier run.
  cancelAll(): void {
    this.runId += 1;
    this.consecutiveRateLimits = 0;
  }

  enqueue<T>(
    task: (signal?: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const capturedRunId = this.runId;
    const next = this.chain.then(() =>
      this.executeWithBackoff(task, capturedRunId, signal),
    );
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private assertActive(capturedRunId: number, signal?: AbortSignal): void {
    if (signal?.aborted || capturedRunId !== this.runId) {
      throw new DOMException("Aborted", "AbortError");
    }
  }

  private nextJitterDelayMs(): number {
    if (this.maxDelayMs <= this.minDelayMs) return this.minDelayMs;
    const span = this.maxDelayMs - this.minDelayMs;
    return Math.round(this.minDelayMs + this.randomFn() * span);
  }

  private async executeWithBackoff<T>(
    task: (signal?: AbortSignal) => Promise<T>,
    capturedRunId: number,
    signal?: AbortSignal,
  ): Promise<T> {
    this.assertActive(capturedRunId, signal);

    if (this.hasRunOnce) {
      await this.sleepFn(this.nextJitterDelayMs(), signal);
      this.assertActive(capturedRunId, signal);
    }
    this.hasRunOnce = true;

    let rateLimitAttempts = 0;
    let transientAttempts = 0;

    while (true) {
      this.assertActive(capturedRunId, signal);
      try {
        const result = await task(signal);
        this.consecutiveRateLimits = 0;
        return result;
      } catch (err) {
        this.assertActive(capturedRunId, signal);

        if (
          err instanceof RateLimitRetryError &&
          rateLimitAttempts < this.maxRetriesPerItem
        ) {
          rateLimitAttempts += 1;
          this.consecutiveRateLimits += 1;
          const serverWait = parseRetryAfterMs(err.retryAfterHeader, this.nowFn());
          const localBackoff = Math.min(
            this.maxBackoffMs,
            this.initialBackoffMs * 2 ** (this.consecutiveRateLimits - 1),
          );
          const waitMs =
            serverWait !== null ? Math.max(serverWait, 1000) : localBackoff;
          this.onRateLimitPause?.(waitMs, err.status, rateLimitAttempts);
          await this.sleepFn(waitMs, signal);
          this.assertActive(capturedRunId, signal);
          continue;
        }

        if (
          err instanceof TransientNetworkError &&
          transientAttempts < this.maxTransientRetries
        ) {
          transientAttempts += 1;
          const retryDelay = Math.min(8000, 1000 * 2 ** (transientAttempts - 1));
          await this.sleepFn(retryDelay, signal);
          this.assertActive(capturedRunId, signal);
          continue;
        }

        throw err;
      }
    }
  }
}
