// Hard read-only HTTP chokepoint.
// Every network request in the extension must flow through safeGet().
// Any non-GET method, disallowed origin, or mutating path throws before fetch() is called.

export class ReadOnlyGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReadOnlyGuardError";
  }
}

export class CloudflareChallengeError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "CloudflareChallengeError";
  }
}

export const ALLOWED_ORIGINS: ReadonlySet<string> = new Set([
  "https://app.langdock.com",
  "https://langdockprodstg.blob.core.windows.net",
]);

const READ_ONLY_ATTACHMENT_PATH = /^\/api\/storage\/attachment\/([^/]+)\/([^/]+)$/;
const READ_ONLY_SKILL_DOWNLOAD_PATH = "/api/storage/download-skill";

function isAllowedReadOnlyStoragePath(pathname: string): boolean {
  if (pathname === READ_ONLY_SKILL_DOWNLOAD_PATH) {
    return true;
  }
  const match = READ_ONLY_ATTACHMENT_PATH.exec(pathname);
  if (!match) {
    return false;
  }
  const [, idSeg, fileSeg] = match;
  if (!idSeg || !fileSeg) {
    return false;
  }
  let decodedId: string;
  let decodedFile: string;
  try {
    decodedId = decodeURIComponent(idSeg);
    decodedFile = decodeURIComponent(fileSeg);
  } catch {
    return false;
  }
  if (
    !decodedId ||
    decodedId === "." ||
    decodedId === ".." ||
    decodedId.includes("/") ||
    decodedId.includes("\\") ||
    !decodedFile ||
    decodedFile === "." ||
    decodedFile === ".."
  ) {
    return false;
  }
  return true;
}

const FORBIDDEN_PATH_TOKENS: readonly RegExp[] = [
  /\bdelete\b/i,
  /\bremove\b/i,
  /\bdestroy\b/i,
  /\barchive\b/i,
  /\blogout\b/i,
  /\brevoke\b/i,
  /\bcreate\b/i,
  /\bupdate\b/i,
  /\brename\b/i,
  /\bpublish\b/i,
  /\binvite\b/i,
  /\bdeactivate\b/i,
  /\bupload\b/i,
  /\bimport\b/i,
];

export interface SafeGetOptions {
  method?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  allowedOrigins?: ReadonlySet<string>;
}

export function assertSafeReadOnlyRequest(
  rawUrl: string,
  options?: Pick<SafeGetOptions, "method" | "allowedOrigins">,
): URL {
  const method = (options?.method ?? "GET").toUpperCase();
  if (method !== "GET") {
    throw new ReadOnlyGuardError(
      `Blocked non-GET HTTP method "${method}". This exporter is strictly read-only.`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl, "https://app.langdock.com");
  } catch {
    throw new ReadOnlyGuardError(`Blocked invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "https:") {
    throw new ReadOnlyGuardError(
      `Blocked non-HTTPS protocol "${parsed.protocol}" for ${parsed.href}`,
    );
  }

  const allowedOrigins = options?.allowedOrigins ?? ALLOWED_ORIGINS;
  if (!allowedOrigins.has(parsed.origin)) {
    throw new ReadOnlyGuardError(
      `Blocked request to unallowlisted origin "${parsed.origin}"`,
    );
  }

  if (parsed.origin === "https://app.langdock.com") {
    if (isAllowedReadOnlyStoragePath(parsed.pathname)) {
      return parsed;
    }

    if (!parsed.pathname.startsWith("/api/trpc/")) {
      throw new ReadOnlyGuardError(
        `Blocked app.langdock.com path outside read-only allowlist: ${parsed.pathname}`,
      );
    }

    for (const pattern of FORBIDDEN_PATH_TOKENS) {
      if (pattern.test(parsed.pathname)) {
        throw new ReadOnlyGuardError(
          `Blocked potentially mutating path "${parsed.pathname}" (matched ${pattern})`,
        );
      }
    }
  }

  return parsed;
}

export function isCloudflareChallenge(res: Response, bodyPreview?: string): boolean {
  if (res.headers.get("cf-mitigated") === "challenge") {
    return true;
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (
    (res.status === 403 || res.status === 429 || res.status === 503) &&
    contentType.includes("text/html") &&
    bodyPreview &&
    (bodyPreview.includes("/cdn-cgi/challenge-platform") ||
      bodyPreview.includes("Just a moment"))
  ) {
    return true;
  }
  return false;
}

export async function safeGet(
  rawUrl: string,
  options: SafeGetOptions = {},
): Promise<Response> {
  const url = assertSafeReadOnlyRequest(rawUrl, options);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  const isAppOrigin = url.origin === "https://app.langdock.com";
  const res = await fetchFn(url.href, {
    method: "GET",
    credentials: isAppOrigin ? "same-origin" : "omit",
    cache: "no-store",
    headers: options.headers,
    signal: options.signal,
  });

  if (res.headers.get("cf-mitigated") === "challenge") {
    throw new CloudflareChallengeError(
      "Cloudflare challenge detected. Pause export and refresh Langdock in your tab.",
      res.status,
    );
  }

  return res;
}
