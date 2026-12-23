import React, { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { formattedMessage, isFormattedMessage, messageText, plainMessage, type MessageDocument } from "../../../../common/message-document";
import { readableTextColour } from "../../../../chordpro/text-colour";
import { useTheme } from "../../../contexts/ThemeContext";
import { useSettings } from "../../../hooks/useSettings";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips, type TooltipKey } from "../../../localization/TooltipContext";
import { MessageEditorDialog, type MessageEditorPane } from "./MessageEditorDialog";
import { keepMessageEditorSession, messageEditorSession, type MessageEditorSession } from "./messageEditorSession";
import { rememberMessage } from "./messageHistory";
import { MessageRichEditor } from "./MessageRichEditor";
import { subscribeTutorialMessagePane, tutorialMessagePane } from "./tutorialMessageEditor";

interface MessageTabProps {
  onFocus: (element: HTMLElement) => void;
  countParts: (document: MessageDocument) => number;
  /** The window was closed with a new message, which may have to be projected at once. */
  onSaved: (project: boolean) => void;
}

const OPENERS: readonly { pane: MessageEditorPane; icon: string; tooltip: TooltipKey; tutorialId: string }[] = [
  { pane: "text", icon: "fa-expand", tooltip: "message_expand", tutorialId: "message-expand" },
  { pane: "bible", icon: "fa-book", tooltip: "message_bible", tutorialId: "message-bible" },
  { pane: "history", icon: "fa-history", tooltip: "message_history", tutorialId: "message-history" },
];

/** The Message tab: the text itself, and buttons that open it in a larger window with formatting, Bible and history. */
export const MessageTab: React.FC<MessageTabProps> = ({ onFocus, countParts, onSaved }) => {
  const { settings, updateSettingWithAutoSave } = useSettings();
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  const { theme } = useTheme();
  const [session, setSession] = useState(messageEditorSession);
  const changeSession = (next: MessageEditorSession | null) => {
    keepMessageEditorSession(next);
    setSession(next);
  };
  const tutorialPane = useSyncExternalStore(subscribeTutorialMessagePane, tutorialMessagePane);
  const shown = session?.pane ?? tutorialPane;
  const message = settings?.message ?? "";
  const stored = settings?.messageDocument;
  const document = useMemo(() => formattedMessage(message, stored) ?? plainMessage(message), [message, stored]);

  const save = useCallback(
    (next: MessageDocument) => {
      const formatting = isFormattedMessage(next) ? next : undefined;
      if (formatting || stored) updateSettingWithAutoSave("messageDocument", formatting);
      updateSettingWithAutoSave("message", messageText(next));
    },
    [stored, updateSettingWithAutoSave]
  );
  const shownColour = useCallback(
    (colour: string) => readableTextColour(colour, theme === "dark" ? "#212529" : "#ffffff", theme === "dark", 4.5) ?? colour,
    [theme]
  );
  const remember = (used: MessageDocument) => rememberMessage(messageText(used), isFormattedMessage(used) ? used : undefined);

  return (
    <div className="tab-pane-content message-tab">
      <MessageRichEditor
        value={document}
        onChange={save}
        onFocus={onFocus}
        onBlur={() => remember(document)}
        shownColour={shownColour}
        label={t("Message")}
        placeholder={t("EnterMessagePlaceholder")}
        className={`form-control message-textarea${settings?.messageReference === "off" ? " message-references-off" : ""}`}
        tutorialId="message-text"
      />
      <div className="message-openers">
        {OPENERS.map(({ pane, icon, tooltip, tutorialId }) => (
          <button
            key={pane}
            type="button"
            data-tutorial-id={tutorialId}
            title={tt(tooltip)}
            aria-label={tl(tooltip)}
            onClick={() => changeSession({ pane })}
          >
            <i className={`fa ${icon}`} />
          </button>
        ))}
      </div>
      {shown && (
        <MessageEditorDialog
          value={document}
          settings={settings}
          initialPane={shown}
          resumed={session?.text}
          onProgress={session ? keepMessageEditorSession : undefined}
          tutorialPane={tutorialPane}
          countParts={countParts}
          division={settings?.messageDivision ?? "auto"}
          onDivisionChange={(division) => updateSettingWithAutoSave("messageDivision", division)}
          reference={settings?.messageReference ?? "whole"}
          onReferenceChange={(mode) => updateSettingWithAutoSave("messageReference", mode)}
          onSave={(next, project) => {
            // The message replaced now can be found among the earlier ones
            remember(document);
            remember(next);
            save(next);
            onSaved(project);
          }}
          onClose={() => changeSession(null)}
        />
      )}
    </div>
  );
};
