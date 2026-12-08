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
