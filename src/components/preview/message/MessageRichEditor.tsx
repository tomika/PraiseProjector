import React, { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { MessageDocument } from "../../../../common/message-document";
import { MessageEditorController, type MessageEditorState } from "./messageEditorController";
import "../../../shared/message/MessageEditor.css";

interface MessageRichEditorProps {
  value: MessageDocument;
  onChange: (document: MessageDocument) => void;
  onState?: (state: MessageEditorState) => void;
  onFocus?: (element: HTMLElement) => void;
  onBlur?: () => void;
  /** A colour of the text as this editor shows it (kept readable on its background). */
  shownColour: (colour: string) => string;
  label: string;
  placeholder: string;
  className?: string;
  style?: React.CSSProperties;
  autoFocus?: boolean;
  tutorialId?: string;
}

/** The editable text itself; its toolbar, if any, works through the controller of the ref. */
export const MessageRichEditor = React.forwardRef<MessageEditorController | null, MessageRichEditorProps>(function MessageRichEditor(
  { value, onChange, onState, onFocus, onBlur, shownColour, label, placeholder, className, style, autoFocus, tutorialId },
  ref
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [controller, setController] = useState<MessageEditorController | null>(null);
  const [empty, setEmpty] = useState(false);
  // What the editor starts with; later values reach it through setDocument
  const initial = useRef({ value, shownColour, autoFocus });

  useLayoutEffect(() => {
    if (!rootRef.current) return;
    const created = new MessageEditorController(rootRef.current, initial.current.value, initial.current.shownColour);
    const detach = created.attach();
    setController(created);
    return detach;
  }, []);

  useImperativeHandle(ref, () => controller as MessageEditorController, [controller]);

  useLayoutEffect(() => {
    if (!controller) return;
    controller.listen(onChange, (state) => {
      setEmpty(state.empty);
      onState?.(state);
    });
  }, [controller, onChange, onState]);

  useLayoutEffect(() => controller?.setDocument(value), [controller, value]);
  useLayoutEffect(() => controller?.setShownColour(shownColour), [controller, shownColour]);

  useEffect(() => {
    if (!controller) return;
    if (initial.current.autoFocus) controller.focus(true);
    else controller.report();
  }, [controller]);

  return (
    <div
      ref={rootRef}
      className={`message-rich-editor${empty ? " message-rich-editor-empty" : ""}${className ? ` ${className}` : ""}`}
      style={style}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      data-placeholder={placeholder}
      data-tutorial-id={tutorialId}
      onFocus={(event) => onFocus?.(event.currentTarget)}
      onBlur={onBlur}
    />
  );
});
