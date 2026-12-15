import {
  CHORDFORMAT_BB,
  CHORDFORMAT_LCMOLL,
  CHORDFORMAT_NOMMOL,
  CHORDFORMAT_NOCHORDS,
  CHORDFORMAT_SUBSCRIPT,
  ChordProEditorEventHandlers,
  ChordProEditor,
  ChordProEditorOptions,
  HighlightingParams,
  InstructionsRenderMode,
} from "./chordpro_editor";
import type { ChordProFlowOptions, SectionRepeatCount } from "./chordpro_editor";
import { getChordSystem, ChordSystem, ChordProDocument } from "./chordpro_base";
import { ChordSelector } from "./chord_selector";
import { getAllKnownChordModifier as collectKnownChordModifiers, getChordFindAndSplitPattern as collectChordPattern } from "./praiseprojector";
import { ChordDetails, NoteSystemCode } from "./note_system";
import * as clipboard from "./clipboard";
import { ChordBoxType } from "./chord_drawer";
import { NoteHitBox } from "./ui_base";
import type { ChordProStylesSettings } from "./chordpro_styles";
import type { AbcDisplayMode, CommentDisplayMode } from "./render/display-plan";
import { setHostLayoutWidth, type LayoutProbe } from "./render/dom-song-renderer";
import type { ColumnBreak } from "./layout/column-split";
import type { AbcRange } from "../common/pp-types";

const NOTE_SYSTEM_CODE: NoteSystemCode = "G";

let activeEditor: ChordProEditor | null = null;
let activeEditorDiv: HTMLDivElement | null = null;
const editors = new Map<HTMLDivElement, ChordProEditor>();
// A page flip temporarily reparents the visible client-view page under <body>.
// Remember its scoped selector host so a song loaded while lifted cannot fall
// through to an unrelated document-wide #chordsel (the embedded full app has
// one too).
const editorChordSelectorHosts = new WeakMap<HTMLDivElement, HTMLDivElement>();
const editorChordSelectorDiscardHandlers = new WeakMap<HTMLDivElement, (discard: () => void) => void>();
let chordSelector: ChordSelector | null = null;
let chordSelectorHost: HTMLDivElement | null = null;
// One selector per dialog element. A selector binds the dialog's buttons (OK,
// close, play) to itself, so a second one on the same element, made when another
// host's editor came in between, took the buttons from the one an editor opened
// the dialog with: that one then stayed open for good, and its editor ignored the
// song.
const chordSelectorsByHost = new WeakMap<HTMLDivElement, ChordSelector>();
let currentLocaleHandler: ((s: string) => string) | null = null;
let currentTooltipHandler: ((key: string) => string | undefined) | null = null;
let currentAbcLocale: "en" | "hu" = "en";

function setActiveEditor(editorDiv: HTMLDivElement | null) {
  activeEditorDiv = editorDiv;
  activeEditor = editorDiv ? (editors.get(editorDiv) ?? null) : null;
  activeEditor?.useChordSelectorNotation();
  return activeEditor;
}

function getEditorInstance(editorDiv?: HTMLDivElement | null, activate = true) {
  if (editorDiv) {
    const instance = editors.get(editorDiv) ?? null;
    if (instance && activate) setActiveEditor(editorDiv);
    return instance;
  }
  if (activeEditorDiv) {
    const instance = editors.get(activeEditorDiv) ?? null;
    if (instance) {
      activeEditor = instance;
      return instance;
    }
  }
  for (const [host, instance] of editors) {
    setActiveEditor(host);
    return instance;
  }
  return null;
}

function disposeEditor(editorDiv?: HTMLDivElement | null, replacing = false) {
  const targetDiv = editorDiv ?? activeEditorDiv;
  if (!targetDiv) return;

  const instance = editors.get(targetDiv);
  if (!instance) return;

  // A replaced editor's picture stays until the new editor's first commit.
  instance.dispose({ handOverPicture: replacing });
  editors.delete(targetDiv);

  if (activeEditorDiv === targetDiv) {
    const next = editors.keys().next();
    setActiveEditor(next.done ? null : next.value);
  }
}

