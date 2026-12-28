import React, { useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { MessageDocument } from "../../../../common/message-document";
import { bibleSearchKey } from "../../../../common/bible";
import type { PlannedPicture } from "../../../../common/image-fingerprint";
import { messagePictures } from "../../../../common/message-pictures";
import { useMessageBox } from "../../../contexts/MessageBoxContext";
import { usePlannedPictures } from "../../../hooks/usePlannedPictures";
import { useSettings } from "../../../hooks/useSettings";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips } from "../../../localization/TooltipContext";
import {
  addMessageCategory,
  addToMessageCategory,
  changeMessageCategory,
  deleteMessageCategory,
  messageCategories,
  moveEntry,
  setEntryPicture,
  subscribeMessageCategories,
  withEntries,
  rememberFilledCategory,
  rememberShownCategory,
  shownCategory,
} from "../../../shared/message/messageCategories";
import {
  forgetMessage,
  historyDocument,
  readMessageHistory,
  setHistoryPicture,
  subscribeMessageHistory,
  toggleMessagePin,
} from "../../../shared/message/messageHistory";
import { MessageCategoryDialog } from "./MessageCategoryDialog";
import { MessagePicturePanel } from "./MessagePicturePanel";
import { MessageText } from "../../../shared/message/MessageText";
import { openSelectByKeys } from "../../../utils/selectKeys";
import { useRowDrag } from "./useRowDrag";

/** A search box helps only when the list is longer than what is in view. */
const SEARCH_FROM = 8;
const NEW_CATEGORY = "+";

/** Where a message of a category stands. */
export interface CategoryEntryPlace {
  category: string;
  entry: string;
}

interface MessageHistoryPanelProps {
  /** `place`: the message comes from a category. */
  onChoose: (document: MessageDocument, place: CategoryEntryPlace | null) => void;
  /** An earlier message has been given another picture, or none. */
  onPicture: (message: string, picture: PlannedPicture | null) => void;
  /** The message being edited, which can be put into the category; null while there is none. */
  edited: MessageDocument | null;
}

const NO_IDS: readonly string[] = [];

