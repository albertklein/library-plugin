/**
 * Minimal HTTP client with a cookie jar, used by the Sindelfingen adapter.
 *
 * Only covers what the adapter needs (cookie persistence and redirects) so it
 * can be implemented without extra dependencies and easily injected in tests.
 */

interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number | null; // epoch ms, null = session cookie
  secure: boolean;
}

/** A `fetch`-compatible function, injectable for tests. */
export type FetchFn = typeof fetch;

const COOKIE_HEADER_NAME = "cookie";
const MAX_REDIRECTS = 10;

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function checkedUrl(value: string, base?: string): URL {
  const url = URL.parse(value, base);
  if (!url || url.protocol !== "https:" || url.username || url.password) {
    throw new NetworkError("Expected a valid HTTPS library origin without credentials.");
  }
  return url;
}

function pathMatches(cookie: Cookie, path: string): boolean {
  return path === cookie.path ||
    path.startsWith(cookie.path.endsWith("/") ? cookie.path : cookie.path + "/");
}

function parseSetCookie(header: string, responseUrl: string): Cookie | null {
  const parts = header.split(";").map((p) => p.trim());
  const first = parts.shift();
  if (!first) return null;
  const eq = first.indexOf("=");
  if (eq < 1) return null;
  const name = first.slice(0, eq);
  const value = first.slice(eq + 1);

  const { hostname: domain, pathname } = new URL(responseUrl);
  const defaultPath = pathname.slice(0, pathname.lastIndexOf("/")) || "/";
  let path = defaultPath;
  let expires: number | null = null;
  let secure = false;

  for (const part of parts) {
    const eq = part.indexOf("=");
    const rawKey = eq >= 0 ? part.slice(0, eq) : part;
    const valueStr = eq >= 0 ? part.slice(eq + 1) : "";
    const key = rawKey.trim().toLowerCase();
    // This jar serves one OPAC host. Never delegate a session to a wider domain.
    if (key === "domain") {
      if (valueStr.trim().toLowerCase().replace(/^\./, "") !== domain) return null;
    } else if (key === "path") {
      path = valueStr.startsWith("/") ? valueStr : defaultPath;
    } else if (key === "expires" && valueStr) {
      const t = Date.parse(valueStr);
      expires = Number.isNaN(t) ? null : t;
    } else if (key === "max-age" && valueStr) {
      const maxAge = Number(valueStr);
      if (Number.isFinite(maxAge)) expires = Date.now() + maxAge * 1000;
    } else if (key === "secure") {
      secure = true;
    }
  }
  return { name, value, domain, path, expires, secure };
}

export class CookieJar {
  private cookies: Cookie[] = [];

  /** Absorbs `set-cookie` headers from a fetch `Response`. */
  storeFromHeaders(headers: Headers, responseUrl: string): void {
    const raw = headers.getSetCookie?.() ?? [];
    if (raw.length === 0) return;
    for (const header of raw) {
      const cookie = parseSetCookie(header, responseUrl);
      if (!cookie) continue;
      const idx = this.cookies.findIndex(
        (c) => c.name === cookie.name && c.domain === cookie.domain && c.path === cookie.path,
      );
      if (idx >= 0) this.cookies[idx] = cookie;
      else this.cookies.push(cookie);
    }
  }

  /** Builds the `Cookie` header value for a request URL. */
  headerFor(url: string): string {
    const { hostname, pathname, protocol } = new URL(url);
    const secure = protocol === "https:";
    const now = Date.now();
    this.cookies = this.cookies.filter((c) => c.expires === null || c.expires > now);
    return this.cookies
      .filter((c) => c.domain === hostname && pathMatches(c, pathname) && (secure || !c.secure))
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }
}

export interface RequestOptions {
  method?: string;
  body?: string;
  contentType?: string;
}

/**
 * Thin `fetch` wrapper that persists cookies across requests and follows
 * redirects by hand so that cookies set by intermediate responses (e.g. the
 * auth cookies on a login 302) are captured instead of being dropped by
 * `fetch`'s automatic redirect handling. Cookie values are kept strictly
 * inside this client.
 */
export class HttpClient {
  readonly jar = new CookieJar();

  private readonly origin: string;

  constructor(
    baseUrl: string,
    private readonly fetchFn: FetchFn = fetch,
    private readonly userAgent =
      "library-mcp/0.1 (local MCP server; https://github.com/albertklein/library-plugin)",
  ) {
    this.origin = checkedUrl(baseUrl).origin;
  }

  private async request(url: string, options: RequestOptions = {}): Promise<Response> {
    let target = checkedUrl(url);
    let method = options.method ?? "GET";
    let body = options.body;
    let contentType = options.contentType;
    const visited = new Set<string>();

    for (let depth = 0; depth <= MAX_REDIRECTS; depth++) {
      // Validate before attaching cookies or sending a POST body, also after 307/308.
      if (target.origin !== this.origin) {
        throw new NetworkError("Request outside the configured library origin blocked.");
      }
      const currentUrl = target.href;
      const headers = new Headers();
      headers.set("User-Agent", this.userAgent);
      const cookieHeader = this.jar.headerFor(currentUrl);
      if (cookieHeader) headers.set(COOKIE_HEADER_NAME, cookieHeader);
      if (contentType) headers.set("Content-Type", contentType);

      let response: Response;
      try {
        response = await this.fetchFn(currentUrl, {
          method,
          headers,
          body,
          redirect: "manual",
        });
      } catch (err) {
        throw new NetworkError(String(err instanceof Error ? err.message : err), err);
      }
      // Absorb cookies from every hop: redirects frequently carry session cookies.
      this.jar.storeFromHeaders(response.headers, currentUrl);

      const status = response.status;
      const location = response.headers.get("location");
      if (!isRedirectStatus(status) || !location) return response;

      if (visited.has(currentUrl)) {
        throw new NetworkError("Redirect loop detected");
      }
      visited.add(currentUrl);

      target = checkedUrl(location, currentUrl);
      // Match fetch semantics: 301/302/303 switch to GET (except HEAD) and drop
      // the body; 307/308 preserve method and body.
      if (status === 301 || status === 302 || status === 303) {
        if (method !== "HEAD") method = "GET";
        body = undefined;
        contentType = undefined;
      }
    }

    throw new NetworkError("Too many redirects");
  }

  async get(url: string): Promise<Response> {
    return this.request(url);
  }

  async post(url: string, body: string, contentType: string): Promise<Response> {
    return this.request(url, { method: "POST", body, contentType });
  }
}

/** Wraps network-level failures so the adapter can map them cleanly. */
export class NetworkError extends Error {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "NetworkError";
    this.cause = cause;
  }
}
