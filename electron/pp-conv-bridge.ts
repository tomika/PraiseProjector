import { ipcMain } from "electron";
import {
  checkPpConvRequest,
  pickPpConvResponseHeaders,
  PP_CONV_MAX_RESULT_BYTES,
  type PpConvBridgeResult,
  type PpConvNetworkFailure,
} from "../common/pp-conv";

/**
 * Sends the renderer's pp-conv requests from the main process.
 *
 * The renderer page is served from file:// (or the dev server), so a request from
 * it would carry an `Origin` that pp-conv refuses for anything but reads. Requests
 * from here carry none, like any non-browser client. Only the few pp-conv routes the
 * importer uses are sent (see `checkPpConvRequest`), so the bridge cannot be used to
 * reach other local services.
 */
export function initializePpConvBridge(): void {
  const running = new Map<string, AbortController>();

  ipcMain.on("pp-conv:abort", (_event, requestId: unknown) => {
    if (typeof requestId === "string") running.get(requestId)?.abort();
  });

  ipcMain.handle("pp-conv:request", async (_event, requestId: unknown, baseUrl: unknown, request: unknown): Promise<PpConvBridgeResult> => {
    const checked = checkPpConvRequest(baseUrl, request);
    // Not "unreachable": the service may well run, the request itself is not one the app sends.
    if (typeof checked === "string") return { ok: false, failure: "rejected", message: checked };
    const id = typeof requestId === "string" && requestId ? requestId : "";
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, checked.timeoutMs);
    if (id) {
      running.get(id)?.abort();
      running.set(id, controller);
    }
    try {
      const response = await fetch(checked.url, {
        method: checked.method,
        headers: checked.headers,
        body: checked.body as BodyInit | undefined,
        signal: controller.signal,
        redirect: "error",
      });
      const body = await readLimited(response);
      if (!body) return { ok: false, failure: "too-large", message: "The answer of the service is too large" };
      return {
        ok: true,
        response: { status: response.status, headers: pickPpConvResponseHeaders((name) => response.headers.get(name)), body },
      };
    } catch (error) {
      const failure: PpConvNetworkFailure = timedOut ? "timeout" : controller.signal.aborted ? "aborted" : "unreachable";
      const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : "";
      return { ok: false, failure, message: `${error instanceof Error ? error.message : String(error)}${cause}` };
    } finally {
      clearTimeout(timer);
      if (id && running.get(id) === controller) running.delete(id);
    }
  });
}

/** The body, or null when it exceeds the result limit. */
async function readLimited(response: Response): Promise<ArrayBuffer | null> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > PP_CONV_MAX_RESULT_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) return new ArrayBuffer(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > PP_CONV_MAX_RESULT_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}
