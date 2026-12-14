/**
 * Splits a song's stacked occurrences into balanced columns. Pure: the caller
 * supplies each occurrence's laid-out height and where it may break.
 *
 * - A column may start at a section boundary: before an occurrence that
 *   starts a section, or after a blank line (a stanza break).
 * - With `breakAt: "line"` any line boundary may start a column too, but a
 *   section boundary is still preferred: a split inside a section is chosen
 *   only when it makes the tallest column clearly shorter ({@link LINE_BREAK_GAIN}).
 * - A blank line never starts a column, and the blank lines that end a column
 *   do not count towards its height.
 */

export interface ColumnSplitItem {
  readonly height: number;
  /** The item starts a section (a new label, instruction item, repeat or section). */
  readonly sectionStart: boolean;
  /** An empty lyric line: a stanza break, never the top of a column. */
  readonly blank: boolean;
}

export type ColumnBreak = "section" | "line";

/**
 * A split inside a section must make the tallest column at least this much
 * (a fraction of the best section-boundary split) shorter to be chosen.
 */
export const LINE_BREAK_GAIN = 0.1;

export interface ColumnSplit {
  /** Index of each column's first item; the first is always 0. */
  readonly starts: readonly number[];
  /** Height of each column, its trailing blank lines left out. */
  readonly heights: readonly number[];
}

const EPSILON = 1e-6;

interface Candidate {
  readonly height: number;
  /** Splits inside a section along the way: fewer wins between equal heights. */
  readonly inner: number;
  readonly starts: readonly number[];
}

function better(a: Candidate, b: Candidate | null) {
  if (!b) return true;
  if (a.height < b.height - EPSILON) return true;
  if (a.height > b.height + EPSILON) return false;
  if (a.inner !== b.inner) return a.inner < b.inner;
  return a.starts.length < b.starts.length;
}

/** Balanced split using only the break positions `allowed` reports (index > 0 starts a column). */
function bestSplit(items: readonly ColumnSplitItem[], count: number, allowed: (index: number) => "section" | "line" | null): Candidate {
  const n = items.length;
  const prefix = [0];
  for (const item of items) prefix.push(prefix[prefix.length - 1] + Math.max(0, item.height));
  // trimmedEnd[i]: the end of items[0..i) with its trailing blank lines dropped.
  const trimmedEnd = [0];
  for (let i = 1; i <= n; ++i) trimmedEnd.push(items[i - 1].blank ? trimmedEnd[i - 1] : i);
  const columnHeight = (start: number, end: number) => Math.max(0, prefix[Math.max(start, trimmedEnd[end])] - prefix[start]);

  // best[k][i]: items[0..i) in exactly k+1 columns, the last ending at i.
  const best: (Candidate | null)[][] = [];
  best.push(Array.from({ length: n + 1 }, (_, end) => ({ height: columnHeight(0, end), inner: 0, starts: [0] })));
  for (let k = 1; k < count; ++k) {
    const row: (Candidate | null)[] = new Array(n + 1).fill(null);
    for (let start = 1; start < n; ++start) {
      const kind = allowed(start);
      if (!kind) continue;
      const before = best[k - 1][start];
      if (!before) continue;
      for (let end = start + 1; end <= n; ++end) {
        const candidate: Candidate = {
          height: Math.max(before.height, columnHeight(start, end)),
          inner: before.inner + (kind === "line" ? 1 : 0),
          starts: [...before.starts, start],
        };
        if (better(candidate, row[end])) row[end] = candidate;
      }
    }
    best.push(row);
  }

  let result: Candidate | null = null;
  for (const row of best) {
    const candidate = row[n];
    if (candidate && better(candidate, result)) result = candidate;
  }
  return result ?? { height: columnHeight(0, n), inner: 0, starts: [0] };
}

export function planColumns(items: readonly ColumnSplitItem[], count: number, breakAt: ColumnBreak = "section"): ColumnSplit {
  const n = items.length;
  const columns = Math.max(1, Math.floor(count));
  const sectionBoundary = (index: number) => !items[index].blank && (items[index].sectionStart || items[index - 1].blank);
  const finish = (candidate: Candidate): ColumnSplit => {
    const starts = candidate.starts;
    const heights = starts.map((start, index) => {
      let end = starts[index + 1] ?? n;
      while (end > start && items[end - 1].blank) --end;
      let height = 0;
      for (let i = start; i < end; ++i) height += Math.max(0, items[i].height);
      return height;
    });
    return { starts, heights };
  };
  if (n === 0 || columns === 1) return finish({ height: 0, inner: 0, starts: [0] });

  const sections = bestSplit(items, columns, (index) => (sectionBoundary(index) ? "section" : null));
  if (breakAt !== "line") return finish(sections);
  const lines = bestSplit(items, columns, (index) => (items[index].blank ? null : sectionBoundary(index) ? "section" : "line"));
  return finish(lines.inner > 0 && lines.height >= sections.height * (1 - LINE_BREAK_GAIN) ? sections : lines);
}

/** One column of a paged split: the items `[start, end)` in column slot `slot`. */
export interface PagedColumn {
  readonly start: number;
  readonly end: number;
  /** Slot index: page `Math.floor(slot / columnsPerPage)`, position `slot % columnsPerPage` on it. */
  readonly slot: number;
  /** Height of its items, its trailing blank lines left out. */
  readonly height: number;
}

