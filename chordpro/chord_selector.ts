import { allChordInfo, all_modifiers, ChordLayoutGenerator, createChordInfo, stepsToModifier, type ChordInfo } from "./allchords";
import { ChordProChordBase, ChordSystem, getChordSystem } from "./chordpro_base";
import { ChordDetails, NoteSystemCode } from "./note_system";
import { addBackLayer } from "../common/back-navigation";
import { makeDark, makeReadonly, makeVisible } from "../common/utils";
import { abcjs, isAbcjsLoaded, loadAbcjs } from "./abcjs-lazy";
import { NoteHitBox } from "./ui_base";
import { ChordBoxType } from "./chord_drawer";

const universalNoteCodes = ["a", "a#", "b", "c", "c#", "d", "d#", "e", "f", "f#", "g", "g#"];

/** Movement (CSS px) past which a press on a diagram is a swipe, not a tap. */
const TAP_SLOP_PX = 10;

/** Horizontal extent (canvas pixels) of what is drawn over the background, which fills the canvas. */
function canvasInkSpan(canvas: HTMLCanvasElement): { left: number; right: number } | null {
  if (!canvas.width || !canvas.height) return null;
  let data: Uint8ClampedArray;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  } catch {
    return null;
  }
  const differs = (i: number) =>
    Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) + Math.abs(data[i + 3] - data[3]) > 48;
  const columnHasInk = (x: number) => {
    for (let y = 0; y < canvas.height; ++y) if (differs((y * canvas.width + x) * 4)) return true;
    return false;
  };
  let left = 0;
  while (left < canvas.width && !columnHasInk(left)) ++left;
  if (left >= canvas.width) return null;
  let right = canvas.width - 1;
  while (right > left && !columnHasInk(right)) --right;
  return { left, right: right + 1 };
}

export type ChordSelectorOptions = {
  tuning?: string;
  mode?: "SELECT" | "CREATE" | "SHOW";
  chord?: string;
  onClose?: (chord?: string) => void;
  bassNoteSelector?: string;
  baseNoteSelector?: string;
  modifierSelector?: string;
  subscript?: string;
  steps?: string;
  notes?: string;
  variationSelector?: string;
  table?: string;
  allowBassSeparation?: boolean;
  customSpan?: string;
  baseNoteSpan?: string;
  guitarChordBox?: string;
  pianoChordBox?: string;
  musicChordBox?: string;
  applySelector?: string;
  closeSelector?: string;
  /** Buttons playing the piano / guitar diagram, shown while the chord can be edited
   *  (read-only, a tap on the diagram itself plays it). */
  pianoPlaySelector?: string;
  guitarPlaySelector?: string;
  /** Plays a diagram's chord in the variant the dialog shows. */
  chordBoxPlayer?: (type: ChordBoxType, chord: ChordDetails, variant: number) => void;
  /** Lets the embedding UI confirm discarding changes without coupling this
   * shared selector to a particular dialog implementation. */
  onConfirmDiscard?: (discard: () => void) => void;
};

export class ChordSelector {
  private selBaseNote: HTMLSelectElement;
  private selBassNote: HTMLSelectElement;
  private selModifier: HTMLSelectElement;
  private subscript: HTMLInputElement | null = null;
  private steps: HTMLInputElement | null = null;
  private notes: HTMLInputElement | null = null;
  // private selVariation: HTMLSelectElement;
  // private tblNeck: HTMLTableElement;
  // private chordsCache: ChordVariations;
  private baseNoteSpan: HTMLElement | null = null;
  private customSpan: HTMLElement | null = null;
  private guitarChordBox: HTMLCanvasElement | null = null;
  private pianoChordBox: HTMLCanvasElement | null = null;
  private musicChordBox: HTMLElement | null = null;
  private selectedChordHitBox: HTMLCanvasElement | null = null;
  private swipeStartPos = 0;
  private swipeStartY = 0;
  /** The chord the diagrams show, for playing them. */
  private drawnChord: ChordDetails | null = null;
  private chordBoxPlayer?: (type: ChordBoxType, chord: ChordDetails, variant: number) => void;
  private playButtons: HTMLElement[] = [];
  private playButtonCanvases: Array<[HTMLCanvasElement | null, HTMLElement]> = [];
  /** Where the user dropped the dialog, from the visible area's top left; null: centred. */
  private viewOffset: { x: number; y: number } | null = null;
  private guitarVariant = 0;
  private pianoVariant = 0;
  private guitarHitBoxes: NoteHitBox[] = [];
  private pianoHitBoxes: NoteHitBox[] = [];
  private chordLayoutGenerator: ChordLayoutGenerator;
  private inModalState = false;
  private removeBackLayer?: () => void;
  private readOnly = false;
  /** `mode: "SHOW"` selectors stay disabled whatever a dialog's read-only state. */
  private readonly showOnly: boolean;
  private onCloseCallback?: (chord?: string) => void;
  private onCloseOnceCallback?: (chord?: string) => void;
  private onConfirmDiscard?: (discard: () => void) => void;
  private applyButton: HTMLInputElement | null = null;
  private musicChordBoxDivName = "musicChordBox";
  private darkMode = false;
  private themeRefreshHandle: number | null = null;
  private openedChord = "";

  public setConfirmDiscardHandler(handler: ((discard: () => void) => void) | undefined) {
    this.onConfirmDiscard = handler;
  }

  private normalizeChordInput(chord: string | undefined) {
    return (chord ?? "").replace(/[♯＃]/g, "#").replace(/[♭]/g, "b").replace(/\s+/g, " ").trim();
  }

