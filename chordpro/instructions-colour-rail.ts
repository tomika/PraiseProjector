import type { InstructionColourRange } from "./chordpro_instructions";
import { readableTextColour, textColourPalette, textColourToHex } from "./text-colour";

type Handle = "start" | "end";

interface RailOptions {
  host: HTMLElement;
  song: HTMLElement;
  ranges: () => readonly InstructionColourRange[];
  onChange: (ranges: readonly InstructionColourRange[]) => void;
  label: (name: string) => string;
}

interface Drag {
  id: number;
  y: number;
  anchor: number;
  range: InstructionColourRange;
  index?: number;
  handle?: Handle;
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

export function bindInstructionsColourRail({ host, song, ranges, onChange, label }: RailOptions): () => void {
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
  host.classList.add("instructions-colour-host");
  host.append(rail, palette);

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
    bands.forEach((range, index) => {
      const first = visible.find((row) => row.index >= range.from && row.index < range.to);
      const last = visible.findLast((row) => row.index >= range.from && row.index < range.to);
      if (!first || !last) return;
      const band = doc.createElement("div");
      band.className = "instructions-colour-band";
      if (last.box.bottom - first.box.top < 32) band.classList.add("instructions-colour-band-short");
      band.style.top = `${first.box.top - top}px`;
      band.style.height = `${last.box.bottom - first.box.top}px`;
      band.style.setProperty("--instruction-colour", readableTextColour(range.colour, "#ffffff") ?? range.colour);
      const button = (action: Handle | "colour") => {
        const node = doc.createElement("button");
        node.type = "button";
        node.className = `instructions-colour-${action}`;
        node.dataset.range = String(index);
        node.dataset.action = action;
        const name = label(action === "colour" ? "Choose" : action === "start" ? "Start" : "End");
        node.setAttribute("aria-label", `${name} (${range.from + 1}–${range.to})`);
        node.title = name;
        band.append(node);
      };
      button("colour");
      if (first.index === range.from) button("start");
      if (last.index === range.to - 1) button("end");
      rail.append(band);
    });
    if (focused && !drag)
      rail.querySelector<HTMLElement>(`[data-range="${focused.range}"][data-action="${focused.action}"]`)?.focus({ preventScroll: true });
  }

  const schedulePaint = () => {
    if (!paintFrame)
      paintFrame = win.requestAnimationFrame(() => {
        paintFrame = 0;
        paint();
      });
  };

  function resizeRange(range: InstructionColourRange, handle: Handle, row: number): InstructionColourRange {
    return handle === "start" ? { ...range, from: Math.min(row, range.to - 1) } : { ...range, to: Math.max(row + 1, range.from + 1) };
  }

  function followPointer() {
    if (!drag) return;
    const row = rowAt(drag.y);
    if (row === undefined) return;
    drag.range = drag.handle
      ? resizeRange(drag.range, drag.handle, row)
      : newColourRange(ranges(), Math.min(drag.anchor, row), Math.max(drag.anchor, row) + 1);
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
    const action = button?.dataset.action;
    if (action === "colour") return;
    const row = rowAt(event.clientY);
    if (row === undefined) return;
    const index = action === "start" || action === "end" ? Number(button?.dataset.range) : undefined;
    const current = ranges();
    const range = index === undefined ? newColourRange(current, row, row + 1) : current[index];
    if (!range) return;
    closePalette();
    event.preventDefault();
    rail.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, y: event.clientY, anchor: row, range, index, handle: action as Handle | undefined };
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
    const { index, range } = drag;
    drag = undefined;
    win.cancelAnimationFrame(scrollFrame);
    if (save) onChange(replaceColourRange(ranges(), index, range));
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
    const index = current.findIndex((value) => value.from === picked!.from && value.to === picked!.to && value.colour === picked!.colour);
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

  rail.onclick = (event) => {
    const node = (event.target as HTMLElement).closest("button");
    if (node?.dataset.action !== "colour") return;
    const range = ranges()[Number(node.dataset.range)];
    if (!range) return;
    if (!palette.hidden && picked === range) return closePalette();
    picked = range;
    customInput.value = textColourToHex(range.colour) ?? textColourPalette.yellow;
    const top = node.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop;
    palette.style.top = `${top}px`;
    palette.hidden = false;
    choices[0]?.focus({ preventScroll: true });
  };
  rail.onkeydown = (event) => {
    const node = (event.target as HTMLElement).closest("button");
    const action = node?.dataset.action;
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
  const observer = new MutationObserver(schedulePaint);
  observer.observe(song, { childList: true, subtree: true });
  const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedulePaint);
  resize?.observe(host);
  resize?.observe(song);
  schedulePaint();
  return () => {
    doc.removeEventListener("pointerdown", dismiss);
    observer.disconnect();
    resize?.disconnect();
    win.cancelAnimationFrame(paintFrame);
    win.cancelAnimationFrame(scrollFrame);
    rail.remove();
    palette.remove();
    host.classList.remove("instructions-colour-host");
  };
}
