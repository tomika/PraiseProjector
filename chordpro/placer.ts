import { solve, Model } from "yalps";

export const debug_lp_solver = 0;

// Type aliases for dynamic LP model construction
// These match the yalps types but are defined locally for easier use with dynamic indexing
type LPConstraint = { equal?: number; min?: number; max?: number };
type LPCoefficients = Record<string, number>;
type LPVariables = Record<string, LPCoefficients>;
type LPConstraints = Record<string, LPConstraint>;

class FactorMapper {
  private readonly factors: { constraint: string; variable: string; multiplier: number }[] = [];
  private constraintIndex = 0;
  constructor(private readonly constraintPrefix = "_c") {}
  getNextConstraint() {
    return this.constraintPrefix + this.constraintIndex++;
  }
  addConstraintFactor(constraint: string, variable: string, multiplier: number) {
    this.factors.push({ constraint, variable, multiplier });
  }
  flushVariables(model: Model) {
    const variables = model.variables as LPVariables;
    for (const factor of this.factors) {
      let v = variables[factor.variable] as LPCoefficients | undefined;
      if (!v) variables[factor.variable] = v = {};
      v[factor.constraint] = factor.multiplier;
    }
  }
}

export function optimizePlacement(pos_array: number[], width_array: number[], forward_scale: number, min_value: number) {
  if (!forward_scale) forward_scale = 1;
  if (!min_value) min_value = 0;

  if (pos_array.length < 2) return pos_array;

  const objectiveName = "_obj";
  const moving = {};
  const variables: LPVariables = {};
  const constraints: LPConstraints = { moving };
  const model: Model = {
    direction: "minimize",
    objective: objectiveName,
    variables,
    constraints,
  };

  const factors = new FactorMapper();

  for (let i = 0; i < pos_array.length; ++i) {
    const x = "x" + i,
      y = "y" + i;
    factors.addConstraintFactor(objectiveName, x, forward_scale);
    factors.addConstraintFactor(objectiveName, y, 1);
    constraints[x] = { min: 0 };
    if (i > 0) {
      constraints[y] = { min: 0 };
      const px = "x" + (i - 1),
        py = "y" + (i - 1),
        p = pos_array[i - 1] + width_array[i - 1] - pos_array[i],
        c = factors.getNextConstraint();
      factors.addConstraintFactor(c, x, 1);
      factors.addConstraintFactor(c, y, -1);
      factors.addConstraintFactor(c, px, -1);
      factors.addConstraintFactor(c, py, 1);
      constraints[c] = { min: p };
    } else {
      // The first chord may move back to the row's left edge, not beyond. The
      // bound needs the variable's own coefficient in it to take effect.
      factors.addConstraintFactor(y, y, 1);
      constraints[y] = { min: 0, max: Math.max(0, pos_array[i] - min_value) };
    }
  }

  factors.flushVariables(model);

  const res = solve(model);
  if (res.status !== "optimal" || res.variables.length === 0) return pos_array;

  const npa: number[] = [];
  const vars = Object.fromEntries(res.variables);
  for (let i = 0; i < pos_array.length; ++i) npa.push(pos_array[i] + (vars["x" + i] || 0) - (vars["y" + i] || 0));
  return npa;
}

export type ItemToPosition = {
  pos: number;
  width: number;
  /**
   * Lyric items: >0 a gap may open after it inside its word (vowel-like),
   * 0 a word boundary (whitespace, punctuation; a gap may open after it),
   * <0 rigid. Undefined marks a chord item (an overlay placed above the lyric
   * item that follows it).
   */
  expandCost?: number;
  /** Chord items: the point of the item that belongs exactly above its letter's `targetOffset`. */
  anchorOffset?: number;
  /**
   * Chord items: where the last chord of a merged run starts. The letter is
   * still under that chord while it lies between this offset and the item's
   * right edge.
   */
  coverStart?: number;
  /** Chord items: offset of the aligned point within the lyric item after the chord. */
  targetOffset?: number;
};

