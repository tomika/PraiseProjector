import { useCallback, useEffect, useState } from "react";
import { parseCompactMessageState, type CompactMessageState, type MessageControlRequest } from "../../../../common/message-control";
import { isViewingRemoteDisplay } from "../../controller/ClientViewStore";
import { useClientViewState, useClientViewStore } from "../../controller/ClientViewContext";

type MessageUi = typeof import("./messageUi");

const FAILURE_SHOWN_MS = 4000;

/** The message projected in place of the song, as this view shows and controls it. */
export interface ProjectedMessage extends CompactMessageState {
  /** Whether this view controls it; the others only see the part on show. */
  leads: boolean;
  /** The song is looked at here in spite of the message, until that is turned off. */
  songShown: boolean;
  setSongShown: (shown: boolean) => void;
  send: (request: MessageControlRequest) => void;
  /** The last request has not been carried out. */
  failed: boolean;
}

/** The message window, bar and view, and which of them is wanted; `ui` is null until they are loaded. */
export function useMessageUi(): { ui: MessageUi | null; dialog: boolean; projected: ProjectedMessage | null } {
  const store = useClientViewStore();
  const { message } = store;
  const state = useClientViewState();
  const [ui, setUi] = useState<MessageUi | null>(null);
  const dialog = state.messageDialogOpen;
  const shown = parseCompactMessageState(state.messageState);
  const on = !!shown?.on;
  const wanted = !ui && (dialog || on);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    import("./messageUi").then(
      (loaded) => current && setUi(loaded),
      (error) => {
        console.warn("Message", "The message window could not be loaded", error);
        if (current) store.closeMessageDialog();
      }
    );
    return () => {
      current = false;
    };
  }, [wanted, store]);

  const [songShown, setSongShown] = useState(false);
  if (!on && songShown) setSongShown(false);

  const [failures, setFailures] = useState(0);
  useEffect(() => {
    if (!failures) return;
    const timer = window.setTimeout(() => setFailures(0), FAILURE_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [failures]);
  const send = useCallback(
    (request: MessageControlRequest) => {
      message.request(request).then(
        // "stale": the parts have just changed, and the new ones are on their way
        ({ status }) => (status === "ok" || status === "stale" ? setFailures(0) : setFailures((count) => count + 1)),
        (error) => {
          console.warn("Message", "The projected message could not be controlled", error);
          setFailures((count) => count + 1);
        }
      );
    },
    [message]
  );
  const leads = state.capabilities.canProjectMessage && !isViewingRemoteDisplay(state);
  return { ui, dialog, projected: shown?.on ? { ...shown, leads, songShown, setSongShown, send, failed: failures > 0 } : null };
}
