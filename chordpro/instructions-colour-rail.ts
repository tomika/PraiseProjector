import type { InstructionColourRange } from "./chordpro_instructions";
import { readableTextColour, textColourPalette, textColourToHex } from "./text-colour";
import { readPersistedInstructionsColourRailSide } from "../common/instructions-colour-rail-side";
import { readPersistedTextColourContrast } from "../common/text-colour-contrast";

/** The first opaque background behind `node` (the Preview pane the band's text is on); white when none. */
function surfaceBackground(win: Window, node: Element | null): string {
  for (let element = node; element; element = element.parentElement) {
    const colour = win.getComputedStyle(element).backgroundColor;
    if (colour && !/^(?:transparent|rgba\([^)]*,\s*0(?:\.0+)?\))$/i.test(colour)) return colour;
  }
  return "#ffffff";
}

type Handle = "start" | "end";
type Action = Handle | "colour";

/** How far above and below its dot a start or end handle can be grabbed (rem). */
const HANDLE_REACH_REM = 0.675;
/** A start or end handle's dot (rem, without its border). */
const HANDLE_DOT_REM = 0.72;
/** The colour dot (rem, without its border) where its range has room for it. */
const COLOUR_DOT_REM = 1.32;
/** The colour dot is never smaller than this (rem): a short range shrinks it down to here. */
const COLOUR_DOT_MIN_REM = 0.45;
/** How far the colour button can be grabbed where its range has room (rem). */
const COLOUR_GRAB_REM = 1.45;
/** Room between the colour dot and a handle dot (px). */
const DOT_GAP = 1;
/** A press on the colour dot that moves less than this (px) is a click: it opens the palette. */
const MOVE_SLOP = 4;
/** On the host when the rail stands at Preview's right edge (`instructionsColourRailSide`). */
const RIGHT_SIDE_CLASS = "instructions-colour-host-right";

interface RailOptions {
  host: HTMLElement;
  song: HTMLElement;
  ranges: () => readonly InstructionColourRange[];
  onChange: (ranges: readonly InstructionColourRange[]) => void;
  /** The ranges a drag would leave, shown on the text while it lasts; undefined: the drag ended without them. */
  onPreview?: (ranges: readonly InstructionColourRange[] | undefined) => void;
  label: (name: string) => string;
}

interface Drag {
  id: number;
  y: number;
  startY: number;
  anchor: number;
  range: InstructionColourRange;
  index?: number;
  /** Resize by an edge, move the whole range (the colour dot), or neither: a new range. */
  handle?: Action;
  /** The colour dot left its slop: a move, not a click. */
  moved?: boolean;
  /** A press on the colour dot that opens the palette if it stays a click (not the open palette's own dot). */
  opensPalette?: boolean;
  /** The range last shown on the text, if any. */
  previewed?: InstructionColourRange;
}

const sameRange = (a: InstructionColourRange | undefined, b: InstructionColourRange | undefined) =>
  !!a && !!b && a.from === b.from && a.to === b.to && a.colour === b.colour;

/** A range moved by `shift` rows, kept within `rowCount` rows; its length stays. */
export function moveColourRange(range: InstructionColourRange, shift: number, rowCount: number): InstructionColourRange {
  const length = range.to - range.from;
  const from = Math.max(0, Math.min(range.from + shift, rowCount - length));
  return { ...range, from, to: from + length };
}

/** A start or end handle to place: its range's edge and how tall its range is. */
export interface HandleSlot {
  readonly kind: Handle;
  readonly edge: number;
  readonly bandHeight: number;
}

/**
 * Where the handles' dots go (`at`) and how far above and below them each can be
 * grabbed. A dot sits on its range's edge; an end dot and the start dot under it
 * closer than `spacing` (touching ranges) are pulled apart into their own
 * ranges, by at most half of their range. Neighbouring grab areas meet halfway
 * between their dots, so every handle can be grabbed on its own.
 */
