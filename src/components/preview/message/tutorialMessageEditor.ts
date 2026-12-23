import type { MessageEditorPane } from "./MessageEditorDialog";

/**
 * The message editor window as the tutorial shows it: the Message tab renders it while a pane is
 * wanted here. Nothing can be saved from it, it only goes away again.
 */

let wanted: MessageEditorPane | null = null;
const listeners = new Set<() => void>();

function want(pane: MessageEditorPane | null): void {
  if (pane === wanted) return;
  wanted = pane;
  listeners.forEach((listener) => listener());
}

/** Shows the window; the returned function closes it. */
export function openTutorialMessageEditor(): () => void {
  want("text");
  return () => want(null);
}

/** Turns the shown window to a pane. */
export function showTutorialMessagePane(pane: MessageEditorPane): void {
  if (wanted) want(pane);
}

export const tutorialMessagePane = (): MessageEditorPane | null => wanted;

export function subscribeTutorialMessagePane(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
