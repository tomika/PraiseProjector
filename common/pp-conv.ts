/**
 * The pp-conv conversion service (song sheet or recording → ChordPro, sheet music → MusicXML)
 * as PraiseProjector reaches it over HTTP: the address rules, the few REST routes the app
 * uses and the checks the Electron main process applies before it sends a request.
 *
 * Shared by the renderer and the Electron main process: no DOM or Node imports.
 */

/** pp-conv's own default address (`run.cmd` publishes the container there). */
export const PP_CONV_DEFAULT_URL = "http://127.0.0.1:8787";

/** pp-conv refuses larger uploads unless its `maxUploadMB` setting is raised. */
export const PP_CONV_MAX_UPLOAD_BYTES = 64 * 1024 * 1024;
/** A score or a ZIP of songs stays far below this. */
export const PP_CONV_MAX_RESULT_BYTES = 64 * 1024 * 1024;
/** Long-poll waits are at most 60 s on the service; requests get some extra time. */
export const PP_CONV_MAX_TIMEOUT_MS = 5 * 60 * 1000;
/** Passed as the job's `source`, shown on the service's job page. */
export const PP_CONV_SOURCE = "PraiseProjector";
export const PP_CONV_AUDIO_OPERATION = "audio-song";
/** Recordings must use the app's stored chord system, including their key and bare grid chords. */
export const PP_CONV_AUDIO_CHORD_OPTIONS = JSON.stringify({ audio_chord_system: "G" });

export type PpConvMethod = "GET" | "POST";

export interface PpConvHttpRequest {
  method: PpConvMethod;
  /** One of the routes {@link isAllowedPpConvRoute} accepts, without the query. */
  path: string;
  query?: Record<string, string>;
  /** Only `Authorization` and `Content-Type`. */
  headers?: Record<string, string>;
  body?: ArrayBuffer;
  timeoutMs?: number;
}

export interface PpConvHttpResponse {
  status: number;
  /** Lower-case names; only the headers in {@link PP_CONV_RESPONSE_HEADERS}. */
  headers: Record<string, string>;
  body: ArrayBuffer;
}

/** Why a request did not get an HTTP answer (`rejected`: the Electron bridge did not send it). */
export type PpConvNetworkFailure = "unreachable" | "cors" | "aborted" | "timeout" | "too-large" | "rejected";

/** What the Electron bridge answers. */
export type PpConvBridgeResult = { ok: true; response: PpConvHttpResponse } | { ok: false; failure: PpConvNetworkFailure; message: string };

export const PP_CONV_RESPONSE_HEADERS = ["content-type", "content-disposition", "x-pp-job", "location"] as const;

const JOB_ID = "[0-9a-f]{1,32}";
const ROUTES: Array<{ method: PpConvMethod; pattern: RegExp; body?: boolean }> = [
  { method: "GET", pattern: /^\/api\/health$/ },
  { method: "GET", pattern: /^\/api\/capabilities$/ },
  { method: "GET", pattern: /^\/api\/models$/ },
  { method: "POST", pattern: /^\/api\/jobs$/, body: true },
  { method: "GET", pattern: new RegExp(`^/api/jobs/${JOB_ID}$`) },
  { method: "GET", pattern: new RegExp(`^/api/jobs/${JOB_ID}/result$`) },
  { method: "POST", pattern: new RegExp(`^/api/jobs/${JOB_ID}/cancel$`) },
];
const QUERY_KEYS = new Set(["operation", "name", "format", "source", "since", "wait"]);
const MAX_QUERY_VALUE = 300;
const MAX_HEADER_VALUE = 1000;

/**
 * The service address as typed by the user, normalised (`http://host:port[/prefix]`
 * without a trailing slash), or null when it is not a usable http(s) address. A bare
 * `host:port` means http.
 */
export function normalizePpConvUrl(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname || url.username || url.password || url.search || url.hash) return null;
  return url.origin + url.pathname.replace(/\/+$/, "");
}

