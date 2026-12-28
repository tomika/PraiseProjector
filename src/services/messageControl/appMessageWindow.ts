import { parseMessageControlRequest, type MessageControlAnswer, type MessageControlRequest } from "../../../common/message-control";

/**
 * The message window of the Android app around a page served by a host on the network. The page
 * cannot see the Bibles and messages stored in the app, and must not: the app opens a window of its
 * own, whose requests to the host pass through this page, which holds the right to lead.
 *
 * Native calls `__ppMessageWindowRequest(id, json)`; the answer goes back by
 * `hostDevice.answerMessageWindow(id, json)`.
 */

declare global {
  interface Window {
    __ppMessageWindowRequest?: (id: string, json: string) => void;
  }
}

type Send = (request: MessageControlRequest) => Promise<MessageControlAnswer>;

/** False when there is no such app around the page, or it has no window to open. */
export function openMessageWindowOfApp(send: Send): boolean {
  const host = window.hostDevice;
  if (typeof host?.openMessageWindow !== "function" || typeof host.answerMessageWindow !== "function") return false;
  window.__ppMessageWindowRequest = (id, json) => {
    const answer = (value: MessageControlAnswer | { error: string }) => window.hostDevice?.answerMessageWindow?.(id, JSON.stringify(value));
    let request: MessageControlRequest | null = null;
    try {
      request = parseMessageControlRequest(JSON.parse(json));
    } catch {
      // Answered below
    }
    if (!request) {
      answer({ error: "Invalid request" });
      return;
    }
    send(request).then(answer, (error) => answer({ error: error instanceof Error ? error.message : String(error) }));
  };
  try {
    return host.openMessageWindow() === true;
  } catch (error) {
    console.warn("Message", "The app could not open its message window", error);
    return false;
  }
}