function findChordSelectorHost(editorDiv?: HTMLDivElement | null): HTMLDivElement | null {
  const localHost = editorDiv?.querySelector("#chordsel");
  if (localHost instanceof HTMLDivElement) {
    if (editorDiv) editorChordSelectorHosts.set(editorDiv, localHost);
    return localHost;
  }

  const scopedHost = editorDiv?.closest("#swipe-handler, .editor-iframe-container")?.querySelector("#chordsel");
  if (scopedHost instanceof HTMLDivElement) {
    if (editorDiv) editorChordSelectorHosts.set(editorDiv, scopedHost);
    return scopedHost;
  }

  const rememberedHost = editorDiv ? editorChordSelectorHosts.get(editorDiv) : undefined;
  if (rememberedHost?.isConnected) return rememberedHost;

  return document.getElementById("chordsel") as HTMLDivElement | null;
}

/** The editor a chord dialog draws and closes for: the one that opened it, else the active one. */
function ownerOf(selector: ChordSelector): ChordProEditor | null {
  return (selector.owner as ChordProEditor | null) ?? activeEditor;
}

function ensureChordSelector(system: ChordSystem, editorDiv?: HTMLDivElement | null): ChordSelector | undefined {
  const host = findChordSelectorHost(editorDiv);
  if (!host) {
    chordSelector = null;
    chordSelectorHost = null;
    return undefined;
  }

  const existing = chordSelectorsByHost.get(host);
  if (existing) {
    chordSelector = existing;
    chordSelectorHost = host;
    chordSelector.setNoteSystem(system);
    const discardHandler = editorChordSelectorDiscardHandlers.get(editorDiv ?? host);
    if (discardHandler) chordSelector.setConfirmDiscardHandler(discardHandler);
  } else {
    const selector: ChordSelector = new ChordSelector(
      system,
      host,
      {
        onClose: (chord?: string) => {
          ownerOf(selector)?.chordSelectorClosed(chord);
        },
        baseNoteSelector: "baseNoteSel",
        bassNoteSelector: "bassNoteSel",
        modifierSelector: "modifier",
        customSpan: "customSpan",
        subscript: "subscript",
        baseNoteSpan: "baseNoteSpan",
        steps: "steps",
        notes: "notes",
        guitarChordBox: "guitarChordBox",
        pianoChordBox: "pianoChordBox",
        musicChordBox: "musicChordBox",
        applySelector: "applySelector",
        closeSelector: "closeSelector",
        pianoPlaySelector: "pianoPlay",
        guitarPlaySelector: "guitarPlay",
        chordBoxPlayer: (type, chord, variant) => ownerOf(selector)?.playChordBox(type, chord, variant),
        onConfirmDiscard: editorChordSelectorDiscardHandlers.get(editorDiv ?? host),
      },
      (type: ChordBoxType, chord: string | ChordDetails, canvas: HTMLCanvasElement, variant: number) => {
        const editor = ownerOf(selector);
        if (!editor) return [];
        const hits: NoteHitBox[] = [];
        editor.chordBoxDrawHelper(type, chord, canvas, variant, undefined, hits);
        return hits;
      }
    );
    chordSelector = selector;
    chordSelectorsByHost.set(host, selector);
    chordSelectorHost = host;
  }

  return chordSelector;
}

function createEditor(
  editorDiv: HTMLDivElement,
  chp: string,
  editable?: boolean,
  compareBase?: string,
  eventHandlers?: ChordProEditorEventHandlers,
  suppressDraw?: boolean,
  activate = true,
  internalOptions?: ChordProEditorOptions
) {
  const system = getChordSystem(internalOptions?.system ?? NOTE_SYSTEM_CODE);
  const selector = ensureChordSelector(system, editorDiv);

  // Loading nothing clears the host: only a new song takes over the old picture.
  disposeEditor(editorDiv, !!chp);

  // suppressDraw constructs the editor without an initial paint so the caller can
  // apply transpose/capo + display settings first and draw exactly once (via
  // fitToPane → update). This avoids a one-frame flash of the untransposed song
  // when switching songs in the client view.
  const editor = new ChordProEditor(
    system,
    editorDiv,
    chp,
    !!editable,
    undefined,
    selector,
    !!suppressDraw,
    compareBase,
    true,
    false,
    eventHandlers,
    internalOptions
  );
  if (eventHandlers?.OnCopy) {
    editor.onCopy = (plain, chordpro) => {
      // Write both MIME types to system clipboard (editor skips this when onCopy is set)
      clipboard.writeItems(plain, chordpro, editor.system.systemCode).catch(() => {});
      eventHandlers.OnCopy?.(chordpro ?? "");
    };
  }
  editors.set(editorDiv, editor);
  if (activate || !activeEditorDiv || activeEditorDiv === editorDiv) setActiveEditor(editorDiv);
  else activeEditor?.useChordSelectorNotation();
  editor.darkMode(document.documentElement.getAttribute("data-theme") === "dark");
  if (currentLocaleHandler) {
    editor.installLocaleHandler(currentLocaleHandler);
  }
  if (currentTooltipHandler) {
    editor.installTooltipHandler(currentTooltipHandler);
  }
  editor.setAbcLocale(currentAbcLocale);
  return editor;
}

