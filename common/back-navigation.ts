/**
 * What the Back button of Android closes: every window, menu and panel that is open says how it is
 * closed, and Back closes the one on top. The native side asks through `window.__ppBack`
 * (MainActivity.kt) and leaves the app only when nothing is open.
 */
interface BackLayer {
  /** The higher level is on top, and in a level the one opened later. */
  level: number;
  order: number;
  close: () => void;
}

/** Above every window: the tutorial, and the questions over it as well. */
export const BACK_LEVEL_TUTORIAL = 1;
export const BACK_LEVEL_MESSAGE_BOX = 2;

const layers = new Set<BackLayer>();
let lastOrder = 0;

/** A later number stands above the earlier ones. */
export const nextBackOrder = (): number => ++lastOrder;

export function addBackLayer(close: () => void, level = 0, order = nextBackOrder()): () => void {
  const layer = { level, order, close };
  layers.add(layer);
  return () => void layers.delete(layer);
}

/** Closes what is on top; false when nothing is open. */
export function goBack(): boolean {
  const [top] = [...layers].sort((a, b) => b.level - a.level || b.order - a.order);
  top?.close();
  return !!top;
}
