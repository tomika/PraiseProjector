/**
 * Placement of a read-only song's metadata (subtitle, authors, copyright, the
 * key/time/tempo/capo block…) under its title. Pure and DOM-free: the input is
 * the measured width and the row height of every value, the output one box per
 * value. A row only takes the values whose measured widths and gaps fit, so two
 * values never overlap; a value wider than the whole box gets a row of its own
 * and is clipped to it.
 */

/**
 * - `stacked`: one value per row, each aligned as its directive style says;
 * - `sides`: who/what on the left, how to play it on the right;
 * - `grid`: a table with as many columns as fit, for the fewest rows;
 * - `flow`: left to right with a separator, wrapping when a row is full;
 * - `justify`: like `flow`, each row spread over the whole width;
 * - `single`: one `flow` row; the least important values that do not fit are left out.
 */
export type MetaLayoutMode = "stacked" | "sides" | "grid" | "flow" | "justify" | "single";

export const META_LAYOUT_MODES: readonly MetaLayoutMode[] = ["stacked", "sides", "grid", "flow", "justify", "single"];

export interface MetaLayoutOptions {
  readonly mode: MetaLayoutMode;
  /** Put the pinned block (key, time, tempo, capo) in the title's row when it fits beside the title. */
  readonly musicBesideTitle?: boolean;
  /** Show the bare values of the descriptive metadata, without their "Composer:" style labels. */
  readonly hideLabels?: boolean;
}

/** Smallest horizontal space between two values of one row, in CSS pixels. */
export const META_ITEM_GAP = 16;
/** Space between two values of a `flow` row; the separator sits in its middle. */
export const META_FLOW_GAP = 18;
/** The least room for which `single` still shows its most important value, clipped, rather than nothing. */
export const META_SINGLE_MIN_WIDTH = 48;

export interface MetaLayoutItem {
  readonly id: string;
  readonly width: number;
  /** The row height its style asks for. */
  readonly height: number;
  /** The text baseline, measured from the top of its `height`. */
  readonly baseline: number;
  /** Its own alignment; only `stacked` honours it. */
  readonly align: "left" | "center" | "right";
  /** Its column in `sides`. */
  readonly side: "left" | "right";
  /** The key/time/tempo block: always in the top right corner. */
  readonly pinned?: boolean;
  /** Its rank in `single`, the most important first (lowest); without one it is the least important. */
  readonly priority?: number;
}

export interface MetaLayoutTitle {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly baseline: number;
  readonly align: "left" | "center" | "right";
}

export interface MetaBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** At most the available width: a wider value is clipped. */
  readonly width: number;
  readonly height: number;
  /**
   * The room the value may take in its row: from the middle of the gap before
   * it (or the row's start) to the middle of the gap after it (or the row's
   * end), aligned by `textAlign`. Its text box (`x`, `width`) lies inside it.
   * A renderer draws into the slot, so a text a little wider than measured is
   * not clipped while there is room beside it.
   */
  readonly slotX: number;
  readonly slotWidth: number;
  readonly textAlign: "left" | "center" | "right";
}

/** A `flow` separator, centred at `x` in the row from `y` of `height`; `before` is the value it precedes. */
export interface MetaSeparator {
  readonly before: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
}

export interface MetaLayoutResult {
  /** The title first when there is one, then every value shown (`single` leaves some out). */
  readonly boxes: readonly MetaBox[];
  readonly separators: readonly MetaSeparator[];
  /** The whole block, title included. */
  readonly height: number;
}

/**
 * An estimated baseline for a row of `height` with `line-height: height` and
 * the given font: the font box is centred in the row and its ascent is about
 * 80% of the size, so the baseline lies 0.3 × size below the row's middle.
 */
export function estimateBaseline(height: number, font: string) {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? NaN);
  return height / 2 + 0.3 * (Number.isFinite(size) ? size : height * 0.8);
}

interface Placed {
  readonly item: MetaLayoutItem;
  readonly x: number;
  /** The most it may take from `x`, when less than the rest of the row. */
  readonly room?: number;
}

interface Row {
  readonly placed: readonly Placed[];
  readonly separators?: readonly { readonly before: string; readonly x: number }[];
}

