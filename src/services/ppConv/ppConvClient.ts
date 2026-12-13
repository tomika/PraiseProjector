import * as t from "io-ts";
import { isRight } from "fp-ts/lib/Either";
import {
  buildPpConvUrl,
  isBlockedMixedContent,
  pickPpConvResponseHeaders,
  PP_CONV_AUDIO_CHORD_OPTIONS,
  PP_CONV_AUDIO_OPERATION,
  PP_CONV_MAX_UPLOAD_BYTES,
  PP_CONV_SOURCE,
  type PpConvBridgeResult,
  type PpConvHttpRequest,
  type PpConvHttpResponse,
  type PpConvNetworkFailure,
} from "../../../common/pp-conv";

/**
 * Client of the pp-conv conversion service (see ../pp-conv/public/README.md):
 * checks the service, submits a file, follows the job by long-polling and fetches
 * the result. The transport decides how a request travels: through the Electron main
 * process, or with the page's own fetch (then the service must allow the page's origin
 * with PPCONV_CORS_ORIGINS).
 */

export type PpConvTransport = (baseUrl: string, request: PpConvHttpRequest, signal?: AbortSignal) => Promise<PpConvHttpResponse>;

export type PpConvFailureKind = PpConvNetworkFailure | "insecure" | "unauthorized" | "refused" | "invalid" | "http" | "failed" | "cancelled";

export class PpConvError extends Error {
  constructor(
    readonly kind: PpConvFailureKind,
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "PpConvError";
  }
}

const Operation = t.intersection([t.type({ id: t.string, input: t.array(t.string) }), t.partial({ outputs: t.union([t.array(t.string), t.null]) })]);
const Capabilities = t.intersection([
  t.type({ operations: t.array(Operation) }),
  t.partial({ name: t.string, version: t.string, defaultOperation: t.string }),
]);
const Detected = t.partial({ kind: t.string, staves: t.union([t.number, t.null]), reason: t.string });
const JobCodec = t.intersection([
  t.type({ id: t.string, state: t.string }),
  t.partial({
    operation: t.string,
    percent: t.number,
    stage: t.string,
    stageDetail: t.string,
    error: t.string,
    revision: t.number,
    position: t.union([t.number, t.null]),
    route: t.union([t.string, t.null]),
    detected: t.union([Detected, t.null]),
    resultName: t.string,
    mediaType: t.string,
    lastLog: t.string,
    // Read leniently (parsePpConvEta): a malformed estimate must not make the job unreadable.
    eta: t.unknown,
  }),
]);

const ModelQuant = t.intersection([t.type({ installed: t.boolean }), t.partial({ task: t.union([t.partial({ state: t.string }), t.null]) })]);
const ModelsCodec = t.type({ models: t.array(t.type({ quants: t.array(ModelQuant) })) });

/** What the service has of its vision models (chord reading needs one; score reading does not). */
export interface PpConvModels {
  /** Downloaded quantizations of any model. */
  installed: number;
  /** A download is running or waiting. */
  downloading: boolean;
}

export function parsePpConvModels(data: unknown): PpConvModels {
  const decoded = ModelsCodec.decode(data);
  if (!isRight(decoded)) throw new PpConvError("invalid", "The service answered with an unknown model list");
  const quants = decoded.right.models.flatMap((model) => model.quants);
  return {
    installed: quants.filter((quant) => quant.installed).length,
    downloading: quants.some((quant) => !quant.installed && (quant.task?.state === "queued" || quant.task?.state === "running")),
  };
}

export interface PpConvOperation {
  id: string;
  /** Advertised file suffixes, lower case with the dot. */
  input: string[];
  outputs: string[];
}

export interface PpConvService {
  name: string;
  version: string;
  operations: PpConvOperation[];
}

export type PpConvJobState = "queued" | "running" | "done" | "failed" | "cancelled";

export interface PpConvJob {
  id: string;
  state: PpConvJobState | string;
  percent: number;
  stage: string;
  stageDetail: string;
  error: string;
  revision: number;
  /** 1-based place in its queue while it waits. */
  position: number | null;
  /** Where an automatic job went: `score`, `chords-auto` or `audio-song`. */
  route: string | null;
  detected: { kind?: string; staves?: number | null; reason?: string } | null;
  resultName: string;
  mediaType: string;
  /** The service's own estimate of the seconds still needed (newer pp-conv versions); null when it gives none. */
  eta: PpConvEta | null;
}

