/**
 * The compare dialog's panels scroll together: whichever one the user scrolls, the others show the
 * matching lines at the same height on the screen. This is the pure part (which lines belong
 * together, where a panel has to scroll); `useCompareScrollSync` reads and scrolls the panels.
 */

/**
 * One line of a panel as it stands in the two compared versions. A line of a plain panel is the same
 * in both; a line of the differences may be missing (`null`) from either.
 */
export interface CompareLine {
  readonly before: string | null;
  readonly after: string | null;
}

/** A line known by what it is, not by its text (a metadata row, a score): only its equal matches it. */
export const lineIdentity = (name: string) => `\u0001${name}`;

/** Blanks do not tell lines apart, nor does the line break sign (⏎) that the differences may show. */
export const comparableText = (text: string) => text.replace(/[\s\u23ce]+/g, "").toLowerCase();

const EQUAL_SCORE = 2;
/** Empty lines are all alike, so they may only follow the pairing of the lines around them. */
const BLANK_SCORE = 0.25;
/** Pairs next to each other are preferred: a repeated chorus is matched as a whole. */
const NEIGHBOUR_BONUS = 0.1;
const MIN_SIMILARITY = 0.5;

function letterPairs(text: string): Map<string, number> {
  const pairs = new Map<string, number>();
  for (let i = 0; i < text.length - 1; i++) {
    const pair = text.slice(i, i + 2);
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
  }
  return pairs;
}

/** How much two different lines have in common (0..1), by their pairs of letters. */
function similarity(a: Map<string, number>, b: Map<string, number>, lengths: number): number {
  let common = 0;
  for (const [pair, count] of a) common += Math.min(count, b.get(pair) ?? 0);
  return lengths > 0 ? (2 * common) / lengths : 0;
}

/**
 * Pairs the lines of two versions in order: equal lines, and reworded ones that are still alike.
 * Lines without a counterpart stay out. `null` lines (not in this version) are never paired.
 */
export function pairLines(source: readonly (string | null)[], target: readonly (string | null)[]): [number, number][] {
  const present = (lines: readonly (string | null)[]) => lines.flatMap((text, index) => (text === null ? [] : [{ text, index }]));
  const a = present(source);
  const b = present(target);
  const pairs: [number, number][] = [];

  // The equal beginning and end need no search, and most versions differ in a few lines only.
  let start = 0;
  while (start < a.length && start < b.length && a[start].text === b[start].text) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1].text === b[endB - 1].text) {
    endA--;
    endB--;
  }
  for (let i = 0; i < start; i++) pairs.push([a[i].index, b[i].index]);

  const rows = endA - start;
  const cols = endB - start;
  if (rows > 0 && cols > 0) {
    const pairsOfB = b.slice(start, endB).map(({ text }) => letterPairs(text));
    const width = cols + 1;
    // matched: the best score where the two last lines are a pair; best: the best score anyhow.
    const matched = new Float64Array((rows + 1) * width).fill(-1);
    const best = new Float64Array((rows + 1) * width);
    for (let i = 1; i <= rows; i++) {
      const textA = a[start + i - 1].text;
      const pairsOfA = letterPairs(textA);
      for (let j = 1; j <= cols; j++) {
        const textB = b[start + j - 1].text;
        let score = 0;
        if (textA === textB) score = textA ? EQUAL_SCORE : BLANK_SCORE;
        else if (!textA.startsWith("\u0001") && !textB.startsWith("\u0001")) {
          const alike = similarity(pairsOfA, pairsOfB[j - 1], textA.length + textB.length - 2);
          if (alike >= MIN_SIMILARITY) score = alike;
        }
        const at = i * width + j;
        const diagonal = at - width - 1;
        if (score > 0) matched[at] = score + Math.max(best[diagonal], matched[diagonal] >= 0 ? matched[diagonal] + NEIGHBOUR_BONUS : 0);
        best[at] = Math.max(matched[at], best[at - width], best[at - 1]);
      }
    }
    const found: [number, number][] = [];
    let i = rows;
    let j = cols;
    let onPair = false;
    while (i > 0 && j > 0) {
      const at = i * width + j;
      if (onPair || matched[at] === best[at]) {
        found.push([a[start + i - 1].index, b[start + j - 1].index]);
        const diagonal = at - width - 1;
        onPair = matched[diagonal] >= 0 && matched[diagonal] + NEIGHBOUR_BONUS > best[diagonal];
        i--;
        j--;
      } else if (best[at - width] === best[at]) i--;
      else j--;
    }
    pairs.push(...found.reverse());
  }

  for (let i = 0; endA + i < a.length; i++) pairs.push([a[endA + i].index, b[endB + i].index]);
  return pairs;
}

/** The measured content of a panel, in its own scroll coordinates. */
export interface PanelGeometry {
  /** Middle of each line, from the top of the content. */
  readonly centres: readonly number[];
  readonly contentHeight: number;
  readonly viewHeight: number;
  /** Where the visible area begins on the screen. */
  readonly screenTop: number;
}

/**
 * Where the reference line is looked for, from the top of the visible area. It moves from the top
 * edge to the middle while the first half view height scrolls out, stays there, and moves on to
 * the bottom edge during the last half view height. Content lower than two views has no middle part.
 */