/** The earlier messages, or those of a category in their own order. */
export const MessageHistoryPanel: React.FC<MessageHistoryPanelProps> = ({ onChoose, onPicture, edited }) => {
  const { t, language } = useLocalization();
  const { tt, tl } = useTooltips();
  const { showConfirm, showMessage } = useMessageBox();
  const { settings } = useSettings();
  const history = useSyncExternalStore(subscribeMessageHistory, readMessageHistory);
  const categories = useSyncExternalStore(subscribeMessageCategories, messageCategories);
  const [categoryId, setCategoryId] = useState(shownCategory);
  const category = categories.find(({ id }) => id === categoryId);
  const [query, setQuery] = useState("");
  /** The row a picture is being chosen for. */
  const [pictured, setPictured] = useState<string | null>(null);
  /** The name window: for a new category, into which a message goes at once, or for the one on show. */
  const [naming, setNaming] = useState<{ edit: boolean; first?: MessageDocument } | null>(null);

  const showCategory = (id: string) => {
    setCategoryId(id);
    setQuery("");
    setPictured(null);
    rememberShownCategory(id);
  };
  /** The categories hold what cannot be found elsewhere: a failure must not go unnoticed. */
  const store = (change: () => void) => {
    try {
      change();
      return true;
    } catch (error) {
      console.error("Message", "Category not saved", error);
      showMessage(t("MessageCategory"), t("MessageCategoryFailed"));
      return false;
    }
  };

  const rows = useMemo(() => {
    if (category) return category.entries.map((entry) => ({ id: entry.id, entry, pinned: false }));
    const listed = history.map((entry) => ({ id: entry.message, entry, pinned: !!entry.pinned }));
    return [...listed.filter(({ pinned }) => pinned), ...listed.filter(({ pinned }) => !pinned)];
  }, [category, history]);
  const key = bibleSearchKey(query.trim());
  const shown = useMemo(() => (key ? rows.filter(({ entry }) => bibleSearchKey(entry.message).includes(key)) : rows), [rows, key]);
  // Among some of the messages only there is no telling where a dragged one would go
  const sortable = !!category && !key;
  const ids = useMemo(() => (sortable ? rows.map(({ id }) => id) : NO_IDS), [sortable, rows]);
  const list = useRef<HTMLUListElement>(null);
  const drag = useRowDrag(
    list,
    ids,
    settings?.animateRowDrag !== false,
    (id, to) => category && store(() => changeMessageCategory(category.id, (current) => moveEntry(current, id, to)))
  );

  const categorized = useMemo(() => new Set(categories.flatMap(({ entries }) => entries.map(({ message }) => message.trim()))), [categories]);
  const pictures = useMemo(
    () => new Map(rows.flatMap(({ id, entry }) => (entry.document ? [[id, messagePictures(historyDocument(entry))] as const] : []))),
    [rows]
  );
  const lookups = usePlannedPictures(
    [...pictures.values()].flatMap((planned) => planned.map(({ reference }) => reference)),
    false
  );

  const chosen = rows.find(({ id }) => id === pictured);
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
          <span>{chosen.entry.message}</span>
        </div>
        <MessagePicturePanel
          document={historyDocument(chosen.entry)}
          onSet={(picture) => {
            if (!category) setHistoryPicture(chosen.entry, picture);
            else if (!store(() => changeMessageCategory(category.id, (current) => setEntryPicture(current, chosen.id, picture)))) return;
            onPicture(chosen.entry.message, picture);
          }}
        />
      </>
    );
  }

  const picturesOf = (id: string) => {
    const planned = pictures.get(id) ?? [];
    const missing = planned.find(({ reference }) => {
      const lookup = lookups.get(reference)?.lookup;
      return !!lookup && lookup.status !== "found";
    });
    return { picture: missing ?? planned.at(0), lost: !!missing };
  };
  const put = (target: string, document: MessageDocument) => {
    if (target === NEW_CATEGORY) setNaming({ edit: false, first: document });
    else if (store(() => addToMessageCategory(target, document))) rememberFilledCategory(target);
  };

  return (
    <>
      <div className="message-side-head message-history-head">
        <select
          className="message-category-select"
          data-tutorial-id="message-category"
          title={tt("message_category")}
          aria-label={tl("message_category")}
          value={category?.id ?? ""}
          onChange={(event) => showCategory(event.target.value)}
        >
          <option value="">{t("MessagePaneHistory")}</option>
          {categories.map(({ id, name, entries }) => (
            <option key={id} value={id}>
              {`${name} (${entries.length})`}
            </option>
          ))}
        </select>
        {category && (
          <button
            type="button"
            className="message-tool"
            data-tutorial-id="message-category-edit"
            title={tt("message_category_edit")}
            aria-label={tl("message_category_edit")}
            onClick={() => setNaming({ edit: true })}
          >
            <i className="fa fa-pencil" />
          </button>
        )}
        <button
          type="button"
          className="message-tool"
          data-tutorial-id="message-category-new"
          title={tt("message_category_new")}
          aria-label={tl("message_category_new")}
          onClick={() => setNaming({ edit: false })}
        >
          <i className="fa fa-plus" />
        </button>
        {rows.length >= SEARCH_FROM && (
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
      {rows.length === 0 && (
        <div className="message-side-empty">
          <i className={`fa ${category ? "fa-folder-open-o" : "fa-history"}`} />
          <p>{t(category ? "MessageCategoryEmpty" : "MessageHistoryEmpty")}</p>
        </div>
      )}
      {rows.length > 0 && (
        <ul className="message-side-scroll message-history" ref={list} data-numbered={!!category} data-sorting={!!drag.dragged || undefined}>
          {shown.map(({ id, entry, pinned }) => {
            const document = historyDocument(entry);
            const { picture, lost } = picturesOf(id);
            const inCategory = categorized.has(entry.message.trim());
            const place = drag.placeOf(id);
            return (
              <li
                key={id}
                className="message-history-item"
                data-row={id}
                data-dragged={drag.dragged === id || undefined}
                style={drag.dragged ? { order: place } : undefined}
              >
                {sortable && (
                  <button
                    type="button"
                    className="message-tool message-category-handle"
                    data-tutorial-id="message-category-move"
                    title={tt("message_category_move")}
                    aria-label={tl("message_category_move")}
                    {...drag.handle(id)}
                  >
                    <i className="fa fa-bars" />
                  </button>
                )}
                <button
                  type="button"
                  className="message-history-text"
                  title={tt("message_history_use")}
                  onClick={() => onChoose(document, category ? { category: category.id, entry: id } : null)}
                >
                  <span>
                    <MessageText paragraphs={document.paragraphs} />
                  </span>
                  <small>
                    {category
                      ? `${(sortable ? place : rows.findIndex((row) => row.id === id)) + 1}.`
                      : new Date(entry.at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}
                  </small>
                </button>
                {!category && (
                  <span className="message-tool message-category-put" data-in={inCategory}>
                    <i className={`fa ${inCategory ? "fa-folder" : "fa-folder-o"}`} />
                    <select
                      data-tutorial-id="message-category-put"
                      title={tt("message_category_put")}
                      aria-label={tl("message_category_put")}
                      value=""
                      onKeyDown={openSelectByKeys}
                      onChange={(event) => put(event.target.value, document)}
                    >
                      <option value="" disabled>
                        {t("MessageCategoryChoose")}
                      </option>
                      {categories.map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.name}
                        </option>
                      ))}
                      <option value={NEW_CATEGORY}>{t("MessageCategoryNewOption")}</option>
                    </select>
                  </span>
                )}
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
                  onClick={() => setPictured(id)}
                >
                  <i className={`fa ${lost ? "fa-exclamation-triangle" : "fa-image"}`} />
                </button>
                {!category && (
                  <button
                    type="button"
                    className="message-tool"
                    title={tt("message_history_pin")}
                    aria-label={tl("message_history_pin")}
                    aria-pressed={pinned}
                    onClick={() => toggleMessagePin(entry)}
                  >
                    <i className={`fa ${pinned ? "fa-star" : "fa-star-o"}`} />
                  </button>
                )}
                <button
                  type="button"
                  className="message-tool"
                  data-tutorial-id={category ? "message-category-remove" : undefined}
                  title={tt(category ? "message_category_remove" : "message_history_remove")}
                  aria-label={tl(category ? "message_category_remove" : "message_history_remove")}
                  onClick={() => {
                    if (!category) forgetMessage(entry);
                    else
                      store(() =>
                        changeMessageCategory(category.id, (current) =>
                          withEntries(
                            current,
                            current.entries.filter((item) => item.id !== id)
                          )
                        )
                      );
                  }}
                >
                  <i className="fa fa-times" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {category && edited && (
        <div className="message-category-add">
          <button
            type="button"
            className="message-button"
            data-tutorial-id="message-category-add"
            onClick={() => store(() => addToMessageCategory(category.id, edited))}
          >
            <i className="fa fa-plus" />
            {t("MessageCategoryAddEdited")}
          </button>
        </div>
      )}
      {naming && (
        <MessageCategoryDialog
          name={naming.edit ? category?.name : undefined}
          onClose={() => setNaming(null)}
          onSave={(name) => {
            const saved = store(() => {
              if (naming.edit && category) changeMessageCategory(category.id, (current) => (current.name === name ? current : { ...current, name }));
              else {
                const added = addMessageCategory(name, naming.first && [naming.first]);
                // A message put away from the list leaves the user there
                if (naming.first) rememberFilledCategory(added.id);
                else showCategory(added.id);
              }
            });
            if (saved) setNaming(null);
          }}
          onDelete={
            naming.edit && category
              ? () =>
                  showConfirm(
                    t("MessageCategoryDelete"),
                    t("MessageCategoryDeleteConfirm")
                      .replace("{name}", () => category.name)
                      .replace("{count}", String(category.entries.length)),
                    () => {
                      if (!store(() => deleteMessageCategory(category.id))) return;
                      setNaming(null);
                      showCategory("");
                    }
                  )
              : undefined
          }
        />
      )}
    </>
  );
};
