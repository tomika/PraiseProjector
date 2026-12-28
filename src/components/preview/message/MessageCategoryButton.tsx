import React, { useEffect, useState, useSyncExternalStore } from "react";
import type { MessageDocument } from "../../../../common/message-document";
import { useMessageBox } from "../../../contexts/MessageBoxContext";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips } from "../../../localization/TooltipContext";
import {
  addMessageCategory,
  addToMessageCategory,
  categoryToFill,
  messageCategories,
  rememberFilledCategory,
  subscribeMessageCategories,
} from "../../../shared/message/messageCategories";
import { openSelectByKeys } from "../../../utils/selectKeys";
import { MessageCategoryDialog } from "./MessageCategoryDialog";

const NEW_CATEGORY = "+";
/** How long the button says that the message has been added (ms). */
const ADDED_SHOWN = 1800;

/** Puts a message into the category chosen last; the list at its end puts it into another one. */
export const MessageCategoryButton: React.FC<{ document: MessageDocument }> = ({ document }) => {
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  const { showMessage } = useMessageBox();
  const categories = useSyncExternalStore(subscribeMessageCategories, messageCategories);
  const [chosen, setChosen] = useState<string | null>(null);
  const target = categories.find(({ id }) => id === chosen) ?? categoryToFill(categories);
  const [naming, setNaming] = useState(false);
  const [added, setAdded] = useState<{ document: MessageDocument } | null>(null);
  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(null), ADDED_SHOWN);
    return () => window.clearTimeout(timer);
  }, [added]);

  const add = (put: () => string) => {
    try {
      const id = put();
      rememberFilledCategory(id);
      setChosen(id);
      setAdded({ document });
      setNaming(false);
    } catch (error) {
      console.error("Message", "Category not saved", error);
      showMessage(t("MessageCategory"), t("MessageCategoryFailed"));
    }
  };
  const addTo = (id: string) => {
    if (id === NEW_CATEGORY) setNaming(true);
    else
      add(() => {
        addToMessageCategory(id, document);
        return id;
      });
  };
  // Another passage chosen meanwhile has not been added
  const isAdded = added?.document === document;

  return (
    <span className="message-category-split">
      <button
        type="button"
        className="message-button"
        data-tutorial-id="message-category-fill"
        data-added={isAdded || undefined}
        title={tt("message_category_fill")}
        // A double click is meant once
        onClick={() => !isAdded && addTo(target?.id ?? NEW_CATEGORY)}
      >
        <i className={`fa ${isAdded ? "fa-check" : "fa-folder-o"}`} />
        <span aria-live="polite">
          {target ? t(isAdded ? "MessageCategoryAdded" : "MessageCategoryAddTo").replace("{name}", () => target.name) : t("MessageCategoryNewOption")}
        </span>
      </button>
      <span className="message-button message-category-split-list">
        <i className="fa fa-caret-down" />
        <select
          data-tutorial-id="message-category-fill-other"
          title={tt("message_category_fill_other")}
          aria-label={tl("message_category_fill_other")}
          value=""
          onKeyDown={openSelectByKeys}
          onChange={(event) => addTo(event.target.value)}
        >
          <option value="" disabled>
            {t("MessageCategoryChoose")}
          </option>
          {categories.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
          <option value={NEW_CATEGORY}>{t("MessageCategoryNewOption")}</option>
        </select>
      </span>
      {naming && <MessageCategoryDialog onClose={() => setNaming(false)} onSave={(name) => add(() => addMessageCategory(name, [document]).id)} />}
    </span>
  );
};