export interface PlacementOptions {
  /** Costs of the chord-only fallback (`moveChordsOnly`). */
  overlayRevMoveCost: number;
  overlayFwdMoveCost: number;
  /** Keep every lyric item at its natural position; only chords move. */
  moveChordsOnly?: boolean;
  /**
   * Weight of opening a gap inside a word (a quadratic cost), relative to
   * moving a chord. Infinity never opens one; small values prefer stretching.
   */
  stretchWeight?: number;
  /** Length unit of the quadratic costs, e.g. the lyric line height. Defaults to 16. */
  scale?: number;
  /** Whether reaching over a neighbouring word's letters costs `PLACEMENT_COSTS.overhang`. Defaults to false. */
  avoidWordOverhang?: boolean;
}

/**
 * Costs per pixel, relative to moving a chord right while its letter is still
 * under it. Beyond that (the letter left the chord) the cost jumps and grows
 * quadratically: `outsideGrowth` is added to the marginal cost per `scale`.
 */
export const PLACEMENT_COSTS = {
  rightInside: 1,
  leftInside: 2,
  rightOutside: 6,
  leftOutside: 12,
  outsideGrowth: 6,
  /** Space opened between two words. */
  wordGap: 0.1,
  /** A chord reaching over the letters of a neighbouring word. */
  overhang: 0.5,
};
/** Stretch weight when the caller sets none: `wordStretchWeight(DEFAULT_WORD_STRETCH)`, kept in step by hand. */
const DEFAULT_STRETCH_WEIGHT = 4.45;

/**
 * Breakpoints (in `scale` units) of the piecewise-linear approximation of a
 * quadratic cost. A convex cost is what makes a conflict split continuously
 * between stretching and moving as the preference changes; with linear costs
 * on both sides every conflict was solved entirely one way or the other.
 */
const COST_BREAKPOINTS = [0.1, 0.2, 0.35, 0.5, 0.7, 1, 1.4, 2, 3, 5];

type Bound = { min?: number; max?: number; equal?: number };

class LpBuilder {
  readonly variables: Record<string, Record<string, number>> = {};
  readonly constraints: Record<string, Bound> = {};
  private counter = 0;

  variable(name: string, cost = 0) {
    this.variables[name] ??= {};
    if (cost) this.variables[name]._obj = cost;
    return name;
  }

  constraint(terms: ReadonlyArray<readonly [string, number]>, bound: Bound) {
    const name = `k${this.counter++}`;
    for (const [variable, coefficient] of terms) {
      const row = (this.variables[variable] ??= {});
      row[name] = (row[name] ?? 0) + coefficient;
    }
    this.constraints[name] = bound;
  }

  /** A variable that costs `cost` per unit up to `limit`; none when the limit is 0. */
  bounded(name: string, cost: number, limit: number): string[] {
    if (!(limit > 1e-9)) return [];
    this.variable(name, cost);
    this.constraint([[name, 1]], { max: limit });
    return [name];
  }

  /**
   * An amount whose marginal cost starts at `base` and grows by `growth` per
   * `scale` (a quadratic cost), as segment variables; their sum is the amount.
   */
  convex(prefix: string, base: number, growth: number, scale: number): string[] {
    const names: string[] = [];
    let from = 0;
    COST_BREAKPOINTS.forEach((point, index) => {
      const to = point * scale;
      names.push(...this.bounded(`${prefix}_${index}`, base + (growth * (from + to)) / scale, to - from));
      from = to;
    });
    // Beyond the last breakpoint: unbounded, at twice the last marginal growth.
    names.push(this.variable(`${prefix}_${COST_BREAKPOINTS.length}`, base + (growth * 4 * from) / scale));
    return names;
  }
}

/**
 * Places chords above a row of lyrics. Every chord belongs at its letter
 * (`anchorOffset` above the letter's `targetOffset`). Moving it costs little
 * while the letter is still under it (left twice as much as right) and then
 * steeply more. Lyric items keep their order and widths; space opens cheaply
 * between words (so chords need not reach over a neighbouring word, which
 * also costs), and inside words after stretchable items at the preference
 * cost. Chords keep their order, never overlap and never start left of the row.
 */
