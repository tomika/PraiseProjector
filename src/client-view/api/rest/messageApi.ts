import { cloudApi } from "../../../../common/cloudApi";
import { MESSAGE_DOCUMENT_BYTES_HTTP, MESSAGE_DOCUMENT_BYTES_PPD } from "../../../../common/message-control";
import { requestHostDevicePpdMessageControl } from "../../../services/hostDevicePpd";
import { openMessageWindowOfApp } from "../../../services/messageControl/appMessageWindow";
import type { MessageApi } from "../ClientApi";
import type { RestCore } from "./RestCore";

/** A host that does not answer is given up before its webserver would (10 s), which the client would ask again. */
const TIMEOUT_MS = 8000;

/** The message of the followed host: over HTTP from the page it serves, over PPD from an app of its own. */
export function createMessageApi(core: RestCore): MessageApi {
  const request: MessageApi["request"] = (message) =>
    core.isFollowingPpd() ? requestHostDevicePpdMessageControl(message) : cloudApi.controlMessage(message, { timeoutMs: TIMEOUT_MS });
  return {
    getState: () => core.getMessageState(),
    getView: () => core.getMessageView(),
    subscribeState: (callback) => core.messageStateEvents.add(callback),
    request,
    // A page the host serves has its own storage, without the Bibles and messages of the device
    content: () => (core.isFollowingPpd() ? "both" : "host"),
    maxDocumentBytes: () => (core.isFollowingPpd() ? MESSAGE_DOCUMENT_BYTES_PPD : MESSAGE_DOCUMENT_BYTES_HTTP),
    openAppWindow: () => !core.isFollowingPpd() && openMessageWindowOfApp(request),
  };
}