/**
 * Fills columns of fixed height one after the other, page by page, for a
 * printout: unlike {@link planColumns} the columns are not balanced, each takes
 * as much as fits. `capacity(slot)` is the height available in a column slot
 * (the first page's slots are shorter by the title and metadata).
 *
 * - A column ends at a section boundary when one is in reach; with
 *   `breakAt: "line"` it ends at the last line that fits instead, unless a
 *   section boundary keeps at least `1 - PAGED_SECTION_SLACK` of that fill.
 * - A section that would not fit a whole empty column anyway is broken at a
 *   line in both modes, so it does not leave a gap before it.
 * - An item taller than every column gets a column of its own (it overflows);
 *   one that only misses a short slot moves on to the next slot.
 * - A blank line never starts a column and does not count at a column's end.
 * - The last page's columns are balanced like {@link planColumns} when the
 *   balanced columns fit it, so a short song does not leave its right columns empty.
 */
export const PAGED_SECTION_SLACK = 0.25;

export function planPagedColumns(
  items: readonly ColumnSplitItem[],
  columnsPerPage: number,
  capacity: (slot: number) => number,
  fullCapacity: number,
  breakAt: ColumnBreak = "section"
): PagedColumn[] {
  const n = items.length;
  const prefix = [0];
  for (const item of items) prefix.push(prefix[prefix.length - 1] + Math.max(0, item.height));
  const trimmedEnd = [0];
  for (let i = 1; i <= n; ++i) trimmedEnd.push(items[i - 1].blank ? trimmedEnd[i - 1] : i);
  const columnHeight = (start: number, end: number) => Math.max(0, prefix[Math.max(start, trimmedEnd[end])] - prefix[start]);
  const sectionBoundary = (index: number) => index > 0 && index < n && !items[index].blank && (items[index].sectionStart || items[index - 1].blank);
  const lineBoundary = (index: number) => index > 0 && index < n && !items[index].blank;
  /** The end of the section starting at `index`: the next section boundary, or the song's end. */
  const sectionEnd = (index: number) => {
    let end = index + 1;
    while (end < n && !sectionBoundary(end)) ++end;
    return end;
  };

  const columns: PagedColumn[] = [];
  let start = 0;
  let slot = 0;
  // Bounded: every slot either places at least one item or is skipped once for a taller one.
  while (start < n) {
    const cap = capacity(slot);
    // The furthest end whose (trimmed) height fits the slot.
    let fit = start;
    while (fit < n && columnHeight(start, fit + 1) <= cap + EPSILON) ++fit;
    if (fit === start) {
      // Not even the first item fits: try the next slot, unless no slot is taller.
      if (cap + EPSILON < fullCapacity && items[start].height <= fullCapacity + EPSILON) {
        ++slot;
        continue;
      }
      fit = start + 1;
    }
    let end = fit;
    if (fit < n) {
      let lineEnd = fit;
      while (lineEnd > start + 1 && !lineBoundary(lineEnd)) --lineEnd;
      if (!lineBoundary(lineEnd)) lineEnd = fit;
      let sectionEndAt = fit;
      while (sectionEndAt > start && !sectionBoundary(sectionEndAt)) --sectionEndAt;
      const hasSection = sectionEndAt > start;
      // The section the column would push on would not fit an empty column anyway.
      const nextSectionTooTall = hasSection && columnHeight(sectionEndAt, sectionEnd(sectionEndAt)) > fullCapacity + EPSILON;
      if (!hasSection || nextSectionTooTall) end = lineEnd;
      else if (breakAt === "line" && columnHeight(start, sectionEndAt) < columnHeight(start, lineEnd) * (1 - PAGED_SECTION_SLACK)) end = lineEnd;
      else end = sectionEndAt;
    }
    columns.push({ start, end, slot, height: columnHeight(start, end) });
    start = end;
    while (start < n && items[start].blank) ++start;
    ++slot;
  }
  // Blank lines the loop skipped at the end of a column stay with that column.
  const filled = columns.map((column, index) => ({ ...column, end: columns[index + 1]?.start ?? n }));
  return balanceLastPage(items, filled, Math.max(1, Math.floor(columnsPerPage)), capacity, breakAt);
}

/** The last page's columns balanced over all of its slots, when they fit them; otherwise `columns` unchanged. */
function balanceLastPage(
  items: readonly ColumnSplitItem[],
  columns: readonly PagedColumn[],
  columnsPerPage: number,
  capacity: (slot: number) => number,
  breakAt: ColumnBreak
): PagedColumn[] {
  if (columnsPerPage < 2 || columns.length === 0) return [...columns];
  const page = Math.floor(columns[columns.length - 1].slot / columnsPerPage);
  const first = columns.findIndex((column) => Math.floor(column.slot / columnsPerPage) === page);
  const firstSlot = columns[first].slot;
  const slots = (page + 1) * columnsPerPage - firstSlot;
  if (slots < 2) return [...columns];
  const offset = columns[first].start;
  const split = planColumns(items.slice(offset), slots, breakAt);
  const room = Math.min(...Array.from({ length: slots }, (_, index) => capacity(firstSlot + index)));
  if (split.heights.some((height) => height > room + EPSILON)) return [...columns];
  const balanced = split.starts.map((start, index) => ({
    start: offset + start,
    end: offset + (split.starts[index + 1] ?? items.length - offset),
    slot: firstSlot + index,
    height: split.heights[index],
  }));
  return [...columns.slice(0, first), ...balanced];
}