export function placeHandles(slots: readonly HandleSlot[], reach: number, spacing: number): { at: number; up: number; down: number }[] {
  const at = slots.map(({ edge }) => edge);
  const order = slots.map((_, index) => index).sort((a, b) => slots[a].edge - slots[b].edge || (slots[a].kind === "end" ? -1 : 1));
  for (let position = 1; position < order.length; ++position) {
    const upper = order[position - 1];
    const lower = order[position];
    const gap = slots[lower].edge - slots[upper].edge;
    if (slots[upper].kind !== "end" || slots[lower].kind !== "start" || gap >= spacing) continue;
    const pull = (spacing - gap) / 2;
    at[upper] -= Math.min(pull, slots[upper].bandHeight / 2);
    at[lower] += Math.min(pull, slots[lower].bandHeight / 2);
  }
  return slots.map((_, index) => {
    const position = order.indexOf(index);
    const previous = position > 0 ? at[order[position - 1]] : -Infinity;
    const next = position < order.length - 1 ? at[order[position + 1]] : Infinity;
    return { at: at[index], up: Math.min(reach, (at[index] - previous) / 2), down: Math.min(reach, (next - at[index]) / 2) };
  });
}

/**
 * The colour dot between its range's handle dots (`upper`: the lowest point of
 * the start dot, `lower`: the highest point of the end dot, or the band's edges
 * where a handle is not shown): centred between them and as large as the room
 * allows, from `min` up to `max`.
 */
export function placeColourDot(upper: number, lower: number, min: number, max: number): { centre: number; size: number } {
  return { centre: (upper + lower) / 2, size: Math.max(min, Math.min(max, lower - upper)) };
}

/** Replacing a band preserves the parts of neighbouring bands it does not cover. */
export function replaceColourRange(
  ranges: readonly InstructionColourRange[],
  index: number | undefined,
  replacement?: InstructionColourRange
): InstructionColourRange[] {
  const result = ranges.flatMap((range, i) => {
    if (i === index) return [];
    if (!replacement || range.to <= replacement.from || range.from >= replacement.to) return [range];
    return [
      ...(range.from < replacement.from ? [{ ...range, to: replacement.from }] : []),
      ...(range.to > replacement.to ? [{ ...range, from: replacement.to }] : []),
    ];
  });
  if (replacement) result.push(replacement);
  return result.sort((a, b) => a.from - b.from);
}

/** Only the rows immediately outside the new band can merge with it. */
export function newColourRange(ranges: readonly InstructionColourRange[], from: number, to: number): InstructionColourRange {
  const before = ranges.find((range) => range.from < from && range.to >= from);
  const after = ranges.find((range) => range.from <= to && range.to > to);
  const beforeColour = before && textColourToHex(before.colour);
  const afterColour = after && textColourToHex(after.colour);
  const available = (colour: string) => colour !== beforeColour && colour !== afterColour;
  const preferred = textColourPalette.yellow;
  const colour = available(preferred) ? preferred : Object.values(textColourPalette).find(available)!;
  return { from, to, colour };
}

