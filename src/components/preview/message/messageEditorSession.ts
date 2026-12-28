import type { MessageDocument } from "../../../../common/message-document";
import type { CategoryNaming } from "./MessageCategoryNaming";
import type { MessageEditorPane } from "./MessageEditorDialog";
import type { CategoryEntryPlace } from "./MessageHistoryPanel";

/**
 * The open message editor window. It is kept outside the component, since turning a phone or tablet
 * may change the app's layout, which builds the whole preview panel anew: the window comes back then
 * with the text as it was being edited.
 */
export interface MessageEditorSession {
  pane: MessageEditorPane;
  /** Missing until the window has shown a text. */
  text?: { draft: MessageDocument; baseline: MessageDocument; place: CategoryEntryPlace | null; naming: CategoryNaming | null };
}

let session: MessageEditorSession | null = null;

export const messageEditorSession = (): MessageEditorSession | null => session;

export function keepMessageEditorSession(next: MessageEditorSession | null): void {
  session = next;
}
