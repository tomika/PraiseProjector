/**
 * Resolve a requested metadata alignment without allowing centred overflow to
 * hide the beginning of the value.
 */
export function safeMetaAlignment(requested: string, contentWidth: number, availableWidth: number) {
  return requested === "center" && contentWidth > Math.max(0, availableWidth) ? "left" : requested;
}

/**
 * How far a title row as wide as the viewport is shifted beside a song that stands at the viewport's
 * left edge (while it is edited): over the song's middle, but never so far that its beginning is cut.
 */
export function pinnedTitleShift(align: string, contentWidth: number, availableWidth: number, shift: number) {
  const room = Math.max(0, availableWidth - contentWidth);
  const start = align === "center" ? room / 2 : align === "right" ? room : 0;
  return Math.min(shift, start);
}