export function referenceOffset(scrollTop: number, viewHeight: number, contentHeight: number): number {
  const range = contentHeight - viewHeight;
  if (range <= 0) return 0;
  const scrolled = Math.min(range, Math.max(0, scrollTop));
  if (range <= viewHeight) return (viewHeight * scrolled) / range;
  const half = viewHeight / 2;
  const left = range - scrolled;
  if (scrolled < half) return scrolled;
  return left < half ? viewHeight - left : half;
}

/**
 * The place in the target's content that belongs to a place in the source's. The middles of paired
 * lines belong together, as do the two ends of the content; between them the place is interpolated,
 * so the target never jumps when the next line becomes the reference.
 */
export function matchingPosition(
  position: number,
  pairs: readonly (readonly [number, number])[],
  source: PanelGeometry,
  target: PanelGeometry
): number {
  let from = 0;
  let to = 0;
  for (let i = 0; i <= pairs.length; i++) {
    const nextFrom = i < pairs.length ? source.centres[pairs[i][0]] : source.contentHeight;
    const nextTo = i < pairs.length ? target.centres[pairs[i][1]] : target.contentHeight;
    if (nextFrom === undefined || nextTo === undefined) continue;
    if (position <= nextFrom) return nextFrom > from ? to + ((nextTo - to) * (position - from)) / (nextFrom - from) : nextTo;
    from = nextFrom;
    to = nextTo;
  }
  return target.contentHeight;
}

/** The `scrollTop` at which the reference line is at a place of the content: the inverse of `scrollTop + referenceOffset`. */
function scrollTopAt(position: number, viewHeight: number, contentHeight: number): number {
  const range = contentHeight - viewHeight;
  if (range <= viewHeight) return (position * range) / contentHeight;
  if (position < viewHeight) return position / 2;
  return position <= range ? position - viewHeight / 2 : (position - viewHeight + range) / 2;
}

/**
 * The `scrollTop` that shows the target's matching line at the height of the source's reference line.
 *
 * The reference line moves down the view near both ends of the content. Over lines that the target
 * lacks its matching place stands still meanwhile, so staying level would take the target backwards.
 * It waits there instead, at the furthest place it has had to be at, until its line catches up.
 */
export function matchingScrollTop(
  scrollTop: number,
  pairs: readonly (readonly [number, number])[],
  source: PanelGeometry,
  target: PanelGeometry
): number {
  const range = Math.max(0, target.contentHeight - target.viewHeight);
  const { viewHeight, contentHeight } = source;
  const levelTop = (top: number, matching?: number) => {
    const offset = referenceOffset(top, viewHeight, contentHeight);
    const position = matching ?? matchingPosition(top + offset, pairs, source, target);
    // The views may begin at different heights. A line stays visible in the target even when the
    // source shows its own at a height that the target does not reach.
    const targetOffset = Math.min(target.viewHeight, Math.max(0, source.screenTop + offset - target.screenTop));
    return Math.min(range, Math.max(0, position - targetOffset));
  };

  let furthest = levelTop(scrollTop);
  const sourceRange = contentHeight - viewHeight;
  if (sourceRange <= 0) return furthest;
  // Between these places the level position changes evenly, so the furthest one is at one of them:
  // where the reference line starts or stops moving, where it enters the target's view, and the pairs.
  const entry = target.screenTop - source.screenTop;
  const turns = [viewHeight / 2, sourceRange - viewHeight / 2];
  if (entry > 0 && entry < viewHeight) {
    if (sourceRange <= viewHeight) turns.push((entry * sourceRange) / viewHeight);
    else turns.push(entry < viewHeight / 2 ? entry : sourceRange - viewHeight + entry);
  }
  for (const turn of turns) if (turn > 0 && turn < scrollTop) furthest = Math.max(furthest, levelTop(turn));
  for (const [from, to] of pairs) {
    const position = source.centres[from];
    const matching = target.centres[to];
    if (position === undefined || matching === undefined) continue;
    const turn = scrollTopAt(position, viewHeight, contentHeight);
    if (turn >= scrollTop) break;
    furthest = Math.max(furthest, levelTop(turn, matching));
  }
  return furthest;
}

/** Sideways the panels are at the same proportion of their own range; `null`: the source cannot scroll. */
export function matchingScrollLeft(scrollLeft: number, sourceRange: number, targetRange: number): number | null {
  if (sourceRange <= 1) return null;
  return Math.min(1, Math.max(0, scrollLeft / sourceRange)) * Math.max(0, targetRange);
}

/** The lines of a word level difference: every line break ends one, whichever version it is in. */
export function linesOfChunks(chunks: readonly { readonly text: string; readonly added: boolean; readonly removed: boolean }[]): CompareLine[] {
  const lines: CompareLine[] = [];
  let line: { before: string | null; after: string | null } = { before: null, after: null };
  const close = () => {
    const { before, after } = line;
    lines.push({ before: before === null ? null : comparableText(before), after: after === null ? null : comparableText(after) });
    line = { before: null, after: null };
  };
  for (const { text, added, removed } of chunks) {
    const parts = text.split("\n");
    for (let i = 0; i < parts.length; i++) {
      const ends = i < parts.length - 1;
      if (parts[i] || ends) {
        if (!added) line.before = (line.before ?? "") + parts[i];
        if (!removed) line.after = (line.after ?? "") + parts[i];
      }
      if (ends) close();
    }
  }
  if (line.before !== null || line.after !== null) close();
  return lines;
}