export function bindInstructionsColourRail({ host, song, ranges, onChange, onPreview, label }: RailOptions): () => void {
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  const rail = doc.createElement("div");
  rail.className = "instructions-colour-rail";
  rail.tabIndex = 0;
  rail.setAttribute("role", "group");
  rail.setAttribute("aria-label", label("Rail"));
  const palette = doc.createElement("div");
  palette.className = "instructions-colour-palette";
  palette.hidden = true;
  host.append(rail, palette);
  // The rail's edge is a setting (Settings → General, "none" hides it); a change applies to an open editor too.
  let side = readPersistedInstructionsColourRailSide();
  const applySide = () => {
    rail.hidden = side === "none";
    host.classList.toggle("instructions-colour-host", side !== "none");
    host.classList.toggle(RIGHT_SIDE_CLASS, side === "right");
  };
  applySide();

  let drag: Drag | undefined;
  let picked: InstructionColourRange | undefined;
  let paintFrame = 0;
  let scrollFrame = 0;
  const selector = "[data-instruction-colour-row]";

  function rows() {
    return Array.from(song.querySelectorAll<HTMLElement>(selector), (node) => ({
      index: Number(node.dataset.instructionColourRow),
      box: node.getBoundingClientRect(),
    })).filter(({ box }) => box.height > 0);
  }

  function rowAt(y: number): number | undefined {
    let best: number | undefined;
    let distance = Infinity;
    for (const { index, box } of rows()) {
      const gap = Math.max(box.top - y, y - box.bottom, 0);
      if (gap >= distance) continue;
      distance = gap;
      best = index;
    }
    return best;
  }

  function closePalette() {
    picked = undefined;
    palette.hidden = true;
  }

  function paint() {
    const visible = rows();
    const top = rail.getBoundingClientRect().top;
    rail.style.height = `${Math.max(0, (visible.at(-1)?.box.bottom ?? top) - top)}px`;
    const bands = drag ? replaceColourRange(ranges(), drag.index, drag.range) : ranges();
    const focused = doc.activeElement instanceof HTMLElement && rail.contains(doc.activeElement) ? doc.activeElement.dataset : undefined;
    rail.replaceChildren();
    const handles: (HandleSlot & { node: HTMLElement; band: HTMLElement; bandTop: number })[] = [];
    const colourDots: { node: HTMLElement; bandTop: number; bandHeight: number; start?: number; end?: number }[] = [];
    const rem = parseFloat(win.getComputedStyle(doc.documentElement).fontSize) || 16;
    const background = surfaceBackground(win, song);
    bands.forEach((range, index) => {
      const first = visible.find((row) => row.index >= range.from && row.index < range.to);
      const last = visible.findLast((row) => row.index >= range.from && row.index < range.to);
      if (!first || !last) return;
      const bandTop = first.box.top - top;
      const bandHeight = last.box.bottom - first.box.top;
      const band = doc.createElement("div");
      band.className = "instructions-colour-band";
      band.style.top = `${bandTop}px`;
      band.style.height = `${bandHeight}px`;
      band.style.setProperty("--instruction-colour", readableTextColour(range.colour, background) ?? range.colour);
      const button = (action: Action) => {
        const node = doc.createElement("button");
        node.type = "button";
        node.className = `instructions-colour-${action}`;
        node.dataset.range = String(index);
        node.dataset.action = action;
        const name = label(action === "colour" ? "Choose" : action === "start" ? "Start" : "End");
        node.setAttribute("aria-label", `${name} (${range.from + 1}–${range.to})`);
        node.title = name;
        band.append(node);
        return node;
      };
      const colourDot: (typeof colourDots)[number] = { node: button("colour"), bandTop, bandHeight };
      if (first.index === range.from) {
        colourDot.start = handles.length;
        handles.push({ kind: "start", edge: bandTop, bandHeight, band, bandTop, node: button("start") });
      }
      if (last.index === range.to - 1) {
        colourDot.end = handles.length;
        handles.push({ kind: "end", edge: bandTop + bandHeight, bandHeight, band, bandTop, node: button("end") });
      }
      colourDots.push(colourDot);
      rail.append(band);
    });
    // Two dots (with their 1px borders) and a little room between them.
    const places = placeHandles(handles, HANDLE_REACH_REM * rem, HANDLE_DOT_REM * rem + 4);
    handles.forEach(({ kind, edge, node, band, bandTop }, index) => {
      const { at, up, down } = places[index];
      node.style.top = `${at - bandTop - up}px`;
      node.style.height = `${up + down}px`;
      node.style.setProperty("--handle-dot", `${up}px`);
      // A handle pulled into its range shortens the band's line: it ends under the dot.
      const inset = Math.abs(at - edge);
      if (inset > 0) band.style.setProperty(kind === "start" ? "--band-start-inset" : "--band-end-inset", `${inset}px`);
    });
    // Every dot stands on the line: the colour dot between the handle dots, smaller where they leave little room.
    const handleRadius = (HANDLE_DOT_REM * rem) / 2 + 1;
    colourDots.forEach(({ node, bandTop, bandHeight, start, end }) => {
      const upper = start === undefined ? bandTop : places[start].at + handleRadius + DOT_GAP;
      const lower = end === undefined ? bandTop + bandHeight : places[end].at - handleRadius - DOT_GAP;
      // The border (1px on both sides) is part of the room it takes.
      const { centre, size } = placeColourDot(upper, lower - 2, COLOUR_DOT_MIN_REM * rem, COLOUR_DOT_REM * rem);
      node.style.top = `${centre + 1 - bandTop}px`;
      node.style.height = `${Math.max(size + 2, Math.min(COLOUR_GRAB_REM * rem, lower - upper))}px`;
      node.style.setProperty("--colour-dot", `${size}px`);
    });
    if (focused && !drag)
      rail.querySelector<HTMLElement>(`[data-range="${focused.range}"][data-action="${focused.action}"]`)?.focus({ preventScroll: true });
    // The text may have moved under an open palette (re-render, resize): it follows its dot.
    if (!palette.hidden) placePalette();
  }

  const schedulePaint = () => {
    if (!paintFrame)
      paintFrame = win.requestAnimationFrame(() => {
        paintFrame = 0;
        if (side !== "none") paint();
      });
  };

  function resizeRange(range: InstructionColourRange, handle: Handle, row: number): InstructionColourRange {
    return handle === "start" ? { ...range, from: Math.min(row, range.to - 1) } : { ...range, to: Math.max(row + 1, range.from + 1) };
  }

  function rowCount() {
    return rows().reduce((count, { index }) => Math.max(count, index + 1), 0);
  }

  /** Colours the text as the dragged range would, once the range differs from what is shown. */
  function previewDrag() {
    if (!drag || !onPreview) return;
    const shown = drag.previewed ?? (drag.index === undefined ? undefined : ranges()[drag.index]);
    if (sameRange(shown, drag.range)) return;
    drag.previewed = drag.range;
    onPreview(replaceColourRange(ranges(), drag.index, drag.range));
  }

  function followPointer() {
    if (!drag) return;
    if (drag.handle === "colour") {
      drag.moved ||= Math.abs(drag.y - drag.startY) > MOVE_SLOP;
      if (!drag.moved) return;
    }
    const row = rowAt(drag.y);
    if (row === undefined) return;
    if (drag.handle === "colour") {
      const original = ranges()[drag.index!];
      if (original) drag.range = moveColourRange(original, row - drag.anchor, rowCount());
    } else
      drag.range = drag.handle
        ? resizeRange(drag.range, drag.handle, row)
        : newColourRange(ranges(), Math.min(drag.anchor, row), Math.max(drag.anchor, row) + 1);
    previewDrag();
    schedulePaint();
  }

  function scrollWhileDragging() {
    if (!drag) return;
    const { top, bottom } = host.getBoundingClientRect();
    const edge = 30;
    const delta = drag.y < top + edge ? -8 : drag.y > bottom - edge ? 8 : 0;
    if (delta) {
      const before = host.scrollTop;
      host.scrollTop += delta;
      if (before !== host.scrollTop) followPointer();
    }
    scrollFrame = win.requestAnimationFrame(scrollWhileDragging);
  }

  rail.onpointerdown = (event) => {
    if (drag || event.button !== 0 || !event.isPrimary) return;
    const button = (event.target as HTMLElement).closest("button");
    const action = button?.dataset.action as Action | undefined;
    const row = rowAt(event.clientY);
    if (row === undefined) return;
    const index = action ? Number(button?.dataset.range) : undefined;
    const current = ranges();
    const range = index === undefined ? newColourRange(current, row, row + 1) : current[index];
    if (!range) return;
    // A press on the open palette's own dot closes it, as a click on it does.
    const reopens = action !== "colour" || palette.hidden || !sameRange(picked, range);
    closePalette();
    event.preventDefault();
    rail.setPointerCapture(event.pointerId);
    drag = {
      id: event.pointerId,
      y: event.clientY,
      startY: event.clientY,
      anchor: row,
      range,
      index,
      handle: action,
      opensPalette: action === "colour" && reopens,
    };
    // A new range colours its first row at once.
    previewDrag();
    schedulePaint();
    scrollFrame = win.requestAnimationFrame(scrollWhileDragging);
  };
  rail.onpointermove = (event) => {
    if (drag?.id !== event.pointerId) return;
    drag.y = event.clientY;
    followPointer();
  };
  const endDrag = (event: PointerEvent, save: boolean) => {
    if (drag?.id !== event.pointerId) return;
    const { index, range, handle, moved, opensPalette, previewed } = drag;
    drag = undefined;
    win.cancelAnimationFrame(scrollFrame);
    // A saved change re-renders the text itself; anything else takes the preview back.
    const saves = save && !(handle === "colour" && !moved);
    if (previewed && !saves) onPreview?.(undefined);
    // The colour dot pressed without moving opens the palette; a move never does.
    if (handle === "colour" && !moved) {
      if (save && opensPalette && index !== undefined) openPalette(index);
    } else if (save) onChange(replaceColourRange(ranges(), index, range));
    schedulePaint();
  };
  rail.onpointerup = (event) => {
    if (drag?.id === event.pointerId) {
      drag.y = event.clientY;
      followPointer();
    }
    endDrag(event, true);
  };
  rail.onpointercancel = (event) => endDrag(event, false);
  rail.onlostpointercapture = (event) => endDrag(event, false);

  const applyPicked = (colour?: string) => {
    if (!picked) return;
    const current = ranges();
    const index = current.findIndex((value) => sameRange(value, picked));
    if (index >= 0) {
      onChange(replaceColourRange(current, index, colour ? { ...picked, colour } : undefined));
    }
    closePalette();
    rail.focus({ preventScroll: true });
    schedulePaint();
  };

  const choices = Object.entries(textColourPalette).map(([name, colour]) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "instructions-colour-choice";
    button.style.backgroundColor = colour;
    const text = label(name[0].toUpperCase() + name.slice(1));
    button.title = text;
    button.setAttribute("aria-label", text);
    button.onclick = () => applyPicked(colour);
    return button;
  });
  const remove = doc.createElement("button");
  remove.type = "button";
  remove.className = "instructions-colour-choice instructions-colour-remove";
  remove.textContent = "×";
  const removeLabel = label("Remove");
  remove.title = removeLabel;
  remove.setAttribute("aria-label", removeLabel);
  remove.onclick = () => applyPicked();
  // A rainbow circle at the end of the row; the transparent colour input on top
  // of it opens the system picker.
  const custom = doc.createElement("label");
  custom.className = "instructions-colour-choice instructions-colour-custom";
  const customLabel = label("Custom");
  custom.title = customLabel;
  const customInput = doc.createElement("input");
  customInput.type = "color";
  customInput.setAttribute("aria-label", customLabel);
  customInput.onchange = () => applyPicked(customInput.value);
  custom.append(customInput);
  palette.append(remove, ...choices, custom);
  palette.onkeydown = (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    closePalette();
    rail.focus({ preventScroll: true });
  };

  /** The colour dot drawn now for a range: every paint replaces the rail's nodes. */
  const colourDot = (index: number) => rail.querySelector<HTMLElement>(`[data-range="${index}"][data-action="colour"]`);

  /**
   * Puts the open palette beside its colour dot, on the text's side (right of
   * a left rail, left of a right one), vertically centred on the dot and kept
   * within the visible part of the preview. Coordinates are the host's scrolled
   * content, so the palette scrolls along with its dot.
   */
  function placePalette() {
    const index = picked ? ranges().findIndex((range) => sameRange(range, picked)) : -1;
    const dot = index < 0 ? null : colourDot(index)?.getBoundingClientRect();
    if (!dot || (dot.width === 0 && dot.height === 0)) return;
    const box = host.getBoundingClientRect();
    const toContentX = (x: number) => x - box.left - host.clientLeft + host.scrollLeft;
    const gap = 2;
    if (side === "right") {
      const right = toContentX(dot.left) - gap;
      palette.style.maxWidth = `${Math.max(0, right - host.scrollLeft - 4)}px`;
      palette.style.left = `${right - palette.offsetWidth}px`;
    } else {
      const left = toContentX(dot.right) + gap;
      palette.style.left = `${left}px`;
      palette.style.maxWidth = `${Math.max(0, host.clientWidth - (left - host.scrollLeft) - 4)}px`;
    }
    const height = palette.offsetHeight;
    const centre = (dot.top + dot.bottom) / 2 - box.top - host.clientTop + host.scrollTop;
    const lowest = host.scrollTop + host.clientHeight - height;
    palette.style.top = `${Math.max(host.scrollTop, Math.min(centre - height / 2, lowest))}px`;
  }

  function openPalette(index: number) {
    const range = ranges()[index];
    if (!range || !colourDot(index)) return;
    picked = range;
    customInput.value = textColourToHex(range.colour) ?? textColourPalette.yellow;
    palette.hidden = false;
    placePalette();
    choices[0]?.focus({ preventScroll: true });
  }

  // Pointer presses are handled by the drag above; this is the keyboard's click.
  rail.onclick = (event) => {
    const node = (event.target as HTMLElement).closest("button");
    if (event.detail !== 0 || node?.dataset.action !== "colour") return;
    const index = Number(node.dataset.range);
    if (!palette.hidden && sameRange(picked, ranges()[index])) return closePalette();
    openPalette(index);
  };
  rail.onkeydown = (event) => {
    const node = (event.target as HTMLElement).closest("button");
    const action = node?.dataset.action;
    if (action === "colour" && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      // The arrows move the whole range by a row, as dragging its colour dot does.
      const index = Number(node?.dataset.range);
      const range = ranges()[index];
      if (!range) return;
      event.preventDefault();
      event.stopPropagation();
      const moved = moveColourRange(range, event.key === "ArrowUp" ? -1 : 1, rowCount());
      if (moved.from !== range.from) onChange(replaceColourRange(ranges(), index, moved));
      return;
    }
    if (action !== "start" && action !== "end") {
      if (event.target === rail && event.key === "Enter") {
        const row = rows().find(({ index }) => !ranges().some(({ from, to }) => from <= index && index < to));
        if (row) {
          event.preventDefault();
          const current = ranges();
          onChange(replaceColourRange(current, undefined, newColourRange(current, row.index, row.index + 1)));
        }
      }
      return;
    }
    const index = Number(node?.dataset.range);
    const range = ranges()[index];
    if (!range || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = event.key === "ArrowUp" ? -1 : 1;
    const row = (action === "start" ? range.from : range.to - 1) + delta;
    if (rows().some(({ index }) => index === row)) onChange(replaceColourRange(ranges(), index, resizeRange(range, action, row)));
  };

  const dismiss = (event: PointerEvent) => {
    const target = event.target as Node;
    if (!rail.contains(target) && !palette.contains(target)) closePalette();
  };
  doc.addEventListener("pointerdown", dismiss);
  let contrast = readPersistedTextColourContrast();
  const settingsChanged = () => {
    const next = readPersistedInstructionsColourRailSide();
    const nextContrast = readPersistedTextColourContrast();
    if (next === side && nextContrast === contrast) return;
    contrast = nextContrast;
    if (next === side) return schedulePaint();
    side = next;
    closePalette();
    applySide();
    schedulePaint();
  };
  win.addEventListener("pp-settings-changed", settingsChanged);
  const observer = new MutationObserver(schedulePaint);
  observer.observe(song, { childList: true, subtree: true });
  const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedulePaint);
  resize?.observe(host);
  resize?.observe(song);
  schedulePaint();
  return () => {
    doc.removeEventListener("pointerdown", dismiss);
    win.removeEventListener("pp-settings-changed", settingsChanged);
    observer.disconnect();
    resize?.disconnect();
    win.cancelAnimationFrame(paintFrame);
    win.cancelAnimationFrame(scrollFrame);
    rail.remove();
    palette.remove();
    host.classList.remove("instructions-colour-host", RIGHT_SIDE_CLASS);
  };
}
