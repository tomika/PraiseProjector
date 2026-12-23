import React, { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { messageText, sameMessage, type MessageDivision, type MessageDocument } from "../../../../common/message-document";
import { messagePictures } from "../../../../common/message-pictures";
import { referenceModes, type MessageReferenceMode } from "../../../../common/message-reference";
import { cssFontFamily } from "../../../../common/system-fonts";
import { readableTextColour } from "../../../../chordpro/text-colour";
import { usePlannedPictures } from "../../../hooks/usePlannedPictures";
import { openPictureTransfer } from "../../../services/pictureTransferBridge";
import { useMessageBox } from "../../../contexts/MessageBoxContext";
import { useLocalization, type StringKey } from "../../../localization/LocalizationContext";
import { useTooltips } from "../../../localization/TooltipContext";
import type { Settings } from "../../../types";
import { BiblePanel, type PassageOffer } from "./BiblePanel";
import type { MessageEditorController, MessageEditorState } from "./messageEditorController";
import type { MessageEditorSession } from "./messageEditorSession";
import { MessageDivisionSwitch } from "./MessageDivisionSwitch";
import { MessageEditorWindow } from "./MessageEditorWindow";
import { MessageHistoryPanel } from "./MessageHistoryPanel";
import { MessagePictureButton } from "./MessagePictureButton";
import { MessageReferenceSelect } from "./MessageReferenceControls";
import { MessageRichEditor } from "./MessageRichEditor";
import { MessageToolbar } from "./MessageToolbar";

export type MessageEditorPane = "text" | "bible" | "history";

interface MessageEditorDialogProps {
  value: MessageDocument;
  settings: Settings | null;
  /** What the window was opened for. */
  initialPane: MessageEditorPane;
  /** The text being edited when the window had to be built anew. */
  resumed?: MessageEditorSession["text"];
  /** What is needed to go on in a window built anew. */
  onProgress?: (session: MessageEditorSession) => void;
  /** The pane the tutorial is explaining, which keeps the focus itself. */
  tutorialPane: MessageEditorPane | null;
  /** How many pictures a message takes. */
  countParts: (document: MessageDocument) => number;
  division: MessageDivision;
  onDivisionChange: (division: MessageDivision) => void;
  reference: MessageReferenceMode;
  onReferenceChange: (mode: MessageReferenceMode) => void;
  /** The projection changes only with this, not while the text is being edited. */
  onSave: (document: MessageDocument, project: boolean) => void;
  onClose: () => void;
}

const PANES: readonly { pane: MessageEditorPane; icon: string; label: StringKey }[] = [
  { pane: "text", icon: "fa-pencil", label: "MessagePaneText" },
  { pane: "bible", icon: "fa-book", label: "MessagePaneBible" },
  { pane: "history", icon: "fa-history", label: "MessagePaneHistory" },
];
const NO_STATE: MessageEditorState = { marks: {}, align: undefined, repeat: false, canUndo: false, canRedo: false, empty: false };

/**
 * The large message editor: Bible and earlier messages at the side, the text beside them. In a
 * narrow window one of the three is shown at a time.
 */
export const MessageEditorDialog: React.FC<MessageEditorDialogProps> = ({
  value,
  settings,
  initialPane,
  resumed,
  onProgress,
  tutorialPane,
  countParts,
  division,
  onDivisionChange,
  reference,
  onReferenceChange,
  onSave,
  onClose,
}) => {
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  const { showConfirm } = useMessageBox();
  const titleId = useId();
  const editor = useRef<MessageEditorController | null>(null);
  const modal = useRef<HTMLDivElement>(null);
  // The keys (Escape) have to reach the window also where no field of it takes the focus
  const focusAtOpening = useRef(!tutorialPane);
  useEffect(() => {
    if (focusAtOpening.current && !modal.current?.contains(document.activeElement)) modal.current?.focus();
  }, []);
  const [draft, setDraft] = useState(resumed?.draft ?? value);
  const [state, setState] = useState(NO_STATE);
  const [pane, setPane] = useState(initialPane);
  /** What stands beside the text on a wide screen. */
  const [side, setSide] = useState<Exclude<MessageEditorPane, "text">>(initialPane === "history" ? "history" : "bible");

  const background = settings?.backgroundColor || "#000000";
  const contrast = settings?.textColourContrast;
  const shownColour = useCallback((colour: string) => readableTextColour(colour, background, false, contrast) ?? colour, [background, contrast]);
  // The text as it was last put here whole. While nobody has changed it, a passage selected in the
  // Bible is what the user means, also without having pressed its button.
  const [baseline, setBaseline] = useState(resumed?.baseline ?? value);
  useEffect(() => onProgress?.({ pane, text: { draft, baseline } }), [onProgress, pane, draft, baseline]);
  const [offer, setOffer] = useState<PassageOffer | null>(null);
  const passage = offer && sameMessage(draft, baseline) && !sameMessage(draft, offer.document) ? offer : null;
  const result = passage?.document ?? draft;
  const counted = useDeferredValue(result);
  const allowedReferences = useMemo(() => referenceModes(result), [result]);
  const pictures = usePlannedPictures(
    messagePictures(draft).map(({ reference }) => reference),
    true
  );
  // The text is edited on the picture it will be projected with
  const picture = state.marks.picture && pictures.get(state.marks.picture.reference)?.picture;
  const parts = useMemo(() => countParts(counted), [countParts, counted]);

  const showPane = (next: MessageEditorPane) => {
    setPane(next);
    if (next !== "text") setSide(next);
  };
  const [followedPane, setFollowedPane] = useState(tutorialPane);
  if (tutorialPane !== followedPane) {
    setFollowedPane(tutorialPane);
    if (tutorialPane) showPane(tutorialPane);
  }
  const close = () => {
    if (sameMessage(draft, value)) onClose();
    else showConfirm(t("UnsavedChanges"), t("AskDiscardChanges"), onClose);
  };
  const save = (project: boolean) => {
    onSave(result, project);
    onClose();
  };
  const replace = (document: MessageDocument) => {
    editor.current?.replaceAll(document);
    setBaseline(document);
    setPane("text");
  };

  return createPortal(
    <div className="modal-backdrop show message-editor-backdrop">
      <div
        className="modal d-block"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={modal}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          close();
        }}
      >
        <MessageEditorWindow titleId={titleId} title={t("MessageEditorTitle")} onClose={close}>
          <div className="message-editor-layout" data-pane={pane}>
            <div className="message-panes" role="tablist">
              {PANES.map(({ pane: target, icon, label }) => (
                <button
                  key={target}
                  type="button"
                  role="tab"
                  data-pane={target}
                  data-tutorial-id={`message-pane-${target}`}
                  data-beside={side === target || undefined}
                  aria-selected={pane === target || side === target}
                  onClick={() => showPane(target)}
                >
                  <i className={`fa ${icon}`} />
                  {t(label)}
                </button>
              ))}
            </div>
            <div className="message-side" data-tutorial-id="message-side">
              {side === "bible" ? (
                <BiblePanel
                  autoFocus={!tutorialPane && initialPane === "bible"}
                  onInsert={(document) => {
                    editor.current?.insert(document);
                    setPane("text");
                  }}
                  onReplace={replace}
                  onOffer={setOffer}
                />
              ) : (
                <MessageHistoryPanel
                  onChoose={replace}
                  onPicture={(message, chosen) => {
                    // The message being edited is kept again when it is saved, with the picture it has here
                    if (messageText(draft).trim() === message.trim()) editor.current?.setPicture(chosen);
                  }}
                />
              )}
            </div>
            <div className="message-main">
              <MessageToolbar
                editor={editor}
                state={state}
                shownColour={shownColour}
                picture={
                  <MessagePictureButton
                    editor={editor}
                    document={draft}
                    pictures={pictures}
                    disabled={state.empty && !passage}
                    onOpen={() => {
                      // The passage selected in the Bible is what the picture will be for
                      if (passage) replace(passage.document);
                    }}
                  />
                }
              />
              <MessageRichEditor
                ref={editor}
                value={draft}
                onChange={setDraft}
                onState={setState}
                shownColour={shownColour}
                label={t("Message")}
                placeholder={t("EnterMessagePlaceholder")}
                className={`message-editor-surface${reference === "off" ? " message-references-off" : ""}`}
                style={{
                  backgroundColor: background,
                  backgroundImage: picture ? `url("${picture.dataUrl}")` : undefined,
                  color: settings?.textColor || "#FFFFFF",
                  // No other family after it: a missing font is replaced here as in the projection
                  fontFamily: cssFontFamily(settings?.displayFontName || "Arial"),
                  fontWeight: settings?.displayFontBold ? "bold" : "normal",
                  fontStyle: settings?.displayFontItalic ? "italic" : "normal",
                  textDecoration: settings?.displayFontUnderline ? "underline" : "none",
                  textAlign: settings?.displayFontAlign || "center",
                }}
                autoFocus={!tutorialPane && initialPane === "text"}
              />
            </div>
          </div>
          <div className="modal-footer message-editor-footer">
            <div className="message-parts-info">
              <MessageDivisionSwitch labels division={division} onChange={onDivisionChange} />
              {allowedReferences.length > 0 && <MessageReferenceSelect mode={reference} modes={allowedReferences} onChange={onReferenceChange} />}
              <span>
                {passage && `${t("MessageUsesPassage").replace("{reference}", passage.reference)} `}
                {(passage || !state.empty) && parts > 1 && t("MessagePartsInfo").replace("{count}", String(parts))}
              </span>
            </div>
            {side === "history" && (
              <button
                type="button"
                className="message-button message-history-transfer"
                data-tutorial-id="message-history-transfer"
                // Only one pane shows in a narrow window
                data-pane={pane}
                title={tt("message_history_transfer")}
                aria-label={tl("message_history_transfer")}
                onClick={() => void openPictureTransfer({ take: "messages" })}
              >
                <i className="fa fa-exchange" />
                <span>{t("PictureTransferButton")}</span>
              </button>
            )}
            <button type="button" className="message-button" onClick={close}>
              {t("Cancel")}
            </button>
            <button type="button" className="message-button" onClick={() => save(false)}>
              {t("OK")}
            </button>
            <button
              type="button"
              className="message-button message-button-primary"
              data-tutorial-id="message-project"
              title={tt("message_project")}
              disabled={state.empty && !passage}
              onClick={() => save(true)}
            >
              <i className="fa fa-play" />
              {t("MessageProject")}
            </button>
          </div>
        </MessageEditorWindow>
      </div>
    </div>,
    document.body
  );
};