function getRequiredEditor(editorDiv?: HTMLDivElement | null, activate = true) {
  const editor = getEditorInstance(editorDiv, activate);
  if (!editor) {
    throw new Error("ChordPro editor is not initialised");
  }
  return editor;
}

function applyDisplaySettings(
  instance: ChordProEditor,
  title: boolean,
  meta: boolean,
  superscript: boolean,
  bb: boolean,
  mollMode: string,
  tagMode: string,
  scale: number,
  noChords: boolean
) {
  const mode = (tagMode || "full").toLowerCase().substring(0, 1);
  let chordFormatFlags = 0;
  switch (mollMode) {
    case "am":
      chordFormatFlags = CHORDFORMAT_LCMOLL;
      break;
    case "a":
      chordFormatFlags = CHORDFORMAT_NOMMOL;
      break;
    default:
      chordFormatFlags = 0;
      break;
  }
  if (superscript) chordFormatFlags |= CHORDFORMAT_SUBSCRIPT;
  if (bb) chordFormatFlags |= CHORDFORMAT_BB;
  if (noChords) chordFormatFlags |= CHORDFORMAT_NOCHORDS;
  instance.scale = scale;
  instance.setDisplayMode(title, meta, mode !== "n", mode === "a", false, chordFormatFlags);
}