/** Whether a page may reach this host over plain http (the browsers' "potentially trustworthy" hosts). */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/** True when a page loaded over https cannot reach `baseUrl` because it is plain http (mixed content). */
export function isBlockedMixedContent(pageProtocol: string, baseUrl: string): boolean {
  if (pageProtocol !== "https:") return false;
  try {
    const url = new URL(baseUrl);
    return url.protocol === "http:" && !isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

export function isAllowedPpConvRoute(method: string, path: string): boolean {
  return ROUTES.some((route) => route.method === method && route.pattern.test(path));
}

function routeTakesBody(method: string, path: string): boolean {
  return ROUTES.some((route) => route.method === method && route.pattern.test(path) && route.body);
}

/** A tab of the service's own web page (`#models`: the vision models to download). */
export function ppConvPageUrl(baseUrl: string, tab: "jobs" | "models" | "settings" = "jobs"): string {
  return `${baseUrl}/#${tab}`;
}

export function buildPpConvUrl(baseUrl: string, path: string, query?: Record<string, string>): string {
  const search = query && Object.keys(query).length ? `?${new URLSearchParams(query).toString()}` : "";
  return `${baseUrl}${path}${search}`;
}

function isPlainStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).every((entry) => typeof entry === "string");
}

function byteLength(body: unknown): number | null {
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  return null;
}

export interface CheckedPpConvRequest {
  url: string;
  method: PpConvMethod;
  headers: Record<string, string>;
  body?: ArrayBuffer | ArrayBufferView;
  timeoutMs: number;
}

/**
 * Checks a request that crossed a process boundary (the Electron IPC bridge): only
 * the pp-conv routes the app uses, with their known query fields, the two headers it
 * sends and a bounded body. Returns the request to send, or the reason it was refused.
 */
export function checkPpConvRequest(baseUrl: unknown, request: unknown): CheckedPpConvRequest | string {
  if (typeof baseUrl !== "string") return "the service address is missing";
  const base = normalizePpConvUrl(baseUrl);
  if (!base || base !== baseUrl) return "the service address is not a normalised http(s) URL";
  if (!request || typeof request !== "object") return "the request is missing";
  const { method, path, query, headers, body, timeoutMs } = request as Record<string, unknown>;
  if (method !== "GET" && method !== "POST") return "this method is not used for pp-conv";
  if (typeof path !== "string" || !isAllowedPpConvRoute(method, path)) return "this pp-conv route is not used by the app";
  if (query !== undefined) {
    if (!isPlainStringRecord(query)) return "the query must map names to text";
    for (const [key, value] of Object.entries(query)) {
      if (
        key === "options" &&
        method === "POST" &&
        path === "/api/jobs" &&
        query.operation === PP_CONV_AUDIO_OPERATION &&
        value === PP_CONV_AUDIO_CHORD_OPTIONS
      )
        continue;
      if (!QUERY_KEYS.has(key)) return `the query field ${key} is not used by the app`;
      if (value.length > MAX_QUERY_VALUE) return `the query field ${key} is too long`;
    }
  }
  const sent: Record<string, string> = {};
  if (headers !== undefined) {
    if (!isPlainStringRecord(headers)) return "the headers must map names to text";
    for (const [name, value] of Object.entries(headers)) {
      const lower = name.toLowerCase();
      if (lower !== "authorization" && lower !== "content-type") return `the header ${name} is not sent to pp-conv`;
      if (value.length > MAX_HEADER_VALUE || /[\r\n\0]/.test(value)) return `the header ${name} is not valid`;
      sent[lower === "authorization" ? "Authorization" : "Content-Type"] = value;
    }
  }
  let checkedBody: ArrayBuffer | ArrayBufferView | undefined;
  if (body !== undefined && body !== null) {
    const size = byteLength(body);
    if (size === null) return "the body must be binary";
    if (!routeTakesBody(method, path)) return "this pp-conv route takes no body";
    if (size > PP_CONV_MAX_UPLOAD_BYTES) return "the file is too large";
    checkedBody = body as ArrayBuffer | ArrayBufferView;
  }
  let timeout = 30_000;
  if (timeoutMs !== undefined) {
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return "the timeout must be a positive number";
    timeout = Math.min(timeoutMs, PP_CONV_MAX_TIMEOUT_MS);
  }
  return {
    url: buildPpConvUrl(base, path, query as Record<string, string> | undefined),
    method,
    headers: sent,
    body: checkedBody,
    timeoutMs: timeout,
  };
}

/** The response headers the app reads, lower-cased. */
export function pickPpConvResponseHeaders(get: (name: string) => string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of PP_CONV_RESPONSE_HEADERS) {
    const value = get(name);
    if (value !== null) headers[name] = value;
  }
  return headers;
}
