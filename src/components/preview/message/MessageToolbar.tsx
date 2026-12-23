import React, { useEffect, useRef, useState } from "react";
import { MESSAGE_SIZES, type MessageAlign } from "../../../../common/message-document";
import { textColourPalette } from "../../../../chordpro/text-colour";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips, type TooltipKey } from "../../../localization/TooltipContext";
import type { MessageEditorController, MessageEditorState } from "./messageEditorController";

interface MessageToolbarProps {
  editor: React.RefObject<MessageEditorController | null>;
  state: MessageEditorState;
  shownColour: (colour: string) => string;
}

const ALIGNMENTS: readonly { align: MessageAlign; tooltip: TooltipKey }[] = [
  { align: "left", tooltip: "format_align_left" },
  { align: "center", tooltip: "format_align_center" },
  { align: "right", tooltip: "format_align_right" },
];
/** A custom colour starts from here. */
const DEFAULT_COLOUR = "#ffd700";

export const MessageToolbar: React.FC<MessageToolbarProps> = ({ editor, state, shownColour }) => {
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  const [coloursOpen, setColoursOpen] = useState(false);
  const coloursRef = useRef<HTMLDivElement>(null);
  const { marks } = state;

  useEffect(() => {
    if (!coloursOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!coloursRef.current?.contains(event.target as Node)) setColoursOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    return () => document.removeEventListener("pointerdown", closeOutside, true);
  }, [coloursOpen]);

  const tool = (tooltip: TooltipKey, icon: string, run: () => void, options: { active?: boolean; disabled?: boolean } = {}) => (
    <button
      type="button"
      className="message-tool"
      title={tt(tooltip)}
      aria-label={tl(tooltip)}
      aria-pressed={options.active}
      disabled={options.disabled}
      // The text keeps the focus and its selection
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        run();
        editor.current?.focus();
      }}
    >
      <i className={`fa ${icon}`} />
    </button>
  );
  const toggle = (mark: "bold" | "italic" | "underline" | "superscript", tooltip: TooltipKey) =>
    tool(tooltip, `fa-${mark}`, () => editor.current?.toggle(mark), { active: !!marks[mark] });
  const setColour = (colour: string | null) => {
    editor.current?.applyMarks({ colour }, "colour");
    setColoursOpen(false);
    editor.current?.focus();
  };

  return (
    <div className="message-toolbar" role="toolbar" aria-label={t("MessageEditorToolbar")} data-tutorial-id="message-editor-toolbar">
      <div className="message-tool-group">
        {tool("message_undo", "fa-undo", () => editor.current?.undo(), { disabled: !state.canUndo })}
        {tool("message_redo", "fa-repeat", () => editor.current?.redo(), { disabled: !state.canRedo })}
      </div>
      <div className="message-tool-group">
        {toggle("bold", "format_bold")}
        {toggle("italic", "format_italic")}
        {toggle("underline", "format_underline")}
        {toggle("superscript", "message_superscript")}
      </div>
      <div className="message-tool-group">
        <select
          className="message-tool message-tool-select"
          title={tt("message_size")}
          aria-label={tl("message_size")}
          value={marks.size ?? 1}
          onChange={(event) => {
            const size = Number(event.target.value);
            editor.current?.applyMarks({ size: size === 1 ? null : size }, "size");
            editor.current?.focus();
          }}
        >
          {MESSAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {Math.round(size * 100)}%
            </option>
          ))}
        </select>
        <div
          className="message-tool-colour"
          ref={coloursRef}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !coloursOpen) return;
            event.stopPropagation();
            setColoursOpen(false);
            editor.current?.focus();
          }}
        >
          <button
            type="button"
            className="message-tool"
            title={tt("message_text_color")}
            aria-label={tl("message_text_color")}
            aria-haspopup="true"
            aria-expanded={coloursOpen}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setColoursOpen((open) => !open)}
          >
            <i className="fa fa-font" />
            <span className="message-tool-colour-bar" style={{ backgroundColor: marks.colour ? shownColour(marks.colour) : "currentColor" }} />
          </button>
          {coloursOpen && (
            <div className="message-colours" onMouseDown={(event) => event.target instanceof HTMLInputElement || event.preventDefault()}>
              <button
                type="button"
                className="message-colour message-colour-none"
                title={tt("message_text_color_remove")}
                aria-label={tl("message_text_color_remove")}
                aria-pressed={!marks.colour}
                onClick={() => setColour(null)}
              >
                <i className="fa fa-times" />
              </button>
              {Object.entries(textColourPalette).map(([name, colour]) => (
                <button
                  key={name}
                  type="button"
                  className="message-colour"
                  style={{ backgroundColor: colour }}
                  aria-label={colour}
                  aria-pressed={marks.colour === colour}
                  onClick={() => setColour(colour)}
                />
              ))}
              <label className="message-colour message-colour-custom" title={tt("message_text_color_custom")}>
                <input
                  type="color"
                  aria-label={tl("message_text_color_custom")}
                  value={marks.colour ?? DEFAULT_COLOUR}
                  onChange={(event) => editor.current?.applyMarks({ colour: event.target.value.toLowerCase() }, "colour")}
                />
              </label>
            </div>
          )}
        </div>
      </div>
      <div className="message-tool-group">
        {ALIGNMENTS.map(({ align, tooltip }) => (
          <React.Fragment key={align}>
            {tool(tooltip, `fa-align-${align}`, () => editor.current?.style({ align: state.align === align ? undefined : align }), {
              active: state.align === align,
            })}
          </React.Fragment>
        ))}
      </div>
      <div className="message-tool-group">
        {tool("message_repeat", "fa-thumb-tack", () => editor.current?.style({ repeat: state.repeat ? undefined : true }), { active: state.repeat })}
        {tool("message_clear_formatting", "fa-eraser", () => editor.current?.clearFormatting())}
      </div>
    </div>
  );
};