export interface PpConvEta {
  /** Seconds until the job is done, when the job was answered. */
  seconds: number;
  /** What the estimate rests on: `history`, `progress` or `queue`. */
  basis: string;
  /** For a waiting job: seconds until a worker of its queue is free. */
  startsIn?: number;
}

export type PpConvResultKind = "chp" | "zip" | "mxl";

export interface PpConvResult {
  kind: PpConvResultKind;
  name: string;
  data: ArrayBuffer;
  job: PpConvJob;
}

export interface PpConvInput {
  data: ArrayBuffer;
  name: string;
  mediaType?: string;
  /** A pp-conv operation id. */
  operation: string;
}

const FINISHED = new Set(["done", "failed", "cancelled"]);
const POLL_WAIT_SECONDS = 25;

function suffixOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.substring(dot).toLowerCase() : "";
}

function decodeJson(body: ArrayBuffer): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}

/** The `error` text pp-conv puts into every JSON failure. */
function serviceMessage(response: PpConvHttpResponse): string {
  const data = decodeJson(response.body) as { error?: unknown } | undefined;
  return typeof data?.error === "string" && data.error ? data.error : `HTTP ${response.status}`;
}

export function parsePpConvEta(data: unknown): PpConvEta | null {
  if (!data || typeof data !== "object") return null;
  const { seconds, basis, startsIn } = data as { seconds?: unknown; basis?: unknown; startsIn?: unknown };
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
  return {
    seconds,
    basis: typeof basis === "string" ? basis : "",
    ...(typeof startsIn === "number" && Number.isFinite(startsIn) && startsIn >= 0 ? { startsIn } : {}),
  };
}

export function parsePpConvJob(data: unknown): PpConvJob {
  const decoded = JobCodec.decode(data);
  if (!isRight(decoded)) throw new PpConvError("invalid", "The service answered with an unknown job format");
  const job = decoded.right;
  return {
    id: job.id,
    state: job.state,
    percent: Math.max(0, Math.min(100, job.percent ?? 0)),
    stage: job.stage ?? "",
    stageDetail: job.stageDetail ?? "",
    error: job.error ?? "",
    revision: job.revision ?? 0,
    position: job.position ?? null,
    route: job.route ?? null,
    detected: job.detected ?? null,
    resultName: job.resultName ?? "",
    mediaType: job.mediaType ?? "",
    eta: parsePpConvEta(job.eta),
  };
}

export function parsePpConvCapabilities(data: unknown): PpConvService {
  const decoded = Capabilities.decode(data);
  if (!isRight(decoded)) throw new PpConvError("invalid", "No pp-conv service answers at this address");
  const caps = decoded.right;
  return {
    name: caps.name ?? "pp-conv",
    version: caps.version ?? "",
    operations: caps.operations.map((operation) => ({
      id: operation.id,
      input: operation.input.map((suffix) => suffix.toLowerCase()),
      outputs: operation.outputs ?? [],
    })),
  };
}

/** The kind of a finished job's result, from its name or media type. */
export function ppConvResultKind(name: string, mediaType: string): PpConvResultKind | null {
  const suffix = suffixOf(name);
  if (suffix === ".chp" || suffix === ".zip" || suffix === ".mxl") return suffix.substring(1) as PpConvResultKind;
  const media = mediaType.split(";")[0].trim().toLowerCase();
  if (media === "application/zip") return "zip";
  if (media === "application/vnd.recordare.musicxml") return "mxl";
  if (media === "text/plain") return "chp";
  return null;
}

function abortError(): DOMException {
  return new DOMException("The operation was aborted", "AbortError");
}

/** The promise's outcome, or an AbortError as soon as the signal aborts (the promise itself runs on). */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const aborted = () => reject(abortError());
    if (signal.aborted) return aborted();
    signal.addEventListener("abort", aborted, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", aborted);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", aborted);
        reject(error);
      }
    );
  });
}

export function isAbortError(error: unknown): boolean {
  return (error instanceof DOMException && error.name === "AbortError") || (error instanceof PpConvError && error.kind === "aborted");
}

export class PpConvClient {
  constructor(
    readonly baseUrl: string,
    private readonly token: string,
    private readonly transport: PpConvTransport
  ) {}

