/**
 * Chord diagrams and the read-only chord dialog for the chord transition dialog.
 *
 * The song view's chord selector lives under #swipe-handler, below the modal
 * <dialog>'s top layer, so the transition dialog hosts its own. One selector
 * is shared by every dialog instance (ChordSelector registers a window resize
 * listener it never removes); its host element is moved into the open dialog
 * and detached again when the dialog closes. Its ids are distinct from the
 * song view's, which ChordSelector would otherwise also find document-wide.
 */
import { ChordDrawer, type ChordBoxType } from "../../../chordpro/chord_drawer";
import { ChordSelector } from "../../../chordpro/chord_selector";
import { getChordSystem } from "../../../chordpro/chordpro_base";
import { defaultDisplayProperties } from "../../../chordpro/chordpro_styles";
import type { ChordDetails, NoteSystemCode } from "../../../chordpro/note_system";
import { localizeTransitionChord } from "../../../chordpro/transition-instruction";
import type { NoteHitBox } from "../../../chordpro/ui_base";
import { localizeChordSelectorLabels } from "../../shared/chordSelectorLabels";

const PREFIX = "cv-transition-chordsel";
const IDS = {
  baseNoteSelector: `${PREFIX}-base`,
  bassNoteSelector: `${PREFIX}-bass`,
  modifierSelector: `${PREFIX}-modifier`,
  customSpan: `${PREFIX}-custom`,
  subscript: `${PREFIX}-subscript`,
  steps: `${PREFIX}-steps`,
  baseNoteSpan: `${PREFIX}-base-span`,
  notes: `${PREFIX}-notes`,
  musicChordBox: `${PREFIX}-music`,
  pianoChordBox: `${PREFIX}-piano`,
  guitarChordBox: `${PREFIX}-guitar`,
  applySelector: `${PREFIX}-apply`,
  closeSelector: `${PREFIX}-close`,
};

// The song view's markup (SongView.tsx CHORDSEL_MARKUP) with distinct ids. Its
// inline sizes matter: chordselector.css makes every div a 100%-wide table and
// every cell 25% wide, which would let the notation's wide SVG squeeze the
// diagram cells to nothing.
const MARKUP = `
  <button type="button" id="${IDS.closeSelector}" class="cv-transition-chordsel-close" data-pp-label-aria="Close">&times;</button>
  <table style="width: 100%">
    <tr>
      <td data-pp-label="ChordSelectorBaseNote">Base&nbsp;note</td><td><select id="${IDS.baseNoteSelector}"></select></td>
      <td data-pp-label="ChordSelectorBassNote" style="padding-left: 0.5em">Bass&nbsp;note</td><td><select id="${IDS.bassNoteSelector}"></select></td>
    </tr>
    <tr><td data-pp-label="ChordSelectorChord">Chord</td><td colspan="3"><div><label id="${IDS.customSpan}" for="${IDS.modifierSelector}"></label><select id="${IDS.modifierSelector}"></select></div></td></tr>
    <tr><td data-pp-label="ChordSelectorSymbol">Symbol</td><td colspan="3"><input id="${IDS.subscript}" type="text" /></td></tr>
    <tr><td data-pp-label="ChordSelectorSteps">Steps</td><td colspan="3"><div><label for="${IDS.steps}">1-</label><input id="${IDS.steps}" type="text" /></div></td></tr>
    <tr><td data-pp-label="ChordSelectorNotes">Notes</td><td colspan="3"><div><label id="${IDS.baseNoteSpan}"></label><input id="${IDS.notes}" type="text" /></div></td></tr>
  </table>
  <table style="width: 100%; table-layout: fixed;">
    <tr>
      <td style="height: 100px; width: 30%;"><div id="${IDS.musicChordBox}" style="max-width: 100px; display: block; overflow: hidden;"></div><input type="button" id="${IDS.applySelector}" value="OK"></td>
      <td style="height: 100px; width: 42%;"><canvas id="${IDS.pianoChordBox}"></canvas></td>
      <td style="height: 100px; width: 28%;"><canvas id="${IDS.guitarChordBox}"></canvas></td>
    </tr>
  </table>
`;

