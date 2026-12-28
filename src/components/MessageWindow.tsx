import React from "react";
import { MESSAGE_DOCUMENT_BYTES_HTTP } from "../../common/message-control";
import { useTheme } from "../contexts/ThemeContext";
import { PersistedTooltipProvider } from "../localization/tooltipTexts";
import { closeMessageWindow, sendFromMessageWindow } from "../services/messageControl/messageWindowLink";
import { MessageComposer } from "../shared/message/MessageComposer";

/** The route `#/message-window`: the Android app's message window over a page served by a host. */
export const MessageWindow: React.FC = () => {
  const { theme } = useTheme();
  return (
    <PersistedTooltipProvider>
      <div className="message-ui message-window-page" data-dark={theme === "dark"}>
        <MessageComposer content="both" send={sendFromMessageWindow} maxDocumentBytes={MESSAGE_DOCUMENT_BYTES_HTTP} onClose={closeMessageWindow} />
      </div>
    </PersistedTooltipProvider>
  );
};
