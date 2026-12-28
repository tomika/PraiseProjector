import { parseMessageControlAnswer, type MessageControlAnswer, type MessageControlRequest } from "../../../common/message-control";

/**
 * The app's side of its message window over a page served by a host (see appMessageWindow.ts for the
 * page's side). The window runs on the app's own origin and asks the host through the page, whose
 * answers are only taken when they are what the protocol allows.
 */

interface MessageWindowBridge {
  request(id: string, json: string): void;
  close(): void;
}

declare global {
  interface Window {
    ppMessageWindow?: MessageWindowBridge;
    __ppMessageWindowAnswer?: (id: string, json: string) => void;
  }
}

/** Longer than the page waits for the host itself. */
const TIMEOUT_MS = 20000;

const waiting = new Map<string, (json: string) => void>();
let lastId = 0;

export function sendFromMessageWindow(request: MessageControlRequest): Promise<MessageControlAnswer> {
  return new Promise((resolve, reject) => {
    const bridge = window.ppMessageWindow;
    if (!bridge) {
      reject(new Error("The message window has no page to ask"));
      return;
    }
    window.__ppMessageWindowAnswer = (id, json) => waiting.get(id)?.(json);
    const id = String(++lastId);
    const finish = () => {
      window.clearTimeout(timer);
      waiting.delete(id);
    };
    const timer = window.setTimeout(() => {
      finish();
      reject(new Error("The host did not answer"));
    }, TIMEOUT_MS);
    waiting.set(id, (json) => {
      finish();
      let answer: MessageControlAnswer | null = null;
      try {
        answer = parseMessageControlAnswer(JSON.parse(json));
      } catch {
        // Refused below
      }
      if (answer) resolve(answer);
      else reject(new Error("The host could not be asked"));
    });
    bridge.request(id, JSON.stringify(request));
  });
}

export const closeMessageWindow = (): void => window.ppMessageWindow?.close();
