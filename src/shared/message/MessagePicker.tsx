import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { bibleSearchKey } from "../../../common/bible";
import type { MessageControlAnswer } from "../../../common/message-control";
import { messageText, parseMessageDocument, type MessageDocument } from "../../../common/message-document";
import { HostFailed } from "./HostFailed";
import { MessageText } from "./MessageText";
import { messageCategories, subscribeMessageCategories } from "./messageCategories";
import { historyDocument, readMessageHistory, subscribeMessageHistory } from "./messageHistory";
import { useLocalization } from "../../localization/LocalizationContext";
import { readMessagePages, type MessageControlSend } from "../../services/bible/bibleSource";

/** A search box helps only when the list is longer than what is in view. */
const SEARCH_FROM = 8;

/** A message category of this device or of the host. */
export interface CategoryPlace {
  from: "own" | "host";
  id: string;
}

export interface EarlierMessage {
  from: "own" | "host";
  key: string;
  at: number;
  /** Of a host's message only the beginning: it projects its own by the key. */
  document: MessageDocument;
  /** The category it was chosen in. */
  category?: string;
}

interface HostList<T> {
  items: readonly T[];
  state: "reading" | "ready" | "failed";
}

/** A list of the host, read page by page; `request` has to stay the same object while the same list is meant. */
function useHostList<T>(
  send: MessageControlSend | null,
  request: Parameters<typeof readMessagePages>[1],
  itemsOf: (answer: MessageControlAnswer) => readonly T[] | undefined,
  attempt: number
): HostList<T> {
  const [read, setRead] = useState<{ request: object; attempt: number; list: HostList<T> } | null>(null);
  useEffect(() => {
    if (!send) return;
    let current = true;
    let items: readonly T[] = [];
    const show = (state: HostList<T>["state"]) => current && setRead({ request, attempt, list: { items, state } });
    readMessagePages(send, request, itemsOf, (sofar) => {
      items = sofar;
      show("reading");
      return current;
    }).then(
      () => show("ready"),
      (error) => {
        console.warn("Message", "The host's messages could not be read", error);
        show("failed");
      }
    );
    return () => {
      current = false;
    };
  }, [send, request, itemsOf, attempt]);
  if (!send) return { items: [], state: "ready" };
  return read?.request === request && read.attempt === attempt ? read.list : { items: [], state: "reading" };
}

const messagesOf = ({ messages }: MessageControlAnswer) => messages;
const categoriesOf = ({ categories }: MessageControlAnswer) => categories;
const CATEGORIES = { op: "categories" } as const;

const pinnedFirst = <T extends { pinned?: boolean }>(entries: readonly T[]): T[] => [
  ...entries.filter(({ pinned }) => pinned),
  ...entries.filter(({ pinned }) => !pinned),
];

const placeValue = ({ from, id }: CategoryPlace) => `${from}:${id}`;

interface MessagePickerProps {
  own: boolean;
  /** Asks the host for its messages; null: only those of this device are offered. */
  host: MessageControlSend | null;
  /** The category on show; null: the earlier messages. */
  category: CategoryPlace | null;
  onCategory: (category: CategoryPlace | null) => void;
  /** The message of the category that was projected last: the one after it is offered at first. */
  after: string | null;
  chosen: EarlierMessage | null;
  onChoose: (message: EarlierMessage) => void;
}