function alignedX(align: "left" | "center" | "right", width: number, available: number) {
  if (width >= available) return 0;
  if (align === "right") return available - width;
  if (align === "center") return (available - width) / 2;
  return 0;
}

/** One value alone in a row, at its own alignment (the pinned block always on the right). */
function single(item: MetaLayoutItem, available: number): Row {
  return { placed: [{ item, x: alignedX(item.pinned ? "right" : item.align, item.width, available) }] };
}

function stackedRows(items: readonly MetaLayoutItem[], pinned: MetaLayoutItem | null, available: number): Row[] {
  const rows: Row[] = [];
  let rest = items;
  if (pinned) {
    const first = items[0];
    const pinnedX = available - pinned.width;
    if (first) {
      const x = alignedX(first.align, first.width, available);
      if (x + first.width + META_ITEM_GAP <= pinnedX) {
        rows.push({
          placed: [
            { item: first, x },
            { item: pinned, x: pinnedX },
          ],
        });
        rest = items.slice(1);
      } else rows.push(single(pinned, available));
    } else rows.push(single(pinned, available));
  }
  for (const item of rest) rows.push(single(item, available));
  return rows;
}

/**
 * The two columns of `sides`: each value on its preferred side, then the
 * columns balanced, so that neither holds more than half (rounded up) of the
 * values. The left column gives its last values to the end of the right one,
 * the right column its last ones to the end of the left one; the pinned block
 * stays on top of the right.
 */
function sidesColumns(items: readonly MetaLayoutItem[], pinned: MetaLayoutItem | null) {
  const left = items.filter((item) => item.side === "left");
  const right = [...(pinned ? [pinned] : []), ...items.filter((item) => item.side === "right")];
  const half = Math.ceil((left.length + right.length) / 2);
  if (left.length > half) right.push(...left.splice(half));
  else if (right.length > half) left.push(...right.splice(Math.max(half, pinned ? 1 : 0)));
  return { left, right };
}

function sidesRows(items: readonly MetaLayoutItem[], pinned: MetaLayoutItem | null, available: number): Row[] {
  const { left, right } = sidesColumns(items, pinned);
  const rows: Row[] = [];
  let l = 0;
  let r = 0;
  while (l < left.length || r < right.length) {
    const a = left[l];
    const b = right[r];
    if (a && b && a.width + META_ITEM_GAP + b.width <= available) {
      rows.push({
        placed: [
          { item: a, x: 0 },
          { item: b, x: available - b.width },
        ],
      });
      l += 1;
      r += 1;
    } else if (b && (!a || b.pinned)) {
      // The pinned block keeps the top right corner even when it needs its own row.
      rows.push({ placed: [{ item: b, x: Math.max(0, available - b.width) }] });
      r += 1;
    } else {
      rows.push({ placed: [{ item: a!, x: 0 }] });
      l += 1;
    }
  }
  return rows;
}

/** Cells in reading order; the pinned block is the first row's last cell. */
function gridCells(items: readonly MetaLayoutItem[], pinned: MetaLayoutItem | null, columns: number): MetaLayoutItem[][] {
  const queue = [...items];
  const rows: MetaLayoutItem[][] = [];
  if (pinned) rows.push([...queue.splice(0, columns - 1), pinned]);
  while (queue.length) rows.push(queue.splice(0, columns));
  return rows;
}

function gridColumnWidths(cells: readonly (readonly MetaLayoutItem[])[]) {
  const widths: number[] = [];
  for (const row of cells) row.forEach((item, index) => (widths[index] = Math.max(widths[index] ?? 0, item.width)));
  return widths;
}

function gridFits(cells: readonly (readonly MetaLayoutItem[])[], available: number) {
  const widths = gridColumnWidths(cells);
  return widths.reduce((sum, width) => sum + width, 0) + (widths.length - 1) * META_ITEM_GAP <= available;
}

