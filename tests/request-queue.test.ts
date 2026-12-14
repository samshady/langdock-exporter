import { describe, expect, it } from "vitest";
import {
  RateLimitRetryError,
  RequestQueue,
  parseRetryAfterMs,
} from "../src/core/request-queue.js";

describe("parseRetryAfterMs", () => {
  it("parses delta-seconds values", () => {
    expect(parseRetryAfterMs("45")).toBe(45_000);
    expect(parseRetryAfterMs("0")).toBe(0);
  });

  it("parses RFC 7231 HTTP-date values relative to now", () => {
    const now = Date.parse("Mon, 14 Dec 2026 12:00:00 GMT");
    const target = "Mon, 14 Dec 2026 12:01:30 GMT";
    expect(parseRetryAfterMs(target, now)).toBe(90_000);
  });

  it("returns null for missing or invalid headers", () => {
    expect(parseRetryAfterMs(null)).toBeNull();
    expect(parseRetryAfterMs("not-a-date")).toBeNull();
  });
});

describe("RequestQueue", () => {
  it("runs tasks sequentially with jitter between items", async () => {
    const sleeps: number[] = [];
    const order: string[] = [];

    const queue = new RequestQueue({
      minDelayMs: 500,
      maxDelayMs: 1000,
      randomFn: () => 0.5,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    });

    await Promise.all([
      queue.enqueue(async () => {
        order.push("a");
        return 1;
      }),
      queue.enqueue(async () => {
        order.push("b");
        return 2;
      }),
      queue.enqueue(async () => {
        order.push("c");
        return 3;
      }),
    ]);

    expect(order).toEqual(["a", "b", "c"]);
    expect(sleeps).toEqual([750, 750]);
  });

  it("retries 429 honoring Retry-After and falls back to capped exponential backoff", async () => {
    const pauses: number[] = [];
    let attempts = 0;

    const queue = new RequestQueue({
      minDelayMs: 0,
      maxDelayMs: 0,
      initialBackoffMs: 10_000,
      maxBackoffMs: 30_000,
      sleepFn: async (ms) => {
        pauses.push(ms);
      },
    });

    const result = await queue.enqueue(async () => {
      attempts += 1;
      if (attempts === 1) throw new RateLimitRetryError(429, "5");
      if (attempts === 2) throw new RateLimitRetryError(429, null);
      return "ok";
    });

    expect(result).toBe("ok");
    expect(attempts).toBe(3);
    // First pause: server Retry-After: 5s. Second pause: exponential 20s (2nd consecutive rate limit).
    expect(pauses).toEqual([5_000, 20_000]);
  });

  it("aborts cleanly when AbortSignal fires", async () => {
    const controller = new AbortController();
    controller.abort();

    const queue = new RequestQueue({ minDelayMs: 0, maxDelayMs: 0 });
    await expect(
      queue.enqueue(async () => "never", controller.signal),
    ).rejects.toThrow(/Aborted/);
  });
});