/** Earlier messages and those of the categories to project, of this device and of the host. They are only chosen here, not changed. */
export const MessagePicker: React.FC<MessagePickerProps> = ({ own, host, category, onCategory, after, chosen, onChoose }) => {
  const { t, language } = useLocalization();
  const history = useSyncExternalStore(subscribeMessageHistory, readMessageHistory);
  const stored = useSyncExternalStore(subscribeMessageCategories, messageCategories);
  const ownCategories = own ? stored : [];
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const hostCategories = useHostList(host, CATEGORIES, categoriesOf, attempt);

  // One that is gone, or belongs to a host used another time, gives way to the earlier messages
  const listed = (category?.from === "own" ? ownCategories : hostCategories.items).some(({ id }) => id === category?.id);
  const place = category && (listed || (category.from === "host" && !!host && hostCategories.state === "reading")) ? category : null;

  const hostCategory = place?.from === "host" ? place.id : undefined;
  const request = useMemo(() => ({ op: "history" as const, ...(hostCategory !== undefined && { category: hostCategory }) }), [hostCategory]);
  const hostList = useHostList(place?.from === "own" ? null : host, request, messagesOf, attempt);

  const ownMessages = useMemo((): EarlierMessage[] => {
    if (!own || place?.from === "host") return [];
    if (!place) {
      return pinnedFirst(history).map((entry) => ({ from: "own", key: entry.message, at: entry.at, document: historyDocument(entry) }));
    }
    const entries = stored.find(({ id }) => id === place.id)?.entries ?? [];
    return entries.map((entry) => ({ from: "own", key: entry.id, at: entry.at, document: historyDocument(entry), category: place.id }));
  }, [own, place, history, stored]);
  const hostMessages = useMemo(
    () =>
      hostList.items.flatMap(({ key, at, document }): EarlierMessage[] => {
        const beginning = parseMessageDocument(document);
        return beginning ? [{ from: "host", key, at, document: beginning, ...(hostCategory !== undefined && { category: hostCategory }) }] : [];
      }),
    [hostList.items, hostCategory]
  );

  // Going on in a category: the message after the last one is chosen at once
  const messages = place?.from === "own" ? ownMessages : hostMessages;
  const following = place && after !== null ? messages[messages.findIndex(({ key }) => key === after) + 1] : undefined;
  const next = following && messages.some(({ key }) => key === after) ? following : undefined;
  const offered = useRef(after === null);
  useEffect(() => {
    if (offered.current || !next) return;
    offered.current = true;
    if (!chosen) onChoose(next);
  }, [next, chosen, onChoose]);

  // The one offered may stand further down
  const chosenButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // In braces: a newer Chromium gives a promise back, which React would take for the effect's cleanup
    chosenButton.current?.scrollIntoView({ block: "nearest" });
  }, [chosen]);

  const key = bibleSearchKey(query.trim());
  const count = ownMessages.length + hostMessages.length;
  const reading = hostList.state === "reading";
  const failed = hostList.state === "failed" || (!!host && hostCategories.state === "failed");
  const list = (items: readonly EarlierMessage[]) => (
    <ul className="message-history">
      {items.map((message, index) => {
        if (key && !bibleSearchKey(messageText(message.document)).includes(key)) return null;
        const isChosen = chosen?.from === message.from && chosen.key === message.key && chosen.category === message.category;
        return (
          <li key={message.key} className="message-history-item">
            <button
              type="button"
              className="message-history-text"
              aria-pressed={isChosen}
              ref={isChosen ? chosenButton : undefined}
              onClick={() => onChoose(message)}
            >
              <span>
                <MessageText paragraphs={message.document.paragraphs} />
              </span>
              {!place && <small>{new Date(message.at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</small>}
            </button>
            {place && <b className="message-history-number">{index + 1}.</b>}
          </li>
        );
      })}
    </ul>
  );
  const options = (from: CategoryPlace["from"], items: readonly { id: string; name: string }[]) =>
    items.map(({ id, name }) => (
      <option key={id} value={placeValue({ from, id })}>
        {name}
      </option>
    ));
  const choosable = ownCategories.length + hostCategories.items.length > 0;
  const searchable = count >= SEARCH_FROM;
  return (
    <>
      {(choosable || searchable) && (
        <div className="message-side-head">
          {choosable && (
            <select
              className="message-category-select"
              data-tutorial-id="message-window-category"
              aria-label={t("MessageCategory")}
              value={place ? placeValue(place) : ""}
              onChange={(event) => {
                const [from, ...id] = event.target.value.split(":");
                setQuery("");
                offered.current = true;
                onCategory(from ? { from: from as CategoryPlace["from"], id: id.join(":") } : null);
              }}
            >
              <option value="">{t("MessagePaneHistory")}</option>
              {ownCategories.length > 0 &&
                (host ? <optgroup label={t("MessageOnThisDevice")}>{options("own", ownCategories)}</optgroup> : options("own", ownCategories))}
              {hostCategories.items.length > 0 &&
                (own ? (
                  <optgroup label={t("MessageOnHost")}>{options("host", hostCategories.items)}</optgroup>
                ) : (
                  options("host", hostCategories.items)
                ))}
            </select>
          )}
          {searchable && (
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
          )}
        </div>
      )}
      <div className="message-side-scroll" data-tutorial-id="message-window-earlier">
        {ownMessages.length > 0 && (
          <>
            {host && !place && <h6>{t("MessageOnThisDevice")}</h6>}
            {list(ownMessages)}
          </>
        )}
        {hostMessages.length > 0 && (
          <>
            {own && !place && <h6>{t("MessageOnHost")}</h6>}
            {list(hostMessages)}
          </>
        )}
        {failed && <HostFailed onRetry={() => setAttempt((value) => value + 1)} />}
        {reading && !failed && (
          <div className="message-side-empty" aria-busy="true">
            <i className="fa fa-spinner fa-spin" />
          </div>
        )}
        {count === 0 && !reading && !failed && (
          <div className="message-side-empty">
            <i className={`fa ${place ? "fa-folder-open-o" : "fa-history"}`} />
            <p>{t(place ? "MessageCategoryEmpty" : own ? "MessageHistoryEmpty" : "MessageHostHistoryEmpty")}</p>
          </div>
        )}
      </div>
    </>
  );
};