export function calcBestPositions(left: number, items: ItemToPosition[], options: PlacementOptions) {
  if (items.length <= 1) return;
  if (!options.moveChordsOnly) {
    // A layout runs again on every edit or resize while most rows stay the same.
    const key = placementKey(left, items, options);
    const cached = placementCache.get(key);
    if (cached) {
      placementCache.delete(key);
      placementCache.set(key, cached);
      items.forEach((item, index) => (item.pos = cached[index]));
      return;
    }
    if (solveRow(left, items, options)) {
      placementCache.set(
        key,
        items.map((item) => item.pos)
      );
      if (placementCache.size > PLACEMENT_CACHE_SIZE) placementCache.delete(placementCache.keys().next().value!);
      return;
    }
  }

  const posArray: number[] = [];
  const widthArray: number[] = [];
  for (const item of items)
    if (item.expandCost === undefined) {
      posArray.push(item.pos);
      widthArray.push(item.width);
    }

  const opted = optimizePlacement(posArray, widthArray, options.overlayFwdMoveCost / options.overlayRevMoveCost, left);
  if (opted) {
    let i = 0;
    for (const item of items) if (item.expandCost === undefined) item.pos = opted[i++];
  }
}

/** Solved rows kept for reuse, least recently used first. */
const placementCache = new Map<string, number[]>();
const PLACEMENT_CACHE_SIZE = 500;

function placementKey(left: number, items: readonly ItemToPosition[], options: PlacementOptions) {
  const parts: Array<number | string> = [left, `${options.stretchWeight}`, `${options.scale}`, options.avoidWordOverhang ? 1 : 0];
  for (const item of items)
    parts.push(item.pos, item.width, `${item.expandCost}`, `${item.anchorOffset}`, `${item.coverStart}`, `${item.targetOffset}`);
  return parts.join(",");
}

