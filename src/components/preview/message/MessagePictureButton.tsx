import React, { useRef, useState } from "react";
import type { MessageDocument } from "../../../../common/message-document";
import { messagePictures } from "../../../../common/message-pictures";
import type { PlannedPictureState } from "../../../hooks/usePlannedPictures";
import { useTooltips } from "../../../localization/TooltipContext";
import type { MessageEditorController } from "./messageEditorController";
import { MessagePicturePanel } from "./MessagePicturePanel";
import { usePopover } from "./usePopover";

interface MessagePictureButtonProps {
  editor: React.RefObject<MessageEditorController | null>;
  document: MessageDocument;
  pictures: ReadonlyMap<string, PlannedPictureState>;
  disabled: boolean;
  /** Called before the pictures are offered. */
  onOpen: () => void;
}

/** The toolbar's button for the background picture of the edited message, with the pictures under the toolbar. */
export const MessagePictureButton: React.FC<MessagePictureButtonProps> = ({ editor, document, pictures, disabled, onOpen }) => {
  const { tt, tl } = useTooltips();
  const [open, setOpen] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const close = (backToText: boolean) => {
    setOpen(false);
    if (backToText) editor.current?.focus();
  };
  usePopover(open, area, close);
  const planned = messagePictures(document);
  const lost = planned.some(({ reference }) => {
    const state = pictures.get(reference);
    return !!state && !state.picture;
  });

  return (
    <div ref={area}>
      <button
        type="button"
        className="message-tool"
        data-tutorial-id="message-picture"
        title={tt("message_picture")}
        aria-label={tl("message_picture")}
        aria-haspopup="true"
        aria-expanded={open}
        aria-pressed={planned.length > 0}
        disabled={disabled}
        // The text keeps the focus and its selection
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (open) return close(true);
          onOpen();
          setOpen(true);
        }}
      >
        <i className={`fa ${lost ? "fa-exclamation-triangle" : "fa-image"}`} />
      </button>
      {open && (
        <div className="message-picture-popup">
          <MessagePicturePanel
            document={document}
            onSet={(picture) => {
              editor.current?.setPicture(picture);
              close(true);
            }}
          />
        </div>
      )}
    </div>
  );
};