function bindEditor(editorDiv: HTMLDivElement) {
  const getBoundEditor = (activate = false) => getEditorInstance(editorDiv, activate);
  /** The pane-fit state `fitToPane` declares before it draws. */
  const prepareFitToPane = (instance: ChordProEditor, scrollMode: boolean, viewport?: { readonly width: number; readonly height: number }) => {
    const container = editorDiv.parentElement;
    const w = viewport?.width || container?.clientWidth || editorDiv.clientWidth || 1;
    const h = viewport?.height || container?.clientHeight || editorDiv.clientHeight || 1;
    instance.targetRatio = scrollMode ? 0 : w / h;
    instance.scale = Math.max(1.00000001, Math.round(Math.max(w, h) / 500) + 1);
    // Calling this IS the declaration that the host scales the song to a pane.
    instance.markFitsToPane();
  };

  return {
    setChordSelectorDiscardHandler: (handler: ((discard: () => void) => void) | undefined) => {
      if (handler) editorChordSelectorDiscardHandlers.set(editorDiv, handler);
      else editorChordSelectorDiscardHandlers.delete(editorDiv);
      if (chordSelectorHost === findChordSelectorHost(editorDiv)) chordSelector?.setConfirmDiscardHandler(handler);
    },
    load: (
      chp: string,
      editable?: boolean,
      compareBase?: string,
      eventHandlers?: ChordProEditorEventHandlers,
      suppressDraw?: boolean,
      internalOptions?: ChordProEditorOptions
    ) =>
      createEditor(
        editorDiv,
        chp,
        editable,
        compareBase,
        eventHandlers,
        suppressDraw,
        !activeEditorDiv || activeEditorDiv === editorDiv,
        internalOptions
      ),
    getText: () => getBoundEditor()?.chordProCode ?? "",
    setDisplay: (
      title: boolean,
      meta: boolean,
      superscript: boolean,
      bb: boolean,
      mollMode: string,
      tagMode: string,
      scale: number,
      noChords: boolean
    ) => {
      const instance = getBoundEditor();
      if (!instance) return;
      applyDisplaySettings(instance, title, meta, superscript, bb, mollMode, tagMode, scale, noChords);
    },
    setDisplayMode: (
      title: boolean,
      meta: boolean,
      tag: boolean,
      abbrevTag: boolean,
      autoSplitLines: boolean,
      chordFlags: number,
      chordBoxType?: ChordBoxType,
      shrinkWrappedContent = false
    ) => {
      const instance = getBoundEditor();
      if (!instance) return;
      instance.setDisplayMode(title, meta, tag, abbrevTag, autoSplitLines, chordFlags, chordBoxType, undefined, shrinkWrappedContent);
    },
    transpose: (shift: number) => {
      const instance = getBoundEditor();
      if (!instance) return;
      instance.transpose(shift);
    },
    enableEdit: (enable: boolean, multiChordChangeEnabled = true) => {
      const instance = getBoundEditor(true);
      if (!instance) return;
      instance.setReadOnly(!enable, multiChordChangeEnabled);
      if (enable) instance.focus();
      instance.highlight(0, 0);
    },
    tagSelection: (tagName: string, tagValue?: string) => {
      const instance = getBoundEditor();
      if (!instance) return;
      instance.tagSelection(tagName, tagValue);
    },
    toggleCommentType: () => {
      const instance = getBoundEditor();
      if (!instance) return;
      instance.toggleCommentType();
    },
    insertAbcAtCursor: () => getBoundEditor()?.insertAbcAtCursor() ?? false,
    makeSelectionTitle: () => {
      const instance = getBoundEditor();
      if (!instance) return;
      instance.makeSelectionTitle();
    },
    setSectionRepeatCounts: (sectionRepeatCounts: SectionRepeatCount[] | undefined, draw = true) => {
      const instance = getBoundEditor();
      if (!instance) return;
      instance.setSectionRepeatCounts(sectionRepeatCounts, draw);
    },
    highlight: (from: number, to: number, section?: number, repeatNonce?: number, draw = true, abcRange?: AbcRange) => {
      const instance = getBoundEditor();
      if (!instance) return;
      instance.highlight(from, to, section, repeatNonce, draw, abcRange);
    },
    /** Set the song's display-instructions TEXT on the editor (legacy
     *  applyInstructions). Whether/how it is drawn is controlled separately by
     *  enableInstructionRendering. */
    applyInstructions: (instructions: string, draw = true, transitionVisible?: Parameters<ChordProEditor["applyInstructions"]>[2]) => {
      const instance = getBoundEditor();
      if (instance) instance.applyInstructions(instructions, draw, transitionVisible);
    },
    /** Toggle how the instructions overlay is rendered: "FULL" / "FIRST_LINE" /
     *  "" (off) — mirrors the legacy chkInstructions toggle (praiseprojector.ts
     *  enableInstructionRendering at the displayChanged call site). */
    enableInstructionRendering: (mode: InstructionsRenderMode, draw = true) => {
      const instance = getBoundEditor();
      if (instance) instance.enableInstructionRendering(mode, draw);
    },
    /** Whether the current instructions rendering collapses a repeated section to its first line or a label. */
    hasCollapsedRepeats: () => getBoundEditor()?.hasCollapsedRepeats() ?? false,
    /** How readonly rendering without instructions shows the song's comments — see display-plan's CommentDisplayMode. */
    setCommentDisplay: (mode: CommentDisplayMode, draw = true) => {
      const instance = getBoundEditor();
      if (instance) instance.setCommentDisplay(mode, draw);
    },
    /** How readonly rendering shows ABC blocks — see display-plan's AbcDisplayMode. */
    setAbcDisplayMode: (mode: AbcDisplayMode, draw = true) => {
      const instance = getBoundEditor();
      if (instance) instance.setAbcDisplayMode(mode, draw);
    },
    /** Install (or clear with null) a tap handler that fires {from,to,section}
     *  for the tapped lyrics line — drives leader highlight control. */
    setLyricsHitHandler: (handler: ((hit: HighlightingParams) => void) | null) => {
      const instance = getBoundEditor();
      if (instance) instance.onLyricsHit = handler;
    },
    updateDocument: (chp: string) => {
      const instance = getBoundEditor();
      if (!instance) return;
      instance.externalUpdate(chp);
    },
    getAllKnownChordModifier: () => chordProAPI.getAllKnownChordModifier(),
    getChordFindAndSplitPattern: () => collectChordPattern(getBoundEditor()?.system.systemCode ?? NOTE_SYSTEM_CODE),
    getUnknownChords: () => getBoundEditor()?.getUnknownChords().join("\n") ?? "",
    dispose: () => disposeEditor(editorDiv),
    installLocaleHandler: (handler: (s: string) => string) => {
      currentLocaleHandler = handler;
      const instance = getBoundEditor();
      if (instance) instance.installLocaleHandler(handler);
    },
    installTooltipHandler: (handler: (key: string) => string | undefined) => {
      currentTooltipHandler = handler;
      const instance = getBoundEditor();
      if (instance) instance.installTooltipHandler(handler);
    },
    /** The song's language: where its words may be split into syllables. */
    setSongLanguage: (language: string | undefined, draw = true) => {
      getBoundEditor()?.setSongLanguage(language, draw);
    },
    setAbcLocale: (locale: "en" | "hu") => {
      currentAbcLocale = locale;
      const instance = getBoundEditor();
      if (instance) instance.setAbcLocale(locale);
    },
    darkMode: (dark: boolean) => {
      const instance = getBoundEditor();
      if (instance) instance.darkMode(dark);
    },
    setHighlightOpacity: (opacity: number) => {
      const instance = getBoundEditor();
      if (instance) instance.highlightOpacity = Math.max(0, Math.min(1, opacity));
    },
    update: () => {
      const instance = getBoundEditor();
      if (instance) instance.update();
    },
    refreshDisplayProps: () => {
      const instance = getBoundEditor();
      if (instance) instance.refreshDisplayProps();
    },
    setContentFontSize: (fontSizePx: number | null, draw = true) => {
      const instance = getBoundEditor();
      if (instance) instance.setContentFontSize(fontSizePx, draw);
    },
    getContentFont: () => getBoundEditor()?.getContentFont() ?? "",
    getContentFontSize: () => getBoundEditor()?.getContentFontSize() ?? 14,
    setLineWrapping: (autoSplitLines: boolean, shrinkWrappedContent = false, draw = true) => {
      const instance = getBoundEditor();
      if (instance) instance.setLineWrapping(autoSplitLines, shrinkWrappedContent, draw);
    },
    /** Read-only flow options; see `ChordProEditor.setFlowOptions`. */
    setFlowOptions: (options: ChordProFlowOptions, draw = true) => {
      const instance = getBoundEditor();
      if (instance) instance.setFlowOptions(options, draw);
    },
    /** Read-only side-by-side columns, or a printout's pages with `paging`; see `ChordProEditor.setColumns`. */
    setColumns: (count: number, breakAt: ColumnBreak = "section", draw = true, paging?: { readonly pageHeight: number } | null) => {
      const instance = getBoundEditor();
      if (instance) instance.setColumns(count, breakAt, draw, paging);
    },
    /**
     * Re-layout the song to its pane (mirrors praiseprojector.ts updateEditor).
     * scrollMode false = FULL PAGE: lay the song out to the pane's aspect ratio so
     * it fills the screen. scrollMode true = FULL WIDTH: natural layout so CSS can
     * fit the width and scroll vertically.
     */
    fitToPane: (scrollMode = false, viewport?: { readonly width: number; readonly height: number }) => {
      const instance = getBoundEditor();
      if (!instance) return;
      prepareFitToPane(instance, scrollMode, viewport);
      instance.update();
    },
    /**
     * `fitToPane`, returning at once the size the song's next commit will settle
     * at instead of waiting a frame for it (see `ChordProEditor.probeLayout`).
     * "pending" asks the caller to wait for the committed snapshot after all.
     */
    probeFitToPane: (scrollMode = false, viewport?: { readonly width: number; readonly height: number }): LayoutProbe => {
      const instance = getBoundEditor();
      if (!instance) return null;
      prepareFitToPane(instance, scrollMode, viewport);
      return instance.probeLayout();
    },
    setStyles: (styles: ChordProStylesSettings | null, draw = true) => {
      const instance = getBoundEditor();
      if (instance) instance.setStyles(styles, draw);
    },
    handleExternalChordBoxTouch: (event: MouseEvent, down: boolean, showChordDialog?: boolean) =>
      getBoundEditor(true)?.handleExternalChordBoxTouch(event, down, showChordDialog) ?? false,
    isReadOnly: () => getBoundEditor(true)?.readOnly ?? true,
    isInMarkingState: () => getBoundEditor(true)?.inMarkingState ?? false,
    hasChordSelectorOpen: () => getBoundEditor(true)?.hasChordSelectorOpen() ?? false,
    getSelectedText: () => getBoundEditor()?.getSelectedText() ?? "",
    getDisplayKey: (viewportTop?: number) => getBoundEditor()?.getDisplayKey(viewportTop) ?? null,
    getLayoutSnapshot: () => getBoundEditor()?.getLayoutSnapshot() ?? { width: 0, height: 0, revision: 0, settled: false },
    setViewportAlignedTitleGeometry: (width: number, rootOffset: number) => getBoundEditor()?.setViewportAlignedTitleGeometry(width, rootOffset),
    /**
     * Lay the song out for this viewport width (the wrap boundary of a wrapping
     * layout), or for the host's own width when null. The host keeps the song's
     * own width either way. The renderer re-lays out at once, so the next
     * settled snapshot is the one at this width.
     */
    setViewportWidth: (width: number | null) => {
      setHostLayoutWidth(editorDiv, width);
      getBoundEditor()?.viewportResized();
    },
    subscribeLayout: (listener: Parameters<ChordProEditor["subscribeLayout"]>[0]) => getBoundEditor()?.subscribeLayout(listener) ?? (() => {}),
    // Layout settlement is passive bookkeeping. In the three-page client view,
    // hidden neighbour editors settle asynchronously too; activating one here
    // steals the shared chord selector from the visible/current editor.
    whenLayoutSettled: (afterRevision?: number) => getRequiredEditor(editorDiv, false).whenLayoutSettled(afterRevision),
  };
}