function solveRow(left: number, items: ItemToPosition[], options: PlacementOptions): boolean {
  const lyrics: number[] = [];
  const chords: number[] = [];
  items.forEach((item, index) => (item.expandCost === undefined ? chords : lyrics).push(index));
  if (!chords.length) return true;

  // Words: runs of lyric items between word boundary items (expandCost 0).
  const wordOf = new Map<number, number>();
  const wordFirst: number[] = [];
  const wordLast: number[] = [];
  lyrics.forEach((index, order) => {
    if (items[index].expandCost === 0) return;
    if (order > 0 && wordOf.has(lyrics[order - 1])) wordLast[wordLast.length - 1] = index;
    else {
      wordFirst.push(index);
      wordLast.push(index);
    }
    wordOf.set(index, wordFirst.length - 1);
  });
  const lastLyric = lyrics.length ? lyrics[lyrics.length - 1] : undefined;

  type ChordInfo = {
    index: number;
    anchor?: number;
    /** Neighbouring words the chord should not reach over. */
    leftWord?: number;
    rightWord?: number;
  };
  const avoidOverhang = options.avoidWordOverhang === true;
  const infos: ChordInfo[] = chords.map((index) => {
    const anchor = lyrics.find((lyric) => lyric > index);
    const own = anchor != null ? wordOf.get(anchor) : undefined;
    let leftWord: number | undefined;
    let rightWord: number | undefined;
    if (own != null) {
      leftWord = own > 0 ? own - 1 : undefined;
      rightWord = own + 1 < wordFirst.length ? own + 1 : undefined;
    } else {
      for (let word = 0; word < wordFirst.length; ++word) {
        if (wordLast[word] < index) leftWord = word;
        else if (rightWord == null && wordFirst[word] > index) rightWord = word;
      }
    }
    // Switched off, no neighbouring word is kept clear.
    return avoidOverhang ? { index, anchor, leftWord, rightWord } : { index, anchor };
  });

  // Nothing to resolve when every chord fits above its own letter.
  const target = (info: ChordInfo, posOf: (index: number) => number) =>
    info.anchor != null
      ? posOf(info.anchor) + (items[info.index].targetOffset ?? 0)
      : lastLyric != null
        ? posOf(lastLyric) + items[lastLyric].width
        : items[info.index].pos;
  const natural = (index: number) => items[index].pos;
  const desired = infos.map((info) => target(info, natural) - (items[info.index].anchorOffset ?? 0));
  const fits = infos.every((info, order) => {
    const pos = desired[order];
    const width = items[info.index].width;
    if (pos < left - 1e-9) return false;
    if (order > 0 && pos < desired[order - 1] + items[chords[order - 1]].width - 1e-9) return false;
    if (info.rightWord != null && pos + width > natural(wordFirst[info.rightWord]) + 1e-9) return false;
    const leftEnd = info.leftWord != null ? natural(wordLast[info.leftWord]) + items[wordLast[info.leftWord]].width : undefined;
    return leftEnd == null || pos >= leftEnd - 1e-9;
  });
  if (fits) {
    infos.forEach((info, order) => (items[info.index].pos = desired[order]));
    return true;
  }

  const scale = options.scale && options.scale > 0 ? options.scale : 16;
  const stretchWeight = options.stretchWeight ?? DEFAULT_STRETCH_WEIGHT;
  const costs = PLACEMENT_COSTS;
  const p = (index: number) => `p${index}`;
  const c = (index: number) => `c${index}`;
  const lp = new LpBuilder();

  // Lyrics: the first starts the row, each next one follows the previous plus its gap.
  lyrics.forEach((index, order) => {
    lp.variable(p(index));
    if (order === 0) {
      lp.constraint([[p(index), 1]], { equal: 0 });
      return;
    }
    const prev = lyrics[order - 1];
    const terms: Array<[string, number]> = [
      [p(index), 1],
      [p(prev), -1],
    ];
    const kind = items[prev].expandCost ?? -1;
    if (kind === 0) {
      terms.push([lp.variable(`g${prev}`, costs.wordGap), -1]);
    } else if (kind > 0 && Number.isFinite(stretchWeight)) {
      // Only where a chord of the same word follows: stretching elsewhere spares nothing.
      const word = wordOf.get(prev);
      const sameWordChordAfter = infos.some((info) => info.anchor != null && info.anchor > prev && wordOf.get(info.anchor) === word);
      if (sameWordChordAfter) for (const segment of lp.convex(`s${prev}`, 0, stretchWeight * kind, scale)) terms.push([segment, -1]);
    }
    lp.constraint(terms, { equal: items[prev].width });
  });

  infos.forEach((info, order) => {
    const { index } = info;
    const item = items[index];
    lp.variable(c(index));

    // In order, never overlapping.
    if (order > 0) {
      const prev = chords[order - 1];
      lp.constraint(
        [
          [c(index), 1],
          [c(prev), -1],
        ],
        { min: items[prev].width }
      );
    }

    // c + anchorOffset - target = right - left, both split into "letter still
    // under the chord" and the steep remainder.
    const anchorOffset = item.anchorOffset ?? 0;
    const terms: Array<[string, number]> = [[c(index), 1]];
    let constant = -anchorOffset;
    if (info.anchor != null) {
      terms.push([p(info.anchor), -1]);
      constant += item.targetOffset ?? 0;
    } else if (lastLyric != null) {
      terms.push([p(lastLyric), -1]);
      constant += items[lastLyric].width;
    } else constant += item.pos - left;
    const right = [
      ...lp.bounded(`ri${index}`, costs.rightInside, anchorOffset - (item.coverStart ?? 0)),
      ...lp.convex(`ro${index}`, costs.rightOutside, costs.outsideGrowth, scale),
    ];
    const leftward = [
      ...lp.bounded(`li${index}`, costs.leftInside, item.width - anchorOffset),
      ...lp.convex(`lo${index}`, costs.leftOutside, 2 * costs.outsideGrowth, scale),
    ];
    for (const segment of right) terms.push([segment, -1]);
    for (const segment of leftward) terms.push([segment, 1]);
    lp.constraint(terms, { equal: constant });

    // Reaching over a neighbouring word's letters.
    if (info.rightWord != null) {
      const overhang = lp.variable(`or${index}`, costs.overhang);
      lp.constraint(
        [
          [overhang, 1],
          [c(index), -1],
          [p(wordFirst[info.rightWord]), 1],
        ],
        { min: item.width }
      );
    }
    if (info.leftWord != null) {
      const last = wordLast[info.leftWord];
      const overhang = lp.variable(`ol${index}`, costs.overhang);
      lp.constraint(
        [
          [overhang, 1],
          [c(index), 1],
          [p(last), -1],
        ],
        { min: items[last].width }
      );
    }
  });

  const result = solve({ direction: "minimize", objective: "_obj", variables: lp.variables, constraints: lp.constraints });
  if (debug_lp_solver) console.log(lp, result);
  if (result.status !== "optimal") {
    console.log("Unfeasable placement model");
    return false;
  }
  const values = new Map(result.variables);
  for (const index of lyrics) items[index].pos = left + (values.get(p(index)) ?? 0);
  for (const index of chords) items[index].pos = left + (values.get(c(index)) ?? 0);
  return true;
}
