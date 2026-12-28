/**
 * The message window, and the bar and the view of the projected message (loaded when first needed, see
 * useMessageUi): they bring the Bible browser, its styles and its icon font with them.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import "font-awesome/css/font-awesome.min.css";
import type { MessageControlState } from "../../../../common/message-control";
import { MessageDivisionSwitch } from "../../../shared/message/MessageDivisionSwitch";
import { MessageReferenceSelect } from "../../../shared/message/MessageReferenceControls";
import { useLocalization } from "../../../localization/LocalizationContext";
import { PersistedTooltipProvider } from "../../../localization/tooltipTexts";
import { requestMessageControl } from "../../../services/bible/bibleSource";
import { MessageComposer } from "../../../shared/message/MessageComposer";
import { useClientViewState, useClientViewStore } from "../../controller/ClientViewContext";
import { MessageView, usePartOnShow } from "./MessageView";
import type { ProjectedMessage } from "./useMessageUi";
import { useBackLayer } from "../../../utils/useBackLayer";

export { MessageView };

/** How soon the details of the message are asked for again after a failure. */
const RETRY_MS = 3000;

export function MessageDialog() {
  const store = useClientViewStore();
  const { isDark } = useClientViewState();
  // What the window offers does not change under the user when the connection does
  const [{ content, maxDocumentBytes }] = useState(() => ({
    content: store.message.content(),
    maxDocumentBytes: store.message.maxDocumentBytes(),
  }));
  const close = useCallback(() => store.closeMessageDialog(), [store]);
  return (
    <PersistedTooltipProvider>
      <div className="message-ui message-window-backdrop" data-dark={isDark} role="dialog" aria-modal="true">
        <MessageComposer content={content} send={store.message.request} maxDocumentBytes={maxDocumentBytes} onClose={close} />
      </div>
    </PersistedTooltipProvider>
  );
}

/** The host's description of the message, asked for when another one (or another division) is shown. */
function useMessageDetails(rev: string): MessageControlState | null {
  const { message } = useClientViewStore();
  const [details, setDetails] = useState<MessageControlState | null>(null);
  useEffect(() => {
    let timer = 0;
    let current = true;
    const ask = () => {
      requestMessageControl(message.request, { op: "state" }).then(
        ({ state }) => current && setDetails(state ?? null),
        (error) => {
          if (!current) return;
          console.warn("Message", "The projected message could not be described", error);
          timer = window.setTimeout(ask, RETRY_MS);
        }
      );
    };
    ask();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [message, rev]);
  return details;
}

/** Says that a message is projected in place of the song, and controls it. */
export function MessageBar({ projected }: { projected: ProjectedMessage }) {
  const { isDark } = useClientViewState();
  return (
    <PersistedTooltipProvider>
      {projected.leads ? <LeaderBar projected={projected} dark={isDark} /> : <ViewerBar projected={projected} dark={isDark} />}
    </PersistedTooltipProvider>
  );
}

/** Switches this view between the message and the song; the projection stays as it is. */
function SongButton({ projected: { songShown, setSongShown } }: { projected: ProjectedMessage }) {
  const { t } = useLocalization();
  const label = t(songShown ? "MessageShowHere" : "MessageShowSongHere");
  return (
    <button
      type="button"
      className="message-tool"
      data-tutorial-id="client-message-song"
      data-song-shown={songShown}
      title={label}
      aria-label={label}
      onClick={() => setSongShown(!songShown)}
    >
      <i className={`fa ${songShown ? "fa-comment-o" : "fa-music"}`} />
    </button>
  );
}

function ViewerBar({ projected, dark }: { projected: ProjectedMessage; dark: boolean }) {
  const { t } = useLocalization();
  const { title } = usePartOnShow();
  return (
    <div className="message-ui message-bar" data-dark={dark} data-tutorial-id="client-message-bar">
      <div className="message-bar-row">
        <span className="message-bar-title" role="status">
          <i className="fa fa-comment" />
          {title || t("Message")}
        </span>
        <SongButton projected={projected} />
      </div>
    </div>
  );
}

function LeaderBar({ projected, dark }: { projected: ProjectedMessage; dark: boolean }) {
  const { t } = useLocalization();
  const { rev, part, parts, send, failed } = projected;
  const details = useMessageDetails(rev);
  const { title } = usePartOnShow();
  const [open, setOpen] = useState(false);
  useBackLayer(() => setOpen(false), { open });
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="message-ui message-bar" data-dark={dark} ref={root} data-tutorial-id="client-message-bar">
      <div className="message-bar-row">
        <span className="message-bar-title" data-failed={failed} role="status">
          <i className="fa fa-comment" />
          {failed ? t("MessageProjectFailed") : details?.title || title || t("Message")}
        </span>
        {parts > 1 && (
          <>
            <button
              type="button"
              className="message-tool"
              data-tutorial-id="client-message-previous"
              title={t("MessagePartPrevious")}
              aria-label={t("MessagePartPrevious")}
              disabled={part <= 0}
              onClick={() => send({ op: "step", by: -1 })}
            >
              <i className="fa fa-chevron-left" />
            </button>
            <span className="message-bar-count">
              {part + 1}/{parts}
            </span>
            <button
              type="button"
              className="message-tool"
              data-tutorial-id="client-message-next"
              title={t("MessagePartNext")}
              aria-label={t("MessagePartNext")}
              disabled={part >= parts - 1}
              onClick={() => send({ op: "step", by: 1 })}
            >
              <i className="fa fa-chevron-right" />
            </button>
          </>
        )}
        <button
          type="button"
          className="message-tool"
          data-tutorial-id="client-message-options"
          title={t("MessageBarOptions")}
          aria-label={t("MessageBarOptions")}
          aria-expanded={open}
          disabled={!details}
          onClick={() => setOpen((value) => !value)}
        >
          <i className="fa fa-sliders" />
        </button>
        <SongButton projected={projected} />
        <button
          type="button"
          className="message-tool"
          data-tutorial-id="client-message-off"
          title={t("MessageBackToSong")}
          aria-label={t("MessageBackToSong")}
          onClick={() => send({ op: "off" })}
        >
          <i className="fa fa-times" />
        </button>
      </div>
      {open && details && (
        <div className="message-bar-panel">
          <div className="message-parts-info">
            <MessageDivisionSwitch division={details.division} labels onChange={(division) => send({ op: "options", division })} />
            {details.references.length > 1 && (
              <MessageReferenceSelect
                mode={details.reference}
                modes={details.references}
                onChange={(reference) => send({ op: "options", reference })}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
