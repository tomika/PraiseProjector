import type { PlannedPicture, InstructionPictureHost, InstructionPictureTarget, PictureUse } from "./instruction-pictures";
import { ownPicture, pictureFor } from "./instruction-pictures";
import type { SectionPass } from "./chordpro_instructions";

/** The button of a picture, and the least it is shrunk to where there is little room (rem). */
const MARK_WIDTH_REM = 2.1;
const MARK_HEIGHT_REM = 1.35;
const MIN_WIDTH_REM = 1.4;
const MIN_HEIGHT_REM = 0.85;
const GAP_PX = 4;
const HOST_CLASS = "instructions-picture-host";
/** On the host when no title stands above the song: the whole song's picture needs a line of its own. */
const UNTITLED_CLASS = "instructions-picture-host-untitled";

/** One time a section sounds, as Preview draws it (any common coordinates). */
export interface PictureMarkBlock {
  /** The section's rows, without the space before them, which `outerTop` includes. */
  readonly top: number;
  readonly bottom: number;
  readonly outerTop: number;
  /** The label lane, up to the text or a score using the lane too. */
  readonly laneLeft: number;
  readonly laneRight: number;
  /** The label's text; absent when the section shows none. */
  readonly tag?: { readonly left: number; readonly top: number; readonly bottom: number };
}

export interface PictureMarkSize {
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly gap: number;
}

/**
 * Where a section's picture goes: in the label lane at the middle of the
 * section, but never over its label. A section too low for that has it before
 * the label, or above it where the label fills the lane. `lack` is how much
 * wider the room left of the lane (`gutter`) has to be, 0 as a rule.
 */
export function placePictureMark(block: PictureMarkBlock, size: PictureMarkSize, gutter = 0) {
  const { tag, laneLeft, laneRight, top, bottom, outerTop } = block;
  const left = laneLeft - gutter;
  const inLane = (from: number, to: number, middle: number) => {
    const height = Math.min(size.height, to - from);
    const width = Math.max(size.minWidth, Math.min(size.width, laneRight - left));
    return {
      left: laneRight - width,
      top: Math.max(from, Math.min(middle - height / 2, to - height)),
      width,
      height,
      lack: Math.max(0, width - (laneRight - left)),
    };
  };
  const middle = (top + bottom) / 2;
  if (!tag) return inLane(top, bottom, middle);
  const under = tag.bottom + size.gap / 2;
  if (bottom - under >= size.minHeight) return inLane(under, bottom, middle);
  const room = tag.left - size.gap - left;
  if (room < size.minWidth && tag.top - outerTop >= size.minHeight) return inLane(outerTop, tag.top, tag.top);
  const width = Math.max(size.minWidth, Math.min(size.width, room));
  const height = Math.min(size.height, bottom - top);
  return {
    left: tag.left - size.gap - width,
    top: Math.max(top, Math.min((tag.top + tag.bottom - height) / 2, bottom - height)),
    width,
    height,
    lack: Math.max(0, width - room),
  };
}

interface MarksOptions {
  /** The Preview pane. */
  host: HTMLElement;
  /** The song drawn in it. */
  song: HTMLElement;
  pictures: InstructionPictureHost;
  uses: () => readonly PictureUse[];
  /** The times the sections sound in Preview's order (`Instructions.sectionPasses`). */
  passes: () => { readonly list: readonly SectionPass[]; readonly counts: ReadonlyMap<string, number> };
  onRemove: (section: string, pass: number) => void;
  label: (name: string) => string;
}

