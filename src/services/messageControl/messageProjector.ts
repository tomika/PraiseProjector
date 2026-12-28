import type { MessageDivision, MessageDocument } from "../../../common/message-document";
import type { MessageReferenceMode } from "../../../common/message-reference";
import {
  compactMessageState,
  describeMessage,
  messagePartTexts,
  messageView,
  type MessageControlState,
  type MessageView,
  type ShownMessage,
} from "../../../common/message-control";

/**
 * Where the panel that projects the message (`PreviewPanel`) and those who control it from outside
 * meet: the following devices and the embedded client view. It is small on purpose, since the
 * standalone client view loads it too; the answers themselves are in `host.ts`.
 */

export interface MessageProjector {
  /** Projects the message as the Project button of the message editor does. */
  project(document: MessageDocument): void;
  off(): void;
  /** To the next part (as the keys do) or the one before. */
  step(by: 1 | -1): void;
  select(part: number): void;
  setOptions(options: { division?: MessageDivision; reference?: MessageReferenceMode }): void;
}

type Handler = (request: unknown) => Promise<unknown>;

let projector: MessageProjector | null = null;
let handler: Handler | null = null;
let shown: ShownMessage | null = null;
let state: MessageControlState = describeMessage(null);
let view: MessageView | null = null;
let published = "";
const listeners = new Set<(state: string) => void>();

function publish(): void {
  const next = handler && projector ? compactMessageState(state) : published;
  if (next === published) return;
  published = next;
  for (const listener of [...listeners]) listener(next);
}

export function registerMessageProjector(next: MessageProjector): () => void {
  projector = next;
  publish();
  return () => {
    if (projector === next) projector = null;
  };
}

/** The panel of the phone and of the desktop layout take turns: null for the moment between them. */
export const messageProjector = (): MessageProjector | null => projector;

export function registerMessageControlHandler(next: Handler): () => void {
  handler = next;
  publish();
  return () => {
    if (handler === next) handler = null;
  };
}

export const projectsMessages = (): boolean => !!handler;

/** Null when the request is not valid. */
export async function handleMessageControl(request: unknown): Promise<unknown> {
  return handler ? handler(request) : null;
}

/** The message on show; null: the song is. */
export function setShownMessage(next: ShownMessage | null): void {
  shown = next;
  state = describeMessage(next);
  view = next && messageView(next);
  publish();
}

export const messageState = (): MessageControlState => state;

/** The whole text of its parts; none while the song is on show. */
export const shownMessageTexts = (): MessageDocument[] => (shown ? messagePartTexts(shown) : []);

/** The value of `Display.messageState`; "" where no message can be projected (yet). */
export const publishedMessageState = (): string => published;

/** The value of `Display.messageView`. It changes together with the state. */
export const publishedMessageView = (): MessageView | null => view;

export function subscribePublishedMessageState(listener: (state: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