export const chordProAPI = {
  bind(editorDiv: HTMLDivElement) {
    return bindEditor(editorDiv);
  },
  load(
    editorDiv: HTMLDivElement,
    chp: string,
    editable?: boolean,
    compareBase?: string,
    eventHandlers?: ChordProEditorEventHandlers,
    suppressDraw?: boolean,
    internalOptions?: ChordProEditorOptions
  ) {
    createEditor(editorDiv, chp, editable, compareBase, eventHandlers, suppressDraw, true, internalOptions);
  },
  getText() {
    return getEditorInstance()?.chordProCode ?? "";
  },
  setDisplay(title: boolean, meta: boolean, superscript: boolean, bb: boolean, mollMode: string, tagMode: string, scale: number, noChords: boolean) {
    applyDisplaySettings(getRequiredEditor(), title, meta, superscript, bb, mollMode, tagMode, scale, noChords);
  },
  transpose(shift: number) {
    getRequiredEditor().transpose(shift);
  },
  enableEdit(enable: boolean, multiChordChangeEnabled = true) {
    const instance = getRequiredEditor();
    instance.setReadOnly(!enable, multiChordChangeEnabled);
    if (enable) {
      instance.focus();
    }
    instance.highlight(0, 0);
  },
  tagSelection(tagName: string, tagValue?: string) {
    getRequiredEditor().tagSelection(tagName, tagValue);
  },
  toggleCommentType() {
    getRequiredEditor().toggleCommentType();
  },
  insertAbcAtCursor() {
    return getRequiredEditor().insertAbcAtCursor();
  },
  makeSelectionTitle() {
    getRequiredEditor().makeSelectionTitle();
  },
  highlight(from: number, to: number, abcRange?: AbcRange) {
    getRequiredEditor().highlight(from, to, undefined, 0, true, abcRange);
  },
  updateDocument(chp: string) {
    getRequiredEditor().externalUpdate(chp);
  },
  getAllKnownChordModifier() {
    return collectKnownChordModifiers("\n");
  },
  getChordFindAndSplitPattern() {
    return collectChordPattern(NOTE_SYSTEM_CODE);
  },
  getUnknownChords() {
    return getRequiredEditor().getUnknownChords().join("\n");
  },
  dispose() {
    disposeEditor();
  },
  installLocaleHandler(handler: (s: string) => string) {
    currentLocaleHandler = handler;
    editors.forEach((editor) => editor.installLocaleHandler(handler));
  },
  installTooltipHandler(handler: (key: string) => string | undefined) {
    currentTooltipHandler = handler;
    editors.forEach((editor) => editor.installTooltipHandler(handler));
  },
  setAbcLocale(locale: "en" | "hu") {
    currentAbcLocale = locale;
    editors.forEach((editor) => editor.setAbcLocale(locale));
  },
  darkMode(dark: boolean) {
    const instance = getEditorInstance();
    if (instance) instance.darkMode(dark);
  },
  refreshDisplayProps() {
    const instance = getEditorInstance();
    if (instance) instance.refreshDisplayProps();
  },
  setStyles(styles: ChordProStylesSettings | null, draw = true) {
    const instance = getEditorInstance();
    if (instance) instance.setStyles(styles, draw);
  },
};

type ChordProAPI = typeof chordProAPI;

export function getChordProAPI(): ChordProAPI {
  return chordProAPI;
}

export function getMetadataList() {
  return ChordProDocument.metaDataDirectives.join(":");
}