  private async request(request: PpConvHttpRequest, signal?: AbortSignal): Promise<PpConvHttpResponse> {
    const headers = { ...request.headers };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const response = await this.transport(this.baseUrl, { ...request, headers }, signal);
    if (response.status === 401) throw new PpConvError("unauthorized", serviceMessage(response), 401);
    if (response.status === 403) throw new PpConvError("refused", serviceMessage(response), 403);
    return response;
  }

  private async json(request: PpConvHttpRequest, signal?: AbortSignal): Promise<unknown> {
    const response = await this.request(request, signal);
    if (response.status === 404 && request.path === "/api/capabilities")
      throw new PpConvError("invalid", "No pp-conv service answers at this address", 404);
    if (response.status >= 400) throw new PpConvError("http", serviceMessage(response), response.status);
    const data = decodeJson(response.body);
    if (data === undefined) throw new PpConvError("invalid", "The service answered with something other than JSON", response.status);
    return data;
  }

  /** Checks the address and the token, and reads the available operations. */
  async capabilities(signal?: AbortSignal): Promise<PpConvService> {
    return parsePpConvCapabilities(await this.json({ method: "GET", path: "/api/capabilities", timeoutMs: 15_000 }, signal));
  }

  /** Whether a vision model is downloaded (the service's own page downloads them). */
  async models(signal?: AbortSignal): Promise<PpConvModels> {
    return parsePpConvModels(await this.json({ method: "GET", path: "/api/models", timeoutMs: 15_000 }, signal));
  }

  async submit(input: PpConvInput, signal?: AbortSignal): Promise<PpConvJob> {
    if (!input.data.byteLength) throw new PpConvError("failed", "The file is empty");
    if (input.data.byteLength > PP_CONV_MAX_UPLOAD_BYTES) throw new PpConvError("too-large", "The file is too large");
    const query: Record<string, string> = { operation: input.operation, name: input.name.slice(-200), source: PP_CONV_SOURCE };
    const suffix = suffixOf(input.name);
    if (suffix) query.format = suffix;
    if (input.operation === PP_CONV_AUDIO_OPERATION) query.options = PP_CONV_AUDIO_CHORD_OPTIONS;
    const job = await this.json(
      {
        method: "POST",
        path: "/api/jobs",
        query,
        headers: { "Content-Type": input.mediaType || "application/octet-stream" },
        body: input.data,
        timeoutMs: 120_000,
      },
      signal
    );
    return parsePpConvJob(job);
  }

  /** The job once it changed after `job.revision` (or after the service's wait elapsed). */
  async next(job: PpConvJob, signal?: AbortSignal): Promise<PpConvJob> {
    const response = await this.request(
      {
        method: "GET",
        path: `/api/jobs/${job.id}`,
        query: { since: String(job.revision), wait: String(POLL_WAIT_SECONDS) },
        timeoutMs: (POLL_WAIT_SECONDS + 20) * 1000,
      },
      signal
    );
    if (response.status === 404) throw new PpConvError("failed", "The service no longer knows this job (was it restarted?)", 404);
    if (response.status >= 400) throw new PpConvError("http", serviceMessage(response), response.status);
    return parsePpConvJob(decodeJson(response.body));
  }

  async result(job: PpConvJob, signal?: AbortSignal): Promise<PpConvResult> {
    const response = await this.request({ method: "GET", path: `/api/jobs/${job.id}/result`, timeoutMs: 120_000 }, signal);
    if (response.status >= 400) throw new PpConvError("failed", serviceMessage(response), response.status);
    const mediaType = response.headers["content-type"] ?? job.mediaType;
    const kind = ppConvResultKind(job.resultName, mediaType);
    if (!kind) throw new PpConvError("invalid", `Unknown result type: ${job.resultName || mediaType}`);
    return { kind, name: job.resultName || `result.${kind}`, data: response.body, job };
  }

  async cancel(jobId: string): Promise<void> {
    await this.request({ method: "POST", path: `/api/jobs/${jobId}/cancel`, timeoutMs: 15_000 });
  }

