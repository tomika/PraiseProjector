import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizePpConvUrl } from "../../common/pp-conv";
import { defaultPpConvTransport, PpConvClient, PpConvError, type PpConvService } from "../services/ppConv/ppConvClient";

export type PpConvStatus =
  | { state: "off" }
  | { state: "invalid-url" }
  | { state: "checking" }
  | { state: "ready"; service: PpConvService }
  | { state: "error"; error: PpConvError };

/** The status before the service of this address has answered. */
function unansweredStatus(rawUrl: string): PpConvStatus {
  if (!rawUrl.trim()) return { state: "off" };
  return normalizePpConvUrl(rawUrl) ? { state: "checking" } : { state: "invalid-url" };
}

/**
 * The pp-conv service at the configured address: a client and the result of asking it
 * for its capabilities. `check()` asks again (e.g. after the service was started);
 * `ensure()` answers at once when the service is known to be ready.
 */
export function usePpConvService(rawUrl: string, token: string, enabled = true) {
  const baseUrl = normalizePpConvUrl(rawUrl);
  const trimmedToken = token.trim();
  const client = useMemo(() => (baseUrl ? new PpConvClient(baseUrl, trimmedToken, defaultPpConvTransport()) : null), [baseUrl, trimmedToken]);
  // An answer belongs to the client that asked; another address shows as not answered yet.
  const [answer, setAnswer] = useState<{ client: PpConvClient; status: PpConvStatus } | null>(null);
  const status: PpConvStatus = client && answer?.client === client ? answer.status : unansweredStatus(rawUrl);
  const clientRef = useRef(client);
  const readyRef = useRef<{ client: PpConvClient; status: PpConvStatus } | null>(null);
  const pendingRef = useRef<{ client: PpConvClient; promise: Promise<PpConvStatus> } | null>(null);
  useEffect(() => {
    clientRef.current = client;
  }, [client]);

  /** Asks the service; the answer arrives later (a question already running is shared). */
  const ask = useCallback((): Promise<PpConvStatus> => {
    if (!client) return Promise.resolve(unansweredStatus(rawUrl));
    if (pendingRef.current?.client === client) return pendingRef.current.promise;
    const promise = client.capabilities().then(
      (service): PpConvStatus => ({ state: "ready", service }),
      (error): PpConvStatus => ({
        state: "error",
        error: error instanceof PpConvError ? error : new PpConvError("unreachable", error instanceof Error ? error.message : String(error)),
      })
    );
    pendingRef.current = { client, promise };
    void promise.then((next) => {
      if (pendingRef.current?.promise === promise) pendingRef.current = null;
      readyRef.current = next.state === "ready" ? { client, status: next } : null;
      if (clientRef.current === client) setAnswer({ client, status: next });
    });
    return promise;
  }, [client, rawUrl]);

  /** Asks again and shows the question as running at once (e.g. after an error). */
  const check = useCallback((): Promise<PpConvStatus> => {
    if (client && pendingRef.current?.client !== client) setAnswer({ client, status: { state: "checking" } });
    return ask();
  }, [ask, client]);

  const ensure = useCallback((): Promise<PpConvStatus> => {
    const ready = readyRef.current;
    if (ready && ready.client === client) return Promise.resolve(ready.status);
    return check();
  }, [check, client]);

  useEffect(() => {
    if (enabled) void ask();
  }, [ask, enabled]);

  return { client, status, check, ensure };
}
