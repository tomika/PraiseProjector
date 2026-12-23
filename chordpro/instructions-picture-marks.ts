import type { PlannedPicture, InstructionPictureHost, InstructionPictureTarget, PictureUse } from "./instruction-pictures";
import { ownPicture, pictureFor } from "./instruction-pictures";
import type { SectionPass } from "./chordpro_instructions";

/** The button of a picture and the room kept around it (rem). */
const MARK_WIDTH_REM = 2.1;
const MARK_HEIGHT_REM = 1.35;
const GAP_PX = 4;
const HOST_CLASS = "instructions-picture-host";
/** On the host when no title stands above the song: the whole song's picture needs a line of its own. */
const UNTITLED_CLASS = "instructions-picture-host-untitled";

/** One time a section sounds, as Preview draws it (any common coordinates). */
export interface PictureMarkBlock {
  readonly top: number;
  readonly bottom: number;
  /** Where the label lane ends; the text, or a score using the lane too, starts after it. */
  readonly laneRight: number;
  /** The label's text; absent when the section shows none. */
  readonly tag?: { readonly left: number; readonly top: number; readonly bottom: number };
  /** The first line's text, for a section without a label. */
  readonly line: { readonly top: number; readonly bottom: number };
}

/**
 * Where a section's picture goes: under its label when the section has room
 * for it there, otherwise before the label; without a label, before the first line.
 */
export function placePictureMark(block: PictureMarkBlock, size: { width: number; height: number; gap: number }) {
  const { tag, line, laneRight, top, bottom } = block;
  // A low section never lets its button reach into the next one
  const height = Math.min(size.height, bottom - top);
  const under = tag && tag.bottom + size.gap / 2;
  if (under !== undefined && under + height <= bottom) return { left: laneRight - size.width, top: under, height };
  const beside = tag ?? line;
  const centred = (beside.top + beside.bottom - height) / 2;
  return {
    left: (tag ? tag.left - size.gap : laneRight) - size.width,
    top: Math.max(top, Math.min(centred, bottom - height)),
    height,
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

/** The buttons of the planned pictures over Preview: the whole song's before the title, a section's at its label. */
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
    const text = lane.querySelector(".chp-dom-tag-text")?.getBoundingClientRect();
    // The lyrics stand at the bottom of the first line, under its chords
    const lyrics = parseFloat(win.getComputedStyle(lane).lineHeight) || lineBox.height;
    const lyricsTop = lane.getBoundingClientRect().top + (parseFloat(win.getComputedStyle(lane).paddingTop) || 0);
    return {
      top: lineBox.top,
      bottom: nodes[nodes.length - 1].getBoundingClientRect().bottom,
      laneRight: Math.min(lane.getBoundingClientRect().right, lineBox.left),
      ...(text?.width ? { tag: text } : {}),
      line: { top: lyricsTop, bottom: lyricsTop + lyrics },
    };
  }

  function paint() {
    const current = uses();
    const { list, counts } = passes();
    const rem = parseFloat(win.getComputedStyle(doc.documentElement).fontSize) || 16;
    const size = { width: MARK_WIDTH_REM * rem, height: MARK_HEIGHT_REM * rem, gap: GAP_PX };
    const titleRow = song.querySelector(".chp-dom-meta-row");
    host.classList.toggle(UNTITLED_CLASS, !titleRow);
    const origin = layer.getBoundingClientRect();
    const used = new Set<string>();
    const put = (key: string, node: HTMLElement, place: { left: number; top: number; height: number }) => {
      used.add(key);
      // A label wider than its lane must not push the button out of the pane
      node.style.left = `${Math.max(0, place.left - origin.left)}px`;
      node.style.top = `${place.top - origin.top}px`;
      node.style.width = `${size.width}px`;
      node.style.height = `${place.height}px`;
    };

    const ofSong = ownPicture(current, "");
    const title = titleRow && textBox(titleRow);
    put("song", mark("song", { section: "", passes: 0 }, ofSong, true), {
      left: title ? title.left - 2 * GAP_PX - size.width : origin.left,
      top: title ? (title.top + title.bottom - size.height) / 2 : origin.top + GAP_PX,
      height: size.height,
    });
    for (const [index, nodes] of blocks()) {
      const place = list[index];
      // Without a name the section could not be told from the whole song
      const block = place?.section ? measure(nodes) : undefined;
      if (!block) continue;
      const { section, pass } = place;
      const ofPass = ownPicture(current, section, pass);
      const target = { section, passes: counts.get(section.toLocaleLowerCase()) ?? 0, ...(ofPass ? { pass } : {}) };
      const own = !!(ofPass ?? ownPicture(current, section));
      put(String(index), mark(String(index), target, pictureFor(current, section, pass), own), placePictureMark(block, size));
    }
    for (const [key, { node }] of buttons) {
      if (used.has(key)) continue;
      node.remove();
      buttons.delete(key);
    }
    paintUnplaced(current, counts);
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
    },
  };
}