function gridRows(items: readonly MetaLayoutItem[], pinned: MetaLayoutItem | null, available: number): Row[] {
  const count = items.length + (pinned ? 1 : 0);
  let widest = 1;
  for (let columns = count; columns > 1; columns -= 1) {
    if (gridFits(gridCells(items, pinned, columns), available)) {
      widest = columns;
      break;
    }
  }
  // One column is the stacked list, which may still put the pinned block beside the first value.
  if (widest <= 1) return stackedRows(items, pinned, available);
  // The fewest columns giving the same number of rows leave the most room.
  const rowCount = gridCells(items, pinned, widest).length;
  let columns = widest;
  for (let candidate = 2; candidate < widest; candidate += 1) {
    const cells = gridCells(items, pinned, candidate);
    if (cells.length === rowCount && gridFits(cells, available)) {
      columns = candidate;
      break;
    }
  }
  const cells = gridCells(items, pinned, columns);
  const widths = gridColumnWidths(cells);
  const used = widths.reduce((sum, width) => sum + width, 0);
  // The first column starts at the left edge, the last one ends at the right edge.
  const gap = (available - used) / (widths.length - 1);
  const lefts: number[] = [];
  widths.reduce((x, width, index) => {
    lefts[index] = x;
    return x + width + gap;
  }, 0);
  const last = widths.length - 1;
  return cells.map((row) => ({
    placed: row.map((item, index) => ({ item, x: index === last ? lefts[index] + widths[index] - item.width : lefts[index] })),
  }));
}

/** Packs the values left to right; the first row leaves room for the pinned block on its right. */
function packRows(items: readonly MetaLayoutItem[], pinned: MetaLayoutItem | null, available: number, gap: number) {
  const rows: MetaLayoutItem[][] = [];
  let row: MetaLayoutItem[] = [];
  let used = 0;
  let limit = pinned ? available - pinned.width - META_ITEM_GAP : available;
  for (const item of items) {
    const needed = row.length ? used + gap + item.width : item.width;
    if (row.length && needed > limit) {
      rows.push(row);
      row = [item];
      used = item.width;
      limit = available;
    } else if (!row.length && !rows.length && pinned && item.width > limit) {
      // Not even the first value fits beside the pinned block: the block takes the first row alone.
      rows.push([]);
      row = [item];
      used = item.width;
      limit = available;
    } else {
      row.push(item);
      used = needed;
    }
  }
  if (row.length) rows.push(row);
  if (pinned) {
    if (rows.length) rows[0] = [...rows[0], pinned];
    else rows.push([pinned]);
  }
  return rows;
}

function flowRows(items: readonly MetaLayoutItem[], pinned: MetaLayoutItem | null, available: number): Row[] {
  return packRows(items, pinned, available, META_FLOW_GAP).map((row) => {
    const { placed, separators } = flowPlaced(row.filter((item) => !item.pinned));
    const block = row.find((item) => item.pinned);
    if (block) placed.push({ item: block, x: Math.max(0, available - block.width) });
    return { placed, separators };
  });
}

function justifyRows(items: readonly MetaLayoutItem[], pinned: MetaLayoutItem | null, available: number): Row[] {
  return packRows(items, pinned, available, META_ITEM_GAP).map((row) => {
    if (row.length === 1) return single(row[0], available);
    const used = row.reduce((sum, item) => sum + item.width, 0);
    const gap = (available - used) / (row.length - 1);
    let x = 0;
    return {
      placed: row.map((item) => {
        const placed = { item, x };
        x += item.width + gap;
        return placed;
      }),
    };
  });
}

/** The values of one row left to right, each `META_FLOW_GAP` after the previous one with a separator in the gap. */
function flowPlaced(row: readonly MetaLayoutItem[]) {
  const placed: Placed[] = [];
  const separators: { before: string; x: number }[] = [];
  let x = 0;
  for (const item of row) {
    if (placed.length) {
      separators.push({ before: item.id, x: x + META_FLOW_GAP / 2 });
      x += META_FLOW_GAP;
    }
    placed.push({ item, x });
    x += item.width;
  }
  return { placed, separators };
}

/**
 * One `flow` row with the pinned block on its right. While the values do not
 * fit beside the block, the least important one is left out; their order
 * stays. When none fits, the most important one is clipped to the room left,
 * if that room is at least `META_SINGLE_MIN_WIDTH`.
 */
