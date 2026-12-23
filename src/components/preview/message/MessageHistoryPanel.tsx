import React, { useMemo, useState, useSyncExternalStore } from "react";
import type { MessageDocument } from "../../../../common/message-document";
import { bibleSearchKey } from "../../../../common/bible";
import type { PlannedPicture } from "../../../../common/image-fingerprint";
import { messagePictures } from "../../../../common/message-pictures";
import { usePlannedPictures } from "../../../hooks/usePlannedPictures";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips } from "../../../localization/TooltipContext";
import { forgetMessage, historyDocument, readMessageHistory, setHistoryPicture, subscribeMessageHistory, toggleMessagePin } from "./messageHistory";
import { MessagePicturePanel } from "./MessagePicturePanel";
import { MessageText } from "./MessageText";

/** A search box helps only when the list is longer than what is in view. */
const SEARCH_FROM = 8;

interface MessageHistoryPanelProps {
  onChoose: (document: MessageDocument) => void;
  /** An earlier message has been given another picture, or none. */
  onPicture: (message: string, picture: PlannedPicture | null) => void;
}

export const MessageHistoryPanel: React.FC<MessageHistoryPanelProps> = ({ onChoose, onPicture }) => {
  const { t, language } = useLocalization();
  const { tt, tl } = useTooltips();
  const entries = useSyncExternalStore(subscribeMessageHistory, readMessageHistory);
  const [query, setQuery] = useState("");
  /** The message a picture is being chosen for. */
  const [pictured, setPictured] = useState<string | null>(null);
  const shown = useMemo(() => {
    const key = bibleSearchKey(query.trim());
    const found = key ? entries.filter(({ message }) => bibleSearchKey(message).includes(key)) : entries;
    return [...found.filter(({ pinned }) => pinned), ...found.filter(({ pinned }) => !pinned)];
  }, [entries, query]);

  const pictures = useMemo(
    () => new Map(entries.flatMap((entry) => (entry.document ? [[entry.message, messagePictures(historyDocument(entry))] as const] : []))),
    [entries]
  );
  const lookups = usePlannedPictures(
    [...pictures.values()].flatMap((planned) => planned.map(({ reference }) => reference)),
    false
  );

  const chosen = entries.find(({ message }) => message === pictured);
  if (chosen) {
    return (
      <>
        <div className="message-history-pictured">
          <button
            type="button"
            className="message-tool"
            data-tutorial-id="message-history-back"
            title={tt("message_history_back")}
            aria-label={tl("message_history_back")}
            onClick={() => setPictured(null)}
          >
            <i className="fa fa-arrow-left" />
          </button>
          <span>{chosen.message}</span>
        </div>
        <MessagePicturePanel
          document={historyDocument(chosen)}
          onSet={(picture) => {
            setHistoryPicture(chosen, picture);
            onPicture(chosen.message, picture);
          }}
        />
      </>
    );
  }
  if (entries.length === 0) {
    return (
      <div className="message-side-empty">
        <i className="fa fa-history" />
        <p>{t("MessageHistoryEmpty")}</p>
      </div>
    );
  }
  return (
    <>
      {entries.length >= SEARCH_FROM && (
        <div className="message-side-head">
          <label className="message-search">
            <i className="fa fa-search" />
            <input
              type="search"
              value={query}
              placeholder={t("MessageHistorySearch")}
              aria-label={t("MessageHistorySearch")}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
      )}
      <ul className="message-side-scroll message-history">
        {shown.map((entry) => {
          const planned = pictures.get(entry.message) ?? [];
          const missing = planned.find(({ reference }) => {
            const lookup = lookups.get(reference)?.lookup;
            return !!lookup && lookup.status !== "found";
          });
          const lost = !!missing;
          const picture = missing ?? planned[0];
          return (
            <li key={entry.message} className="message-history-item">
              <button
                type="button"
                className="message-history-text"
                title={tt("message_history_use")}
                onClick={() => onChoose(historyDocument(entry))}
              >
                <span>
                  <MessageText paragraphs={historyDocument(entry).paragraphs} />
                </span>
                <small>{new Date(entry.at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</small>
              </button>
              <button
                type="button"
                className="message-tool"
                data-tutorial-id="message-history-picture"
                data-picture={!!picture}
                title={tt("message_history_picture")}
                aria-label={
                  picture
                    ? `${tl("message_history_picture")} – ${t(lost ? "PlannedPictureLost" : "PlannedPictureShown").replace("{name}", picture.name)}`
                    : tl("message_history_picture")
                }
                onClick={() => setPictured(entry.message)}
              >
                <i className={`fa ${lost ? "fa-exclamation-triangle" : "fa-image"}`} />
              </button>
              <button
                type="button"
                className="message-tool"
                title={tt("message_history_pin")}
                aria-label={tl("message_history_pin")}
                aria-pressed={!!entry.pinned}
                onClick={() => toggleMessagePin(entry)}
              >
                <i className={`fa ${entry.pinned ? "fa-star" : "fa-star-o"}`} />
              </button>
              <button
                type="button"
                className="message-tool"
                title={tt("message_history_remove")}
                aria-label={tl("message_history_remove")}
                onClick={() => forgetMessage(entry)}
              >
                <i className="fa fa-times" />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
};
