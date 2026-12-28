import { useEffect } from "react";
import { getWebServerInterface } from "../webServerBridge";
import { answerMessageControl } from "./host";
import { publishedMessageState, publishedMessageView, registerMessageControlHandler, subscribePublishedMessageState } from "./messageProjector";

/**
 * Runs the host side of message control in the full app: answers the requests of the clients that
 * may lead, and announces the projected message to the followers of the webserver. The PPD host
 * reads the announced state itself.
 */
export function useMessageControlHost(enqueue: (job: () => Promise<void>) => Promise<void>): void {
  useEffect(() => registerMessageControlHandler((request) => answerMessageControl(request, enqueue)), [enqueue]);
  useEffect(() => {
    const webServer = getWebServerInterface();
    if (!webServer) return;
    const announce = (state: string) => {
      void webServer.sync({ kind: "messageState", state, view: publishedMessageView() ?? undefined }).catch(() => undefined);
    };
    announce(publishedMessageState());
    return subscribePublishedMessageState(announce);
  }, []);
}
