import React from "react";
import type { MessageDocument } from "../../../../common/message-document";
import { useMessageBox } from "../../../contexts/MessageBoxContext";
import { useLocalization } from "../../../localization/LocalizationContext";
import {
  addMessageCategory,
  changeMessageCategory,
  deleteMessageCategory,
  messageCategories,
  rememberFilledCategory,
  rememberShownCategory,
} from "../../../shared/message/messageCategories";
import { MessageCategoryDialog } from "./MessageCategoryDialog";
import { useStoreCategories } from "./useStoreCategories";

/** The open name window of a category. */
export interface CategoryNaming {
  /** The category being renamed; missing for a new one. */
  id?: string;
  /** The message a new category starts with. */
  first?: MessageDocument;
  /** The name as typed so far. */
  name: string;
}

interface MessageCategoryNamingProps {
  naming: CategoryNaming;
  onChange: (naming: CategoryNaming | null) => void;
  /** The category has its name. */
  onNamed: () => void;
}

/** Creates, renames or deletes a category. It belongs to the editor window, which keeps it when it is built anew. */
export const MessageCategoryNaming: React.FC<MessageCategoryNamingProps> = ({ naming, onChange, onNamed }) => {
  const { t } = useLocalization();
  const { showConfirm } = useMessageBox();
  const store = useStoreCategories();
  const { id, first } = naming;
  const category = messageCategories().find((known) => known.id === id);
  const save = (name: string) => {
    const saved = store(() => {
      if (id) changeMessageCategory(id, (current) => (current.name === name ? current : { ...current, name }));
      else {
        const added = addMessageCategory(name, first && [first]);
        // A message put away leaves the user where they are
        (first ? rememberFilledCategory : rememberShownCategory)(added.id);
      }
    });
    if (!saved) return;
    onChange(null);
    onNamed();
  };
  const remove = (id: string, name: string, count: number) =>
    showConfirm(
      t("MessageCategoryDelete"),
      t("MessageCategoryDeleteConfirm")
        .replace("{name}", () => name)
        .replace("{count}", String(count)),
      () => {
        if (!store(() => deleteMessageCategory(id))) return;
        rememberShownCategory("");
        onChange(null);
      }
    );
  return (
    <MessageCategoryDialog
      name={naming.name}
      onChange={(name) => onChange({ ...naming, name })}
      onClose={() => onChange(null)}
      onSave={save}
      onDelete={category && (() => remove(category.id, category.name, category.entries.length))}
    />
  );
};