let host: HTMLDivElement | null = null;
let selector: ChordSelector | null = null;
let selectorDrawer: ChordDrawer | null = null;
let onSelectorClosed: (() => void) | null = null;

function selectorHost() {
  if (!host) {
    host = document.createElement("div");
    host.className = "chordSelector cv-transition-chordsel";
    host.style.display = "none";
    host.innerHTML = MARKUP;
    localizeChordSelectorLabels(host);
  }
  return host;
}

function sharedSelector() {
  selector ??= new ChordSelector(
    getChordSystem("G"),
    selectorHost(),
    {
      ...IDS,
      chordBoxPlayer: (type, chord, variant) => selectorDrawer?.playChordBox(type, chord, variant),
      onClose: () => {
        const closed = onSelectorClosed;
        onSelectorClosed = null;
        closed?.();
      },
    },
    (type: ChordBoxType, chord: string | ChordDetails, canvas: HTMLCanvasElement, variant: number) => {
      const hits: NoteHitBox[] = [];
      selectorDrawer?.chordBoxDraw(type, chord, canvas, variant, undefined, hits);
      return hits;
    }
  );
  return selector;
}

/** A read-only drawer in the colours of `element` and the given note system. */
function drawerFor(noteSystem: NoteSystemCode, element: Element, dark: boolean) {
  const props = defaultDisplayProperties(dark);
  const style = getComputedStyle(element);
  if (style.backgroundColor && style.backgroundColor !== "rgba(0, 0, 0, 0)") props.backgroundColor = style.backgroundColor;
  if (style.color) props.chordBoxColor = props.lineColor = style.color;
  // The selector generates the guitar layouts and parses chord names in its own
  // note system: an English B would otherwise get the German B (B flat) fingering.
  const shared = sharedSelector();
  shared.setNoteSystem(noteSystem);
  return new ChordDrawer(getChordSystem(noteSystem), shared, true, props);
}

/** Moves the shared selector into `slot` (inside the open dialog); the cleanup closes and detaches it. */
export function attachTransitionChordSelector(slot: HTMLElement): () => void {
  const element = selectorHost();
  slot.appendChild(element);
  return () => {
    closeTransitionChordDialog();
    if (element.parentElement === slot) element.remove();
  };
}

/** Opens the read-only chord dialog; `onClose` runs once when it closes. Chords are saved with English names. */
export function showTransitionChordDialog(chord: string, noteSystem: NoteSystemCode, dark: boolean, onClose: () => void) {
  const shared = sharedSelector();
  closeTransitionChordDialog();
  shared.setNoteSystem(noteSystem);
  selectorDrawer = drawerFor(noteSystem, selectorHost(), dark);
  onSelectorClosed = onClose;
  shared.showDialog(localizeTransitionChord(chord, noteSystem), true, dark);
}

export function closeTransitionChordDialog() {
  if (selector?.inModal) selector.closeDialog();
}

/** Draws the chord's guitar or piano diagram into `svg`, at twice its nominal size. False if it has none. */
export function drawTransitionChordDiagram(
  type: "GUITAR" | "PIANO",
  chord: string,
  noteSystem: NoteSystemCode,
  svg: SVGSVGElement,
  dark: boolean
): boolean {
  const drawer = drawerFor(noteSystem, svg.parentElement ?? svg, dark);
  const props = defaultDisplayProperties(dark);
  const size = type === "GUITAR" ? props.guitarChordSize : props.pianoChordSize;
  svg.setAttribute("width", String(2 * size.width));
  svg.setAttribute("height", String(2 * size.height));
  return drawer.chordBoxDrawSvg(type, localizeTransitionChord(chord, noteSystem), svg, size);
}
