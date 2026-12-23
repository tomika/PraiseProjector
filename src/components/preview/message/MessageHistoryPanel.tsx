import React, { useMemo, useState, useSyncExternalStore } from "react";
import type { MessageDocument } from "../../../../common/message-document";
import { bibleSearchKey } from "../../../../common/bible";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips } from "../../../localization/TooltipContext";
import { forgetMessage, historyDocument, readMessageHistory, subscribeMessageHistory, toggleMessagePin } from "./messageHistory";
import { MessageText } from "./MessageText";

/** A search box helps only when the list is longer than what is in view. */
const SEARCH_FROM = 8;

export const MessageHistoryPanel: React.FC<{ onChoose: (document: MessageDocument) => void }> = ({ onChoose }) => {
  const { t, language } = useLocalization();
  const { tt, tl } = useTooltips();
  const entries = useSyncExternalStore(subscribeMessageHistory, readMessageHistory);
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const key = bibleSearchKey(query.trim());
    const found = key ? entries.filter(({ message }) => bibleSearchKey(message).includes(key)) : entries;
    return [...found.filter(({ pinned }) => pinned), ...found.filter(({ pinned }) => !pinned)];
  }, [entries, query]);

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
        {shown.map((entry) => (
          <li key={entry.message} className="message-history-item">
            <button type="button" className="message-history-text" title={tt("message_history_use")} onClick={() => onChoose(historyDocument(entry))}>
              <span>
                <MessageText paragraphs={historyDocument(entry).paragraphs} />
              </span>
              <small>{new Date(entry.at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</small>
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
        ))}
      </ul>
    </>
  );
};
