/** The computed root size last read for each document, with the inline size it was read at. */
const computedAtInline = new WeakMap<Document, { readonly inline: string; readonly size: number }>();
/** Documents whose visibility changes already drop their cached size. */
const watchedDocuments = new WeakSet<Document>();

function computedRootFontSizePx(doc: Document): number | null {
  const size = parseFloat(doc.defaultView?.getComputedStyle(doc.documentElement).fontSize ?? "");
  return Number.isFinite(size) && size > 0 ? size : null;
}

/**
 * The document's root font size in px: the size `<html>` computes to.
 *
 * The app sets it as an inline px size on `<html>` (the responsive font size
 * hook, the client-view boot), but the root can compute to more than that: a
 * text zoom multiplies every font size, e.g. Android's WebView following the
 * system font scale, or Chrome for Android's text scaling. Only
 * `getComputedStyle(<html>)` tells, and it first recalculates the style of every
 * dirty element in the document: on a song switch that was the whole page,
 * several times over. So the computed size is read once per inline size and
 * kept with it, which keeps the text zoom between the two. The page being hidden
 * or shown drops it: the zoom is changed in the browser's or the system's
 * settings meanwhile. A root without an inline px size is computed every time.
 */
export function rootFontSizePx(doc: Document | undefined = typeof document === "undefined" ? undefined : document): number {
  if (!doc) return 16;
  const inline = doc.documentElement.style.fontSize;
  const inlineSize = inline.endsWith("px") ? parseFloat(inline) : Number.NaN;
  if (!(Number.isFinite(inlineSize) && inlineSize > 0)) return computedRootFontSizePx(doc) ?? 16;

  const cached = computedAtInline.get(doc);
  if (cached?.inline === inline) return cached.size;
  const size = computedRootFontSizePx(doc);
  // No computed style (no window): the inline size is all there is.
  if (size === null) return inlineSize;
  computedAtInline.set(doc, { inline, size });
  if (!watchedDocuments.has(doc)) {
    watchedDocuments.add(doc);
    doc.addEventListener("visibilitychange", () => computedAtInline.delete(doc));
  }
  return size;
}