function singleRows(items: readonly MetaLayoutItem[], pinned: MetaLayoutItem | null, available: number): Row[] {
  const room = pinned ? available - pinned.width - META_ITEM_GAP : available;
  // A stable sort keeps the reading order among values of the same rank.
  const ranked = [...items].sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity));
  const kept = new Set(items);
  const used = () => {
    const shown = items.filter((item) => kept.has(item));
    return shown.reduce((sum, item) => sum + item.width, 0) + Math.max(0, shown.length - 1) * META_FLOW_GAP;
  };
  for (let index = ranked.length - 1; index >= 0 && used() > room; index -= 1) kept.delete(ranked[index]);
  const shown = items.filter((item) => kept.has(item));
  const row = flowPlaced(shown);
  const placed: Placed[] = !shown.length && ranked.length && room >= META_SINGLE_MIN_WIDTH ? [{ item: ranked[0], x: 0, room }] : row.placed;
  if (pinned) placed.push({ item: pinned, x: Math.max(0, available - pinned.width) });
  return placed.length ? [{ placed, separators: row.separators }] : [];
}

/**
 * Places the title (when given) and the values in a box `available` wide.
 * Every row is as tall as its values need with their baselines aligned.
 */
export function layoutMetaItems(
  title: MetaLayoutTitle | null,
  items: readonly MetaLayoutItem[],
  available: number,
  options: Pick<MetaLayoutOptions, "mode" | "musicBesideTitle">
): MetaLayoutResult {
  const width = Math.max(0, available);
  const boxes: MetaBox[] = [];
  const separators: MetaSeparator[] = [];
  let pinned = items.find((item) => item.pinned) ?? null;
  const values = items.filter((item) => !item.pinned);
  let top = 0;
  if (title) {
    const x = alignedX(title.align, title.width, width);
    const titleWidth = Math.min(title.width, width);
    boxes.push({ id: title.id, x, y: 0, width: titleWidth, height: title.height, slotX: 0, slotWidth: width, textAlign: title.align });
    if (pinned && options.musicBesideTitle && title.align !== "right" && x + title.width + META_ITEM_GAP <= width - pinned.width) {
      const y = Math.max(0, Math.min(title.baseline - pinned.baseline, title.height - pinned.height));
      const slotX = x + title.width + META_ITEM_GAP / 2;
      boxes.push({
        id: pinned.id,
        x: width - pinned.width,
        y,
        width: pinned.width,
        height: pinned.height,
        slotX,
        slotWidth: width - slotX,
        textAlign: "right",
      });
      pinned = null;
    }
    top = title.height;
  }
  const rows =
    options.mode === "sides"
      ? sidesRows(values, pinned, width)
      : options.mode === "grid"
        ? gridRows(values, pinned, width)
        : options.mode === "flow"
          ? flowRows(values, pinned, width)
          : options.mode === "justify"
            ? justifyRows(values, pinned, width)
            : options.mode === "single"
              ? singleRows(values, pinned, width)
              : stackedRows(values, pinned, width);
  for (const row of rows) {
    if (!row.placed.length) continue;
    const ascent = Math.max(...row.placed.map(({ item }) => item.baseline));
    const descent = Math.max(...row.placed.map(({ item }) => item.height - item.baseline));
    const height = ascent + descent;
    const placed = [...row.placed].sort((a, b) => a.x - b.x);
    const boxWidths = placed.map(({ item, x, room }) => Math.min(item.width, width - x, room ?? Infinity));
    placed.forEach(({ item, x }, index) => {
      const boxWidth = boxWidths[index];
      const before = placed[index - 1];
      const after = placed[index + 1];
      const start = before ? (before.x + boxWidths[index - 1] + x) / 2 : 0;
      const end = after ? (x + boxWidth + after.x) / 2 : width;
      // A value alone and centred keeps the whole row; one at the right edge
      // grows to the left; every other one grows to the right.
      const textAlign =
        placed.length === 1 && item.align === "center" && !item.pinned ? "center" : x + boxWidth >= width - 0.5 && x > 0 ? "right" : "left";
      const slotX = textAlign === "center" ? 0 : textAlign === "right" ? start : x;
      const slotEnd = textAlign === "left" ? end : width;
      boxes.push({
        id: item.id,
        x,
        y: top + ascent - item.baseline,
        width: boxWidth,
        height: item.height,
        slotX,
        slotWidth: Math.max(boxWidth, slotEnd - slotX),
        textAlign,
      });
    });
    for (const separator of row.separators ?? []) separators.push({ before: separator.before, x: separator.x, y: top, height });
    top += height;
  }
  return { boxes, separators, height: top };
}