/** The buttons of the planned pictures over Preview: the whole song's before the title, a section's under its label. */
export function bindInstructionsPictureMarks({ host, song, pictures, uses, passes, onRemove, label }: MarksOptions) {
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  const layer = doc.createElement("div");
  layer.className = "instructions-picture-marks";
  const unplaced = doc.createElement("div");
  unplaced.className = "instructions-pictures-unplaced";
  host.append(layer, unplaced);
  host.classList.add(HOST_CLASS);

  const buttons = new Map<string, { node: HTMLButtonElement; target: InstructionPictureTarget; drawn?: string }>();
  let frame = 0;
  /** Room made left of the song. It only grows: making it may wrap the text, which must not take it back. */
  let gutter = 0;

  const isLost = (picture: PlannedPicture) => /^(?:missing|unsure)$/.test(pictures.view(picture).state);

  function note(picture: PlannedPicture) {
    const lost = isLost(picture) ? label(pictures.view(picture).state === "missing" ? "Missing" : "Unsure") : "";
    return [picture.name, lost].filter(Boolean).join(" – ");
  }

  function drawPicture(node: HTMLElement, picture: PlannedPicture | undefined, own: boolean) {
    const src = picture && pictures.view(picture).src;
    const part = doc.createElement(src ? "img" : "i");
    if (part instanceof win.HTMLImageElement) {
      part.src = src!;
      part.alt = "";
      part.draggable = false;
    } else part.className = picture && isLost(picture) ? "fa fa-exclamation-triangle" : "fa fa-image";
    node.replaceChildren(part);
    node.dataset.shows = !picture ? "none" : own ? "own" : "inherited";
  }

  function mark(key: string, target: InstructionPictureTarget, picture: PlannedPicture | undefined, own: boolean) {
    let entry = buttons.get(key);
    if (!entry) {
      const node = doc.createElement("button");
      node.type = "button";
      node.className = "instructions-picture-mark";
      const created = { node, target };
      node.onclick = (event) => {
        event.stopPropagation();
        pictures.edit(created.target);
      };
      layer.append(node);
      buttons.set(key, (entry = created));
    }
    entry.target = target;
    const { node } = entry;
    const title = [`${target.section || label("Song")}: ${label("Choose")}`, ...(picture ? [note(picture)] : [])].join("\n");
    // A redraw while the text is resized or coloured must not load the pictures again
    const drawn = JSON.stringify([title, own, picture && pictures.view(picture)]);
    if (entry.drawn === drawn) return node;
    entry.drawn = drawn;
    node.dataset.instructionsPicture = target.section;
    node.title = title;
    node.setAttribute("aria-label", title);
    drawPicture(node, picture, own);
    return node;
  }

  function textBox(node: Element) {
    const range = doc.createRange();
    range.selectNodeContents(node);
    return range.getBoundingClientRect();
  }

  function blocks() {
    const found = new Map<number, HTMLElement[]>();
    for (const node of song.querySelectorAll<HTMLElement>("[data-instruction-pass]")) {
      const pass = Number(node.dataset.instructionPass);
      const nodes = found.get(pass);
      if (nodes) nodes.push(node);
      else found.set(pass, [node]);
    }
    return found;
  }

  function measure(nodes: readonly HTMLElement[]): PictureMarkBlock | undefined {
    const first = nodes[0];
    const lane = first.querySelector(":scope > .chp-dom-tag");
    const line = first.querySelector(":scope > .chp-dom-line");
    if (!lane || !line) return undefined;
    const lineBox = line.getBoundingClientRect();
    const laneBox = lane.getBoundingClientRect();
    const text = lane.querySelector(".chp-dom-tag-text")?.getBoundingClientRect();
    return {
      top: lineBox.top,
      bottom: nodes[nodes.length - 1].getBoundingClientRect().bottom,
      outerTop: first.getBoundingClientRect().top,
      laneLeft: laneBox.left,
      laneRight: Math.min(laneBox.right, lineBox.left),
      ...(text?.width ? { tag: text } : {}),
    };
  }

  /** The title gives way to the picture before it, the song under it does not. */
  function placeTitle(row: HTMLElement, left: number, width: number) {
    row.style.transform = "";
    const box = textBox(row);
    const shift = Math.max(0, left + width + 2 * GAP_PX - box.left);
    if (shift) row.style.transform = `translateX(${shift}px)`;
    return { left: box.left + shift - 2 * GAP_PX - width, middle: (box.top + box.bottom) / 2 };
  }

  function paint() {
    const current = uses();
    const { list, counts } = passes();
    const rem = parseFloat(win.getComputedStyle(doc.documentElement).fontSize) || 16;
    const size = {
      width: MARK_WIDTH_REM * rem,
      height: MARK_HEIGHT_REM * rem,
      minWidth: MIN_WIDTH_REM * rem,
      minHeight: MIN_HEIGHT_REM * rem,
      gap: GAP_PX,
    };
    const titleRow = song.querySelector<HTMLElement>(".chp-dom-meta-row");
    host.classList.toggle(UNTITLED_CLASS, !titleRow);
    const origin = layer.getBoundingClientRect();
    const used = new Set<string>();
    const put = (key: string, node: HTMLElement, place: { left: number; top: number; width: number; height: number }) => {
      used.add(key);
      node.style.left = `${place.left - origin.left}px`;
      node.style.top = `${place.top - origin.top}px`;
      node.style.width = `${place.width}px`;
      node.style.height = `${place.height}px`;
    };

    const ofSong = ownPicture(current, "");
    const title = titleRow && placeTitle(titleRow, origin.left, size.width);
    put("song", mark("song", { section: "", passes: 0 }, ofSong, true), {
      ...size,
      left: title ? title.left : origin.left,
      top: title ? title.middle - size.height / 2 : origin.top + GAP_PX,
    });
    let lack = 0;
    for (const [index, nodes] of blocks()) {
      const place = list[index];
      // Without a name the section could not be told from the whole song
      const block = place?.section ? measure(nodes) : undefined;
      if (!block) continue;
      const { section, pass } = place;
      const ofPass = ownPicture(current, section, pass);
      const target = { section, passes: counts.get(section.toLocaleLowerCase()) ?? 0, ...(ofPass ? { pass } : {}) };
      const own = !!(ofPass ?? ownPicture(current, section));
      const position = placePictureMark(block, size, gutter);
      lack = Math.max(lack, position.lack);
      put(String(index), mark(String(index), target, pictureFor(current, section, pass), own), position);
    }
    for (const [key, { node }] of buttons) {
      if (used.has(key)) continue;
      node.remove();
      buttons.delete(key);
    }
    paintUnplaced(current, counts);
    // The song moves then, and the resize observer has everything placed again
    if (lack >= 1) host.style.setProperty("--instructions-picture-gutter", `${(gutter += Math.ceil(lack))}px`);
  }

  /** Under the song: the pictures whose section, or time of it, does not sound. */
  function paintUnplaced(current: readonly PictureUse[], counts: ReadonlyMap<string, number>) {
    unplaced.replaceChildren(
      ...current.flatMap(({ section, pass, picture }) => {
        const count = counts.get(section.toLocaleLowerCase()) ?? 0;
        if (!section || (count > 0 && pass <= count)) return [];
        const row = doc.createElement("div");
        row.title = [note(picture), label("Unplaced")].filter(Boolean).join("\n");
        const shown = doc.createElement("span");
        shown.className = "instructions-picture-mark";
        drawPicture(shown, picture, true);
        const name = doc.createElement("span");
        name.textContent = section + (pass ? ` (${pass}.)` : "");
        const remove = doc.createElement("button");
        remove.type = "button";
        remove.className = "instructions-picture-remove";
        remove.dataset.instructionsPictureRemove = section;
        remove.title = label("Remove");
        remove.setAttribute("aria-label", `${name.textContent}: ${remove.title}`);
        remove.append(Object.assign(doc.createElement("i"), { className: "fa fa-trash" }));
        remove.onclick = (event) => {
          event.stopPropagation();
          onRemove(section, pass);
        };
        row.append(shown, name, remove);
        return [row];
      })
    );
  }

  const refresh = () => {
    if (!frame)
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        paint();
      });
  };
  const observer = new MutationObserver(refresh);
  observer.observe(song, { childList: true, subtree: true });
  const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(refresh);
  resize?.observe(host);
  resize?.observe(song);
  // The colour rail's side changes the host's padding only
  win.addEventListener("pp-settings-changed", refresh);
  refresh();
  return {
    refresh,
    dispose() {
      observer.disconnect();
      resize?.disconnect();
      win.removeEventListener("pp-settings-changed", refresh);
      win.cancelAnimationFrame(frame);
      layer.remove();
      unplaced.remove();
      host.classList.remove(HOST_CLASS, UNTITLED_CLASS);
      host.style.removeProperty("--instructions-picture-gutter");
    },
  };
}
