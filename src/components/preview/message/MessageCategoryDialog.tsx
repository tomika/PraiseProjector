import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useBackLayer } from "../../../utils/useBackLayer";
import { categoryName, MESSAGE_CATEGORY_NAME_LENGTH } from "../../../shared/message/messageCategories";

interface MessageCategoryDialogProps {
  name: string;
  onChange: (name: string) => void;
  onSave: (name: string) => void;
  onDelete?: () => void;
  onClose: () => void;
}

/** Names a message category. */
export const MessageCategoryDialog: React.FC<MessageCategoryDialogProps> = ({ name, onChange, onSave, onDelete, onClose }) => {
  const { t } = useLocalization();
  const titleId = useId();
  const input = useRef<HTMLInputElement>(null);
  // The keys go back to where they were, or at least to the window this one was opened from
  const [opener] = useState(() => ({ element: document.activeElement, window: document.activeElement?.closest("[role='dialog']") }));
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
    return () => {
      const target = opener.element?.isConnected ? opener.element : opener.window;
      if (target instanceof HTMLElement) target.focus();
    };
  }, [opener]);
  useBackLayer(onClose);
  const next = categoryName(name);
  return createPortal(
    <div className="modal-backdrop show message-category-backdrop">
      <div
        className="modal d-block"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // The editor window around it closes with the same key
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape" && !event.nativeEvent.isComposing) onClose();
        }}
      >
        <form
          className="modal-dialog modal-dialog-centered modal-sm"
          onSubmit={(event) => {
            event.preventDefault();
            if (next) onSave(next);
          }}
        >
          <div className="modal-content">
            <div className="modal-header py-2">
              <h5 className="modal-title fs-6" id={titleId}>
                {t(onDelete ? "MessageCategoryEdit" : "MessageCategoryNew")}
              </h5>
              <button type="button" className="btn-close" aria-label={t("Close")} onClick={onClose} />
            </div>
            <div className="modal-body">
              <input
                ref={input}
                className="form-control"
                data-tutorial-id="message-category-name"
                value={name}
                maxLength={MESSAGE_CATEGORY_NAME_LENGTH}
                placeholder={t("MessageCategoryName")}
                aria-label={t("MessageCategoryName")}
                autoFocus
                onChange={(event) => onChange(event.target.value)}
              />
            </div>
            <div className="modal-footer py-2">
              {onDelete && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger me-auto"
                  data-tutorial-id="message-category-delete"
                  title={t("MessageCategoryDelete")}
                  onClick={onDelete}
                >
                  {t("Delete")}
                </button>
              )}
              <button type="button" className="btn btn-sm btn-secondary" onClick={onClose}>
                {t("Cancel")}
              </button>
              <button type="submit" className="btn btn-sm btn-primary" data-tutorial-id="message-category-save" disabled={!next}>
                {t("OK")}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
