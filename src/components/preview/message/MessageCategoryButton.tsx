import React, { useEffect, useState, useSyncExternalStore } from "react";
import type { MessageDocument } from "../../../../common/message-document";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips } from "../../../localization/TooltipContext";
import {
  addToMessageCategory,
  categoryToFill,
  messageCategories,
  rememberFilledCategory,
  subscribeMessageCategories,
} from "../../../shared/message/messageCategories";
import { MenuButton } from "../../ContextMenu/MenuButton";
import { useStoreCategories } from "./useStoreCategories";

const NEW_CATEGORY = "+";
/** How long the button says that the message has been added (ms). */
const ADDED_SHOWN = 1800;

/** Asks for the name of a new category that starts with this message. */
export type NameNewCategory = (first: MessageDocument, onNamed?: () => void) => void;

interface MessageCategoryButtonProps {
  document: MessageDocument;
  onNewCategory: NameNewCategory;
}

const targetCategory = () => categoryToFill(messageCategories());

/** Puts a message into the category chosen last; the list at its end puts it into another one. */
export const MessageCategoryButton: React.FC<MessageCategoryButtonProps> = ({ document, onNewCategory }) => {
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  const store = useStoreCategories();
  const categories = useSyncExternalStore(subscribeMessageCategories, messageCategories);
  const target = useSyncExternalStore(subscribeMessageCategories, targetCategory);
  const [added, setAdded] = useState<{ document: MessageDocument } | null>(null);
  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(null), ADDED_SHOWN);
    return () => window.clearTimeout(timer);
  }, [added]);

  const addTo = (id: string) => {
    if (id === NEW_CATEGORY) onNewCategory(document, () => setAdded({ document }));
    else if (store(() => addToMessageCategory(id, document))) {
      rememberFilledCategory(id);
      setAdded({ document });
    }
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
      <MenuButton
        className="message-button message-category-split-list"
        data-tutorial-id="message-category-fill-other"
        title={tt("message_category_fill_other")}
        aria-label={tl("message_category_fill_other")}
        heading={t("MessageCategoryChoose")}
        items={[
          ...categories.map(({ id, name }) => ({ value: id, label: name })),
          { value: NEW_CATEGORY, label: t("MessageCategoryNewOption"), separated: categories.length > 0 },
        ]}
        onSelect={addTo}
      >
        <i className="fa fa-caret-down" />
      </MenuButton>
    </span>
  );
};