  private syncCanvasSize(canvas: HTMLCanvasElement | null) {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(0, Math.round(rect.width));
    const h = Math.max(0, Math.round(rect.height));
    if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  private syncCanvasSizes() {
    this.syncCanvasSize(this.guitarChordBox);
    this.syncCanvasSize(this.pianoChordBox);
  }

  public setDarkMode(dark: boolean) {
    if (this.darkMode !== dark) this.darkMode = dark;
    if (this.inModalState) {
      this.applyTheme();
      this.drawChord(this.updateFrom());
      if (this.themeRefreshHandle != null) window.clearTimeout(this.themeRefreshHandle);
      this.themeRefreshHandle = window.setTimeout(() => {
        this.themeRefreshHandle = null;
        if (!this.inModalState) return;
        this.applyTheme();
        this.drawChord(this.updateFrom());
      }, 0);
    }
  }

  private static findOrCreateElement(name: string | null | undefined, type: string, parent: HTMLElement) {
    let element = name ? ChordSelector.findElementById(parent, name) : null;
    if (!element) {
      element = document.createElement(type);
      parent.appendChild(element);
      if (name === null) {
        element.className = parent.className;
        element.style.display = "none";
      }
    }
    return element;
  }

  private static findElementById(parent: HTMLElement, id: string): HTMLElement | null {
    if (parent.id === id) return parent;
    for (const element of Array.from(parent.querySelectorAll<HTMLElement>("[id]"))) {
      if (element.id === id) return element;
    }
    return document.getElementById(id);
  }

  private static findOrCreateSelectElement(name: string | null | undefined, parent: HTMLElement, readonly?: boolean) {
    const element = ChordSelector.findOrCreateElement(name, "select", parent) as HTMLSelectElement;
    if (element && readonly) element.disabled = true;
    return element;
  }

  private static chordLayoutGenerators = new Map<string, ChordLayoutGenerator>();

  constructor(
    public system: ChordSystem,
    readonly parent: HTMLElement,
    options: ChordSelectorOptions = {},
    private readonly chordBoxDrawer?: (type: ChordBoxType, chord: string | ChordDetails, canvas: HTMLCanvasElement, variant: number) => NoteHitBox[]
  ) {
    this.onConfirmDiscard = options.onConfirmDiscard;
    this.showOnly = options.mode === "SHOW";
    let guitarTuning = [24 + 7, 24 + 2, 12 + 10, 12 + 5, 12, 7];
    if (options.musicChordBox) {
      this.musicChordBoxDivName = options.musicChordBox;
    }
    if (options.tuning) {
      const rxFindNote = new RegExp(system.noteRegexPattern, "g");
      let m: RegExpExecArray | null,
        t: number[] | null = [];
      while ((m = rxFindNote.exec(options.tuning))) {
        const note = system.stringToNote(m.toString());
        if (note === null) {
          t = null;
          break;
        }
      }
      if (t) guitarTuning = t;
    }

    const chordLayoutGeneratorKey = guitarTuning.join("~") + "~" + options.allowBassSeparation;
    let chordLayoutGenerator = ChordSelector.chordLayoutGenerators.get(chordLayoutGeneratorKey);
    if (!chordLayoutGenerator) {
      chordLayoutGenerator = new ChordLayoutGenerator(guitarTuning, { allowBassSeparation: options.allowBassSeparation });
      ChordSelector.chordLayoutGenerators.set(chordLayoutGeneratorKey, chordLayoutGenerator);
    }
    this.chordLayoutGenerator = chordLayoutGenerator;

    this.selBassNote = ChordSelector.findOrCreateSelectElement(options.bassNoteSelector, parent, options.mode === "SHOW");
    for (const key of ["", ...this.system.baseNoteList]) {
      const o = document.createElement("option") as HTMLOptionElement;
      o.value = key;
      o.innerText = key;
      this.selBassNote.appendChild(o);
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (this.readOnly) e.preventDefault();
    };
    this.selBassNote.onkeydown = handleKeyDown;
    this.selBassNote.onchange = () => {
      if (this.selBassNote) this.updateFrom(this.selBassNote);
    };

    this.selBaseNote = ChordSelector.findOrCreateSelectElement(options.baseNoteSelector, parent, options.mode === "SHOW");
    this.selBaseNote.innerHTML = "";
    for (const key of this.system.baseNoteList) {
      const o = document.createElement("option") as HTMLOptionElement;
      o.value = key;
      o.innerText = key;
      this.selBaseNote.appendChild(o);
    }
    this.selBaseNote.onkeydown = handleKeyDown;
    this.selBaseNote.onchange = () => {
      if (this.selBaseNote) this.updateFrom(this.selBaseNote);
    };

    this.selModifier = ChordSelector.findOrCreateSelectElement(options.modifierSelector, parent, options.mode === "SHOW");
    this.selModifier.innerHTML = "";
    for (const modif of all_modifiers) {
      const o = document.createElement("option") as HTMLOptionElement;
      o.value = modif;
      o.innerText = modif;
      this.selModifier.appendChild(o);
    }
    this.selModifier.onkeydown = handleKeyDown;
    this.selModifier.onchange = () => {
      if (this.selModifier) this.updateFrom(this.selModifier);
    };

    if (options.subscript) {
      const e = ChordSelector.findElementById(parent, options.subscript);
      if (e && e instanceof HTMLInputElement)
        (this.subscript = e).onchange = () => {
          if (this.subscript) this.updateFrom(this.subscript);
        };
      if (this.subscript) this.subscript.onkeydown = handleKeyDown;
    }
    if (options.steps) {
      const e = ChordSelector.findElementById(parent, options.steps);
      if (e && e instanceof HTMLInputElement)
        (this.steps = e).onchange = () => {
          if (this.steps) this.updateFrom(this.steps);
        };
      if (this.steps) this.steps.onkeydown = handleKeyDown;
    }
    if (options.notes) {
      const e = ChordSelector.findElementById(parent, options.notes);
      if (e && e instanceof HTMLInputElement)
        (this.notes = e).onchange = () => {
          if (this.notes) this.updateFrom(this.notes);
        };
      if (this.notes) this.notes.onkeydown = handleKeyDown;
    }
    if (options.guitarChordBox) {
      this.guitarChordBox = ChordSelector.findElementById(parent, options.guitarChordBox) as HTMLCanvasElement;
      //if (this.guitarChordBox) this.guitarChordBox.onclick = (e) => this.clickHandler(this.guitarHitBoxes, e);
    }
    if (options.pianoChordBox) {
      this.pianoChordBox = ChordSelector.findElementById(parent, options.pianoChordBox) as HTMLCanvasElement;
      //if (this.pianoChordBox) this.pianoChordBox.onclick = (e) => this.clickHandler(this.pianoHitBoxes, e);
    }
    if (options.musicChordBox) this.musicChordBox = ChordSelector.findElementById(parent, options.musicChordBox);

    /*
        this.selVariation = ChordSelector.findOrCreateSelectElement(options.variationSelector, parent_div, options.mode === "SHOW");
        this.selVariation.className = parent_div.className;
        this.selVariation.onchange = () => this.updateNeck(false);

        this.tblNeck = ChordSelector.findOrCreateElement(options.table, "table", parent_div) as HTMLTableElement;
        this.tblNeck.className = parent_div.className;
        parent_div.appendChild(this.tblNeck);
        */

    if (options.baseNoteSpan) this.baseNoteSpan = ChordSelector.findElementById(parent, options.baseNoteSpan);

    if (options.customSpan) this.customSpan = ChordSelector.findElementById(parent, options.customSpan);

    if (this.chordBoxDrawer && (this.guitarChordBox || this.pianoChordBox)) {
      const onresize = () => this.drawChord(this.updateFrom(), true);
      if (window.addEventListener) window.addEventListener("resize", onresize);
    }

    if (options.onClose) this.onCloseCallback = options.onClose;

    if (options.closeSelector) {
      const elem = ChordSelector.findElementById(parent, options.closeSelector);
      if (elem) elem.onclick = () => this.closeDialog(false, true);
    }

    if (options.applySelector) {
      this.applyButton = ChordSelector.findElementById(parent, options.applySelector) as HTMLInputElement;
      if (this.applyButton) this.applyButton.onclick = () => this.closeDialog(true);
    } else this.applyButton = null;

    this.chordBoxPlayer = options.chordBoxPlayer;
    const bindPlayButton = (id: string | undefined, canvas: () => HTMLCanvasElement | null) => {
      const button = id ? ChordSelector.findElementById(parent, id) : null;
      if (!button) return;
      button.onclick = () => this.playChordBox(canvas());
      this.playButtons.push(button);
      this.playButtonCanvases.push([canvas(), button]);
    };
    bindPlayButton(options.pianoPlaySelector, () => this.pianoChordBox);
    bindPlayButton(options.guitarPlaySelector, () => this.guitarChordBox);

    const titleBar = parent.querySelector<HTMLElement>(".chordSelector-titlebar");
    if (titleBar) this.bindTitleBarDrag(titleBar);

    setTimeout(() => {
      if (options.chord) this.updateForm(options.chord);
      else this.updateFrom(this.selBaseNote);
    }, 20);

    parent.onmouseup = (e) => this.onMouseUp(e);
    parent.onmousedown = (e) => this.onMouseDown(e);
    parent.onmouseleave = (e) => this.onMouseLeave(e);

    const touchHandler = (e: TouchEvent) => this.touchHandler(e);
    if (parent.addEventListener) {
      // Use capture phase but don't prevent default for form elements
      // The touchHandler will check for form elements and skip processing
      parent.addEventListener("touchstart", touchHandler, { capture: true, passive: false });
      parent.addEventListener("touchmove", touchHandler, { capture: true, passive: false });
      parent.addEventListener("touchend", touchHandler, { capture: true, passive: false });
      parent.addEventListener("touchcancel", touchHandler, { capture: true, passive: false });
    }
  }

  setNoteSystem(system: NoteSystemCode | ChordSystem) {
    if (!(system instanceof ChordSystem)) system = getChordSystem(system);

    if (this.system !== system) {
      this.system = system;

      const notes = this.system.baseNoteList;
      if (this.selBassNote)
        for (let i = 1; i < this.selBassNote.options.length; ++i) {
          const o = this.selBassNote.options[i];
          o.innerText = o.value = notes[i - 1];
        }

      if (this.selBaseNote)
        for (let i = 0; i < this.selBaseNote.options.length; ++i) {
          const o = this.selBaseNote.options[i];
          o.innerText = o.value = notes[i];
        }
    }
  }

  private touchHandler(event: TouchEvent) {
    if (event.changedTouches.length !== 1) return;

    const shouldUseNativeTouch = (element: EventTarget | null) => {
      if (!(element instanceof HTMLElement)) return false;
      const tagName = element.tagName.toUpperCase();
      if (tagName === "SELECT" || tagName === "OPTION" || tagName === "INPUT" || tagName === "BUTTON") return true;
      return false;
    };

    // Skip touch-to-mouse conversion for form elements that need native touch handling
    // (select dropdowns, inputs, buttons need native touch to work properly on mobile)
    // Check both direct target and composed path for form elements
    if (shouldUseNativeTouch(event.target)) return;

    // Also check composed path for nested elements
    const path = event.composedPath?.() || [];
    for (const el of path) {
      if (shouldUseNativeTouch(el)) return;
    }

    const touches = event.changedTouches,
      first = touches[0];
    let type = "";
    switch (event.type) {
      case "touchstart":
        type = "mousedown";
        break;
      case "touchmove":
        type = "mousemove";
        break;
      case "touchend":
        type = "mouseup";
        break;
      default:
        return;
    }

    const simulatedEvent = document.createEvent("MouseEvent");
    simulatedEvent.initMouseEvent(
      type,
      true,
      true,
      window,
      1,
      first.screenX,
      first.screenY,
      first.clientX,
      first.clientY,
      false,
      false,
      false,
      false,
      0 /*left*/,
      null
    );

    event.stopPropagation();
    event.preventDefault();
    first.target.dispatchEvent(simulatedEvent);
  }

  onMouseLeave(_e: MouseEvent) {
    this.selectedChordHitBox = null;
  }

  private getChordElementByPos(x: number, y: number) {
    for (const box of [this.guitarChordBox, this.pianoChordBox]) {
      const rect = box?.getBoundingClientRect();
      if (rect && rect.x <= x && x <= rect.x + rect.width && rect.y <= y && y <= rect.y + rect.height) return box;
    }
    return null;
  }

  private onMouseDown(e: MouseEvent) {
    this.selectedChordHitBox = this.getChordElementByPos(e.clientX, e.clientY);
    this.swipeStartPos = this.selectedChordHitBox ? e.clientX : 0;
    this.swipeStartY = e.clientY;
  }

  private onMouseUp(e: MouseEvent) {
    if (this.selectedChordHitBox) {
      const hit = this.getChordElementByPos(e.clientX, e.clientY);
      const rect = this.selectedChordHitBox.getBoundingClientRect();
      let offset = e.clientX - this.swipeStartPos;
      // A swipe switches the layout; only a press that stayed put is a tap.
      const tap = hit === this.selectedChordHitBox && Math.abs(offset) <= TAP_SLOP_PX && Math.abs(e.clientY - this.swipeStartY) <= TAP_SLOP_PX;
      if (hit !== this.selectedChordHitBox || Math.abs(offset) >= rect.width / 3) {
        offset = offset > 0 ? 1 : -1;
        if (this.selectedChordHitBox === this.guitarChordBox) this.guitarVariant += offset;
        else if (this.selectedChordHitBox === this.pianoChordBox) this.pianoVariant += offset;
        this.drawChord(this.updateFrom());
      } else if (!this.readOnly && hit === this.selectedChordHitBox) {
        if (hit === this.guitarChordBox) this.clickHandler(this.guitarHitBoxes, e);
        else if (hit === this.pianoChordBox) this.clickHandler(this.pianoHitBoxes, e);
      } else if (this.readOnly && tap) this.playChordBox(hit);
      this.selectedChordHitBox = hit;
      this.swipeStartPos = 0;
    }
  }

  /** Plays the chord of a diagram in the variant it shows. */
  private playChordBox(canvas: HTMLCanvasElement | null) {
    if (!canvas || !this.drawnChord || !this.chordBoxPlayer) return;
    if (canvas === this.guitarChordBox) this.chordBoxPlayer("GUITAR", this.drawnChord, this.guitarVariant);
    else if (canvas === this.pianoChordBox) this.chordBoxPlayer("PIANO", this.drawnChord, this.pianoVariant);
  }

  get inModal() {
    // A dialog element hidden by something else than closeDialog is no open
    // dialog: an editor must not keep ignoring the song for it.
    if (this.inModalState && this.parent.style.display === "none") {
      this.inModalState = false;
      this.stopFollowingViewport();
    }
    return this.inModalState;
  }

  get tuning() {
    return this.chordLayoutGenerator.tuning;
  }

  genChordLayoutsFromChordString(chord: string | ChordDetails, capo: number = 0) {
    const info = this.system.chordDetails(chord);
    if (info) {
      this.chordLayoutGenerator.capo = capo;
      const layouts = this.chordLayoutGenerator.genChordLayouts(info.baseNote, info.bassNote, info.chordInfo);
      if (layouts.length) return layouts;
      return this.chordLayoutGenerator.genChordLayouts(info.baseNote, info.bassNote, info.chordInfo, new Set<string>());
    }
    return null;
  }

  private clickHandler(boxes: NoteHitBox[], event: MouseEvent) {
    const x = event.offsetX,
      y = event.offsetY;
    for (const box of boxes)
      if (box.x <= x && box.y <= y && x < box.x + box.width && y < box.y + box.height) {
        this.toggleNote(box.note, box.param);
        break;
      }
  }

  private toggleNote(note: number, param?: number) {
    note = ((note % 12) + 12) % 12;
    if (param) param = ((param % 12) + 12) % 12;
    if (note !== this.selBaseNote.selectedIndex) {
      let currentNotes: number[] | undefined;
      if (this.notes) {
        currentNotes = [this.system.baseNoteList.indexOf(this.currentBaseNote)];
        if (this.notes.value.trim())
          for (const n of this.notes.value.trim().split("-")) {
            const c = this.system.stringToNote(n);
            if (c === null) {
              currentNotes = undefined;
              break;
            }
            currentNotes.push(c);
          }
      }
      if (!currentNotes) {
        const chord = this.system.identifyChord(this.currentBaseNote + this.currentModifier);
        if (chord) currentNotes = this.system.chordNotes(chord);
      }
      if (currentNotes) {
        if (param === undefined) {
          const filtered = currentNotes.filter((n) => n % 12 !== note);
          if (filtered.length === currentNotes.length) currentNotes.push(note);
          else currentNotes = filtered;
        } else {
          currentNotes = currentNotes.filter((n) => n % 12 !== param);
          if (param !== note && currentNotes.indexOf(note) < 0) currentNotes.push(note);
        }
        const notes = currentNotes.map((n) => this.system.baseNoteList[n % 12]);
        const steps = this.system.convertNotesToSteps(notes.join("-"), true);
        if (steps) {
          const modifier = stepsToModifier(steps);
          if (modifier != null) {
            let s = this.currentBaseNote + modifier;
            if (this.selBassNote && this.selBassNote.selectedIndex > 0) s += "/" + this.system.baseNoteList[this.selBassNote.selectedIndex - 1];
            this.updateForm(s);
          }
        } else if (this.notes) {
          const baseNoteStr = this.currentBaseNote;
          this.notes.value = notes.filter((n) => n !== baseNoteStr).join("-");
          this.guitarVariant = this.pianoVariant = 0;
        }
      }
    }
  }

  private identifyChord(chord: string, createUnknown?: boolean) {
    chord = this.normalizeChordInput(chord);
    let info = this.system.identifyChord(chord);
    if (!info && createUnknown) {
      let desc: string | null = null;
      const cpcb = new ChordProChordBase(this.system, chord);
      const baseNote = cpcb.baseNote || this.currentBaseNote;
      if (this.notes) desc = this.system.convertNotesToSteps([baseNote, ...this.notes.value.split("-")].join("-"));
      if (!desc && this.steps) desc = ["1", ...this.steps.value.split("-")].join("-");
      let chordInfo: ChordInfo | undefined;
      try {
        if (desc) chordInfo = createChordInfo(desc, "?", ["?"]);
      } catch {
        // Typed steps that are no degrees ("x5"): nothing to draw.
      }
      if (chordInfo)
        info = {
          baseNote: this.system.baseNoteList.indexOf(baseNote),
          bassNote: cpcb.bassNote ? this.system.baseNoteList.indexOf(cpcb.bassNote) : null,
          subscript: cpcb.symbol,
          label: "",
          chordInfo,
        };
    }
    return info;
  }

  private applyTheme() {
    makeDark(this.parent, this.darkMode);
    if (this.guitarChordBox) {
      this.guitarChordBox.style.filter = "";
    }
    if (this.pianoChordBox) {
      this.pianoChordBox.style.filter = "";
    }
    if (this.musicChordBox) {
      makeDark(this.musicChordBox, this.darkMode);
      for (const div of Array.from(this.musicChordBox.getElementsByTagName("div"))) makeDark(div, this.darkMode);
    }
  }

  drawChord(desc: string, resize_only = false) {
    const chord = this.identifyChord(desc, true);
    if (!chord) return;
    this.drawnChord = chord;

    if (!resize_only && this.musicChordBox) {
      let hasLowRegNote = false;
      const universalNoteCode = (n: number) => {
        const m = n % 12;
        const u = universalNoteCodes[m];
        if (m >= 3) return u;
        hasLowRegNote = true;
        return u.toUpperCase();
      };
      const notes = this.system.chordNotes(chord, true);
      if (chord.bassNote != null) {
        const index = notes.indexOf(chord.bassNote);
        if (index >= 0) notes.splice(index, 1);
      }
      const abcformat = (code: string) => (code.endsWith("#") ? "^" + code.substring(0, code.length - 1) : code);
      const keys = notes.map((n) => abcformat(universalNoteCode(n)));
      if (chord.bassNote != null) {
        const suffix = hasLowRegNote ? "," : "";
        keys.push(abcformat(universalNoteCode(chord.bassNote)).toUpperCase() + suffix);
      }
      const drawMusicBox = () => {
        abcjs().renderAbc(this.musicChordBox ?? this.musicChordBoxDivName, "[" + keys.join("") + "]2");
        this.applyTheme();
      };
      if (isAbcjsLoaded()) drawMusicBox();
      else
        void loadAbcjs()
          .then(drawMusicBox)
          .catch(() => {});
    }
    if (this.guitarChordBox && this.chordBoxDrawer)
      this.guitarHitBoxes = this.chordBoxDrawer("GUITAR", chord, this.guitarChordBox, this.guitarVariant);
    if (this.pianoChordBox && this.chordBoxDrawer) this.pianoHitBoxes = this.chordBoxDrawer("PIANO", chord, this.pianoChordBox, this.pianoVariant);
    this.alignPlayButtons();
  }

  /*
    private chordVariantAvailability(name: string) {
        if (this.chordsCache.hasOwnProperty(name)) return "AVAILABLE";
        if (this.chordsCache.hasOwnProperty(name + "*")) return "SIMPLIFIED";
        return "UNAVAILABLE";
    }

    private updateOptionByAvailability(name: string, option: HTMLOptionElement, label: string) {
        switch (this.chordVariantAvailability(name)) {
            case "AVAILABLE":
                option.disabled = false;
                option.innerText = label;
                break;
            case "SIMPLIFIED":
                option.disabled = false;
                option.innerText = label + "*";
                break;
            case "UNAVAILABLE":
                option.disabled = true;
                option.innerText = label;
                break;
        }
    }
    private updateChordVariantSelectors() {
        for (let i = 0; i < this.selModifier.options.length; ++i) {
            const o = this.selModifier.options[i];
            this.updateOptionByAvailability(o.value, o, o.value);
        }
    }
    private updateChordsCache() {
        const bassNote = this.selBassNote.selectedIndex === 0 ? null : this.selBassNote.selectedIndex - 1;
        this.chordsCache = this.chordLayoutGenerator.genAllChordVariationForKey(this.selBaseNote.selectedIndex, bassNote);
        this.updateChordVariantSelectors();
    }

    private updateVariations() {
        const count = this.getCachedChordLayoutsByName(this.selModifier.value).length;
        if (count < this.selVariation.options.length)
            for (let i = this.selVariation.options.length - 1; i >= count; --i)
                this.selVariation.options.remove(i);
        else for (let i = this.selVariation.options.length; i < count;) {
            const o = document.createElement("option") as HTMLOptionElement;
            o.innerText = o.value = (++i).toString();
            this.selVariation.appendChild(o);
        }
        this.selVariation.selectedIndex = 0;
    }
    */
  private setBaseNote(note: number) {
    this.selBaseNote.selectedIndex = note;
    if (this.baseNoteSpan) this.baseNoteSpan.innerText = this.system.baseNoteList[this.selBaseNote.selectedIndex] + "-";
  }

  private updateForm(chord: string) {
    chord = this.normalizeChordInput(chord);
    const info = this.identifyChord(chord, true);
    if (info) {
      this.setBaseNote(info.baseNote);
      if (this.selBassNote) this.selBassNote.selectedIndex = (info.bassNote ?? -1) + 1;
      this.selectChordByName(info.chordInfo.name);
      if (this.subscript) {
        if (info.chordInfo.symbols.indexOf(this.subscript.value) < 0) this.subscript.value = info.subscript;
        if (info.label) this.subscript.classList.remove("invalidInput");
        else this.subscript.classList.add("invalidInput");
      }
      if (this.steps) this.steps.value = info.chordInfo.desc.replace(/^1-/g, "");
      if (this.notes)
        this.notes.value = this.system
          .chordNotes(info)
          .slice(1)
          .map((n) => this.system.baseNoteList[n % 12])
          .join("-");
      this.drawChord(chord);
      if (this.steps) this.steps.classList.remove("invalidInput");
      if (this.notes) this.notes.classList.remove("invalidInput");
    }
    if (this.applyButton) this.applyButton.disabled = !this.identifyChord(chord)?.chordInfo;
    return info;
  }

  private get currentBaseNote() {
    return this.system.baseNoteList[this.selBaseNote.selectedIndex];
  }

  private get currentModifier() {
    return this.subscript?.value || "";
  }

  private selectChordByName(name: string) {
    if (name.startsWith("Custom ")) {
      if (this.customSpan) this.customSpan.innerText = "Custom";
      name = name.substr(7);
    } else if (this.customSpan) this.customSpan.innerText = "";
    if (this.selModifier)
      for (let i = 0; i < allChordInfo.length; ++i)
        if (allChordInfo[i].name === name) {
          this.selModifier.selectedIndex = i;
          break;
        }
  }

  private updateFrom(updated?: HTMLElement) {
    if (updated) this.guitarVariant = this.pianoVariant = 0;
    let chord = "";
    if (updated === this.selBaseNote) {
      chord = this.currentBaseNote + this.currentModifier;
    } else if (updated === this.selBassNote) {
      chord = this.currentBaseNote + this.currentModifier;
    } else if (updated === this.selModifier) {
      const modifier = allChordInfo[this.selModifier.selectedIndex].symbols[0];
      if (this.subscript) this.subscript.value = modifier;
      if (this.customSpan) this.customSpan.innerText = "";
      chord = this.currentBaseNote + modifier;
    } else if (updated === this.subscript) {
      chord = this.currentBaseNote + this.subscript.value;
      const info = this.identifyChord(chord);
      if (info) {
        if (this.customSpan && info.chordInfo.name.startsWith("Custom")) this.customSpan.innerText = "Custom";
        this.subscript.classList.remove("invalidInput");
      } else this.subscript.classList.add("invalidInput");
    } else if (updated === this.steps || updated === this.notes) {
      let steps = "";
      if (updated === this.notes) {
        const tmp = this.system.convertNotesToSteps(this.currentBaseNote + "-" + this.notes.value);
        if (!tmp) {
          this.notes.classList.add("invalidInput");
          this.drawChord("?");
          if (this.applyButton) this.applyButton.disabled = true;
          return chord;
        }
        steps = tmp;
      } else if (this.steps) steps = "1-" + this.steps.value;
      const modifier = stepsToModifier(steps);
      if (modifier !== null) {
        if (this.subscript) this.subscript.value = modifier;
        chord = this.currentBaseNote + modifier;
        const info = this.identifyChord(chord);
        if (info) this.selectChordByName(info.chordInfo.name);
        if (this.subscript) this.subscript.classList.remove("invalidInput");
        if (this.steps) this.steps.classList.remove("invalidInput");
      } else {
        updated.classList.add("invalidInput");
        this.drawChord("?");
      }
    } else chord = this.currentBaseNote + this.currentModifier;
    if (chord) {
      if (this.selBassNote.selectedIndex > 0) {
        const bassNote = this.system.baseNoteList[this.selBassNote.selectedIndex - 1];
        if (bassNote !== this.currentBaseNote) chord += "/" + bassNote;
      }
      this.updateForm(chord);
    }
    if (this.applyButton) this.applyButton.disabled = !this.identifyChord(chord)?.chordInfo;
    return chord;
  }

  /**
   * Who opened the dialog (an editor), for the host's drawing, playing and
   * closing callbacks: several editors share one dialog element, and the one
   * that last took a call need not be the one the dialog belongs to.
   */
  owner: object | null = null;

  showDialog(chord: string, readOnly: boolean, dark: boolean, onCloseOnce?: (chord?: string) => void, owner?: object) {
    this.owner = owner ?? null;
    this.inModalState = true;
    this.darkMode = dark;
    this.onCloseOnceCallback = onCloseOnce;

    this.readOnly = !!readOnly;
    // The title says what the dialog is for: editing the chord, or showing it.
    this.parent.classList.toggle("chordSelector-readonly", this.readOnly);
    // The `readonly` class alone is not styled anywhere: the fields themselves
    // must refuse pointer edits too, not only the keyboard (see handleKeyDown).
    for (const select of [this.selBaseNote, this.selBassNote, this.selModifier]) {
      makeReadonly(select, this.readOnly);
      select.disabled = this.readOnly || this.showOnly;
    }
    for (const input of [this.subscript, this.steps, this.notes]) {
      if (!input) continue;
      makeReadonly(input, this.readOnly);
      input.readOnly = this.readOnly;
    }
    if (this.applyButton) makeVisible(this.applyButton, !this.readOnly);
    for (const button of this.playButtons) makeVisible(button, !this.readOnly && !!this.chordBoxPlayer);

    // Laid out but not shown until it stands at its final place: its size, and
    // with it the place, settles only with the canvas sizes below.
    this.parent.style.visibility = "hidden";
    this.parent.style.display = "block";
    this.parent.style.filter = "";
    this.applyTheme();

    chord = this.normalizeChordInput(chord);
    if (chord) this.updateForm(chord);
    this.openedChord = this.normalizeChord(this.updateFrom());
    this.syncCanvasSizes();
    this.placeInView();
    // The song may scroll under it (and the window resize): it stays where it stands.
    window.addEventListener("scroll", this.handleViewportChange, { capture: true, passive: true });
    window.addEventListener("resize", this.handleViewportChange);
    // Esc closes it like its × (a changed chord asks first). Captured, so the
    // page's own Esc handlers (clearing the projected section) never see it.
    window.addEventListener("keydown", this.handleEscape, true);
    this.removeBackLayer?.();
    this.removeBackLayer = addBackLayer(() => this.closeDialog(false, true));

    // When opening from a hidden state (or inside another modal), CSS layout can settle one
    // or two frames later. Re-sync intrinsic canvas sizes to avoid crushed chord charts.
    requestAnimationFrame(() => {
      if (!this.inModalState) return;
      this.syncCanvasSizes();
      const refreshed = this.updateFrom();
      if (refreshed) this.drawChord(refreshed, false);
      this.placeInView();
      this.alignPlayButtons();
      this.parent.style.visibility = "";
    });
  }

  /** The visible part (viewport coordinates) of the dialog's scrolling and clipping ancestors. */
  private visibleArea() {
    let left = 0;
    let top = 0;
    let right = window.innerWidth;
    let bottom = window.innerHeight;
    for (let node = this.parent.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const rect = node.getBoundingClientRect();
      const scaleX = node.offsetWidth ? rect.width / node.offsetWidth : 1;
      const scaleY = node.offsetHeight ? rect.height / node.offsetHeight : 1;
      const clientLeft = rect.left + node.clientLeft * scaleX;
      const clientTop = rect.top + node.clientTop * scaleY;
      left = Math.max(left, clientLeft);
      top = Math.max(top, clientTop);
      right = Math.min(right, clientLeft + node.clientWidth * scaleX);
      bottom = Math.min(bottom, clientTop + node.clientHeight * scaleY);
    }
    return right > left && bottom > top ? { left, top, right, bottom } : null;
  }

  /**
   * An absolutely placed dialog sits in its containing block, which in an
   * editor is the whole song: centred there it would lie outside the visible
   * part of a long, scrolled song, and it would scroll away with the song. It
   * is placed in the visible area instead (centred until the user drags it by
   * its title, then where it was dropped), kept inside it (a dialog taller or
   * wider than the area keeps its top or left edge in view), and placed again
   * whenever the song scrolls, so it stands still on the screen. A fixed
   * dialog is the viewport's and keeps its stylesheet place.
   */
  private placeInView() {
    const dialog = this.parent;
    dialog.style.left = "";
    dialog.style.top = "";
    dialog.style.transform = "";
    if (getComputedStyle(dialog).position !== "absolute") return;
    const container = dialog.offsetParent;
    if (!(container instanceof HTMLElement)) return;
    const area = this.visibleArea();
    if (!area) return;

    // Placed by its top left corner: the stylesheet's -50% translate is dropped.
    dialog.style.transform = "none";
    const size = dialog.getBoundingClientRect();
    let x = this.viewOffset ? area.left + this.viewOffset.x : (area.left + area.right - size.width) / 2;
    let y = this.viewOffset ? area.top + this.viewOffset.y : (area.top + area.bottom - size.height) / 2;
    x = Math.max(area.left, Math.min(x, area.right - size.width));
    y = Math.max(area.top, Math.min(y, area.bottom - size.height));
    if (this.viewOffset) this.viewOffset = { x: x - area.left, y: y - area.top };
    // The containing block may be CSS-scaled (the client view scales its song).
    const box = container.getBoundingClientRect();
    const scaleX = container.offsetWidth ? box.width / container.offsetWidth : 1;
    const scaleY = container.offsetHeight ? box.height / container.offsetHeight : 1;
    dialog.style.left = `${(x - box.left) / (scaleX || 1) - container.clientLeft + container.scrollLeft}px`;
    dialog.style.top = `${(y - box.top) / (scaleY || 1) - container.clientTop + container.scrollTop}px`;
  }

  /** Lets the dialog be moved by its title bar, inside the visible area. */
  private bindTitleBarDrag(titleBar: HTMLElement) {
    titleBar.addEventListener("pointerdown", (down: PointerEvent) => {
      if (!down.isPrimary || down.button !== 0) return;
      if (down.target instanceof Element && down.target.closest("button, input")) return;
      const area = this.visibleArea();
      if (!area) return;
      const rect = this.parent.getBoundingClientRect();
      const grab = { x: down.clientX - rect.left, y: down.clientY - rect.top };
      // Neither a text selection nor the host's page scroll or turn.
      down.preventDefault();
      down.stopPropagation();
      try {
        titleBar.setPointerCapture(down.pointerId);
      } catch {
        // A pointer that is already gone: the moves below still arrive.
      }
      const move = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        const current = this.visibleArea();
        if (!current) return;
        this.viewOffset = { x: e.clientX - grab.x - current.left, y: e.clientY - grab.y - current.top };
        this.placeInView();
      };
      const end = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        titleBar.removeEventListener("pointermove", move);
        titleBar.removeEventListener("pointerup", end);
        titleBar.removeEventListener("pointercancel", end);
      };
      titleBar.addEventListener("pointermove", move);
      titleBar.addEventListener("pointerup", end);
      titleBar.addEventListener("pointercancel", end);
    });
  }

  /**
   * Centres each play button under the ink of its diagram: the diagram is
   * centred in its canvas, but its drawing is not symmetric (the guitar's fret
   * numbers, the piano's varying keys).
   */
  private alignPlayButtons() {
    for (const [canvas, button] of this.playButtonCanvases) {
      button.style.transform = "";
      if (!canvas || button.classList.contains("hidden") || !this.inModalState) continue;
      const canvasRect = canvas.getBoundingClientRect();
      const buttonRect = button.getBoundingClientRect();
      const ink = canvasInkSpan(canvas);
      if (!ink || canvasRect.width <= 0 || buttonRect.width <= 0) continue;
      const pxPerUnit = canvasRect.width / canvas.width;
      const inkCenter = canvasRect.left + ((ink.left + ink.right) / 2) * pxPerUnit;
      // The dialog may sit in a CSS-scaled song (client view).
      const scale = button.offsetWidth ? buttonRect.width / button.offsetWidth : 1;
      const shift = (inkCenter - (buttonRect.left + buttonRect.width / 2)) / (scale || 1);
      if (Math.abs(shift) >= 0.5) button.style.transform = `translateX(${Math.round(shift)}px)`;
    }
  }

  private readonly handleViewportChange = () => {
    if (this.inModalState) this.placeInView();
  };

  private stopFollowingViewport() {
    window.removeEventListener("scroll", this.handleViewportChange, { capture: true });
    window.removeEventListener("resize", this.handleViewportChange);
    window.removeEventListener("keydown", this.handleEscape, true);
    this.removeBackLayer?.();
    this.removeBackLayer = undefined;
  }

  private readonly handleEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || !this.inModal) return;
    // Another dialog over this one (the discard question) answers its own Esc.
    const target = event.target instanceof Element ? event.target : null;
    const container = target?.closest(".modal, dialog");
    if (container && !container.contains(this.parent)) return;
    event.preventDefault();
    event.stopPropagation();
    this.closeDialog(false, true);
  };

  private normalizeChord(chord: string | undefined) {
    return this.normalizeChordInput(chord).replace(/\s+/g, "");
  }

  private hasUnsavedChanges(currentChord: string) {
    if (this.readOnly) return false;
    return this.normalizeChord(currentChord) !== this.openedChord;
  }

  closeDialog(apply?: boolean, confirmDiscard = false) {
    if (!this.inModalState) return;
    const chord = this.updateFrom();
    if (!apply && confirmDiscard && this.hasUnsavedChanges(chord)) {
      this.onConfirmDiscard?.(() => this.closeDialog(false, false));
      return;
    }
    if (this.themeRefreshHandle != null) {
      window.clearTimeout(this.themeRefreshHandle);
      this.themeRefreshHandle = null;
    }
    const details = this.identifyChord(chord);
    const selected = apply && details ? chord : undefined;
    const once = this.onCloseOnceCallback;
    this.onCloseOnceCallback = undefined;
    if (once) once(selected);
    if (this.onCloseCallback) this.onCloseCallback(selected);
    this.stopFollowingViewport();
    this.parent.style.display = "none";
    this.parent.style.visibility = "";
    this.inModalState = false;
    this.openedChord = "";
    this.owner = null;
  }
}
