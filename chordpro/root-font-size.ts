/**
 * The document's root font size in px.
 *
 * The app sets it as an inline px size on `<html>` (the responsive font size
 * hook, the client-view boot), so that is what the root computes to. Reading
 * the inline style costs nothing, while `getComputedStyle(<html>)` first
 * recalculates the style of every dirty element in the document: on a song
 * switch that was the whole page, several times over. Only a root without an
 * inline px size falls back to the computed style.
 */
export function rootFontSizePx(doc: Document | undefined = typeof document === "undefined" ? undefined : document): number {
  if (!doc) return 16;
  const root = doc.documentElement;
  const inline = root.style.fontSize;
  if (inline.endsWith("px")) {
    const size = parseFloat(inline);
    if (Number.isFinite(size) && size > 0) return size;
  }
  const computed = parseFloat(doc.defaultView?.getComputedStyle(root).fontSize ?? "");
  return Number.isFinite(computed) && computed > 0 ? computed : 16;
}