  /**
   * Converts one file: submits it, reports every change of the job and returns the
   * result. Aborting the signal cancels the job on the service as well.
   */
  async convert(input: PpConvInput, options: { signal?: AbortSignal; onUpdate?: (job: PpConvJob) => void } = {}): Promise<PpConvResult> {
    const { signal, onUpdate } = options;
    if (signal?.aborted) throw abortError();
    // The upload itself is not interrupted: an abort just as the service creates the job would
    // drop the answer with the job's id, and the job would run on unseen. The caller hears of the
    // abort at once; the upload finishes on its own, and the job it created is cancelled.
    const submitted = this.submit(input);
    let job: PpConvJob;
    try {
      job = await untilAborted(submitted, signal);
    } catch (error) {
      if (signal?.aborted) void submitted.then((created) => this.cancel(created.id)).catch(() => undefined);
      throw error;
    }
    const cancel = () => void this.cancel(job.id).catch(() => undefined);
    if (signal?.aborted) {
      cancel();
      throw abortError();
    }
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      onUpdate?.(job);
      while (!FINISHED.has(job.state)) {
        const changed = await this.next(job, signal);
        if (changed.revision !== job.revision || changed.state !== job.state) onUpdate?.(changed);
        job = changed;
      }
      if (job.state === "failed") throw new PpConvError("failed", job.error || "The conversion failed");
      if (job.state === "cancelled") throw new PpConvError("cancelled", "The conversion was cancelled on the service");
      return await this.result(job, signal);
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }
}

// ------------------------------------------------------------------------------ transports

type ElectronPpConvBridge = NonNullable<NonNullable<Window["electronAPI"]>["ppConv"]>;

function toArrayBuffer(body: unknown): ArrayBuffer {
  if (body instanceof ArrayBuffer) return body;
  if (ArrayBuffer.isView(body)) return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
  return new ArrayBuffer(0);
}

let bridgeRequestCounter = 0;

/** Requests travel through the Electron main process (no Origin header, no CORS). */
export function electronPpConvTransport(bridge: ElectronPpConvBridge): PpConvTransport {
  return async (baseUrl, request, signal) => {
    if (signal?.aborted) throw abortError();
    const requestId = `pp-conv-${Date.now().toString(36)}-${++bridgeRequestCounter}`;
    const abort = () => bridge.abort(requestId);
    signal?.addEventListener("abort", abort, { once: true });
    let result: PpConvBridgeResult;
    try {
      result = await bridge.request(requestId, baseUrl, request);
    } finally {
      signal?.removeEventListener("abort", abort);
    }
    if (signal?.aborted) throw abortError();
    if (!result.ok) throw new PpConvError(result.failure, result.message);
    return { ...result.response, body: toArrayBuffer(result.response.body) };
  };
}

/**
 * Requests travel with the page's own fetch. A failed request is told apart: the
 * service may answer but not allow this page (CORS), or not answer at all.
 */
export function fetchPpConvTransport(fetchImpl: typeof fetch = (...args) => fetch(...args), pageProtocol = currentPageProtocol()): PpConvTransport {
  return async (baseUrl, request, signal) => {
    if (signal?.aborted) throw abortError();
    if (isBlockedMixedContent(pageProtocol, baseUrl)) {
      throw new PpConvError("insecure", "An https page cannot reach a plain http address other than this device");
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, request.timeoutMs ?? 30_000);
    const forward = () => controller.abort();
    signal?.addEventListener("abort", forward, { once: true });
    try {
      const response = await fetchImpl(buildPpConvUrl(baseUrl, request.path, request.query), {
        method: request.method,
        headers: request.headers,
        body: request.body,
        signal: controller.signal,
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
      });
      const body = await response.arrayBuffer();
      return { status: response.status, headers: pickPpConvResponseHeaders((name) => response.headers.get(name)), body };
    } catch (error) {
      if (signal?.aborted) throw abortError();
      if (timedOut) throw new PpConvError("timeout", "The service did not answer in time");
      const message = error instanceof Error ? error.message : String(error);
      // An opaque answer still proves that something listens at this address.
      const answers = await fetchImpl(buildPpConvUrl(baseUrl, "/api/health"), {
        mode: "no-cors",
        credentials: "omit",
        cache: "no-store",
        signal,
      }).then(
        () => true,
        () => false
      );
      throw new PpConvError(answers ? "cors" : "unreachable", message);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forward);
    }
  };
}

function currentPageProtocol(): string {
  return typeof window !== "undefined" && window.location ? window.location.protocol : "";
}

/** The transport of the current runtime. */
export function defaultPpConvTransport(): PpConvTransport {
  const bridge = typeof window !== "undefined" ? window.electronAPI?.ppConv : undefined;
  return bridge ? electronPpConvTransport(bridge) : fetchPpConvTransport();
}
