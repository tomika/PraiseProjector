/**
 * Lays a song out for paper in the print window's hidden source host and hands
 * back the pages as deep copies of what the renderer committed. DOM dependent;
 * the settings it reads are the pure `printSettings.ts`.
 *
 * Two sizing modes, both on the renderer's print surface:
 *
 * - `fitPage`: the song is fitted to the page's content box like the client view's
 *   full-page fit (`planSongFit`), scaled with `transform: scale()` and centred with
 *   a measured `translateX`, so the font is chosen automatically. One page.
 * - `fixed`: the font size is the user's, the song is laid out for the content width
 *   in columns that fill page after page (`setColumns` with `paging`); every page
 *   shows its slice of one tall layout through a clipped, translated viewport.
 */
import { chordProAPI } from "../../chordpro/chordProApi";
import type { ChordProEditorOptions } from "../../chordpro/chordpro_editor";
import { planSongFit, type FitLayoutState, type SongFit } from "../client-view/ui/songFit";
import { metaLayoutOptions } from "../shared/metaLayoutSetting";
import type { ChordProStylesSettings } from "../../chordpro/chordpro_styles";
import { printNetShift, type PrintData } from "./printData";
import { buildPrintChordFlags, printChordBoxType, printCommentDisplay, printShowsInstructions } from "./printRender";
import { pageContentPx, printColumnPlan, ptToPx, type PrintSettings } from "./printSettings";

export type PrintApi = ReturnType<typeof chordProAPI.bind>;

/** The renderer host plus what has been loaded into it, so a settings change need not reload the song. */
export interface PrintSurface {
  readonly host: HTMLDivElement;
  readonly api: PrintApi;
  loadedKey: string | null;
  appliedShift: number;
  /** The styles last handed to the renderer; re-applying the same object would drop its layout caches. */
  appliedStyles: ChordProStylesSettings | null | undefined;
}

export function createPrintSurface(host: HTMLDivElement): PrintSurface {
  return { host, api: chordProAPI.bind(host), loadedKey: null, appliedShift: 0, appliedStyles: undefined };
}

export interface PrintLayout {
  readonly pages: number;
  /** A fresh element holding page `index` (0-based), `contentWidth` x `contentHeight` px, clipped. */
  buildPage(index: number): HTMLElement;
}

const MAX_AUTO_FONT_SIZE = 256;

/** The print surface's renderer options: the song is laid out for paper (no taps, static diagrams). */
const printOptions = (data: PrintData): ChordProEditorOptions => ({ print: true, language: data.language, system: data.chordSystem });

async function settledSnapshot(api: PrintApi) {
  const snapshot = api.getLayoutSnapshot();
  return snapshot.settled ? snapshot : api.whenLayoutSettled();
}

/** Apply a renderer mutation and wait for its frame; null when it left no layout to settle on (see SongView). */
async function snapshotAfterUpdate(api: PrintApi, update: () => void) {
  const before = api.getLayoutSnapshot();
  update();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const after = api.getLayoutSnapshot();
  if (!after.settled && after.revision === before.revision) return null;
  return after.settled ? after : api.whenLayoutSettled(before.revision);
}

/** Everything but the sizing: document, transposition, chords, song view, comments and instructions. */
function configureSong(surface: PrintSurface, data: PrintData, settings: PrintSettings, styles: ChordProStylesSettings | null, wraps: boolean) {
  const { api } = surface;
  const key = `${data.chordSystem}\u0000${data.language ?? ""}\u0000${data.songText}`;
  if (surface.loadedKey !== key) {
    // No initial paint: the settings below come first and the sizing step draws once.
    api.load(data.songText, false, undefined, undefined, true, printOptions(data));
    surface.loadedKey = key;
    surface.appliedShift = 0;
    surface.appliedStyles = undefined;
  } else {
    api.setSongLanguage(data.language, false);
  }
  if (surface.appliedStyles !== styles) {
    api.setStyles(styles, false);
    surface.appliedStyles = styles;
  }
  api.darkMode(false);
  const shift = printNetShift(data);
  if (shift !== surface.appliedShift) {
    api.transpose(shift - surface.appliedShift);
    surface.appliedShift = shift;
  }
  const { view, chords, instructions } = settings;
  api.setCommentDisplay(printCommentDisplay(instructions), false);
  api.setAbcDisplayMode(view.abcMode, false);
  api.setDisplayMode(
    !view.hideTitle,
    !view.hideMeta,
    view.tagMode !== "HIDDEN",
    view.tagMode === "ABBREV",
    wraps,
    buildPrintChordFlags(chords),
    printChordBoxType(chords),
    false
  );
  api.setFlowOptions(
    {
      inlineTags: view.tagMode !== "HIDDEN" && view.tagInline,
      mergeSectionLines: view.wrapMode === "REFLOW",
      musicMeta: view.hideMusicMeta ? "hidden" : "corner",
      metaLayout: metaLayoutOptions(view.metaLayout, view.musicBesideTitle, view.hideMetaLabels),
      useTextColours: settings.useColours,
    },
    false
  );
  api.applyInstructions(printShowsInstructions(instructions) ? (data.instructions ?? "") : "", false, () => false);
}

/** Wraps a deep copy of the committed song, which the page's own transform and clip then place. */
function copyOfSong(host: HTMLElement): HTMLElement {
  const copy = host.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  copy.removeAttribute("tabindex");
  copy.style.removeProperty("visibility");
  copy.style.removeProperty("opacity");
  return copy;
}

function pageBox(width: number, height: number): HTMLElement {
  const box = document.createElement("div");
  box.className = "print-page-content";
  box.style.width = `${width}px`;
  box.style.height = `${height}px`;
  return box;
}

/**
 * Lays the song out for `settings` and returns its pages, or null when the layout
 * was superseded (`isCancelled`) or yielded no geometry.
 */
export async function layoutPrint(
  surface: PrintSurface,
  data: PrintData,
  settings: PrintSettings,
  styles: ChordProStylesSettings | null,
  isCancelled: () => boolean
): Promise<PrintLayout | null> {
  const content = pageContentPx(settings.paper);
  return settings.sizing.mode === "fitPage"
    ? layoutFitPage(surface, data, settings, styles, content, isCancelled)
    : layoutFixed(surface, data, settings, styles, content, isCancelled);
}

async function layoutFitPage(
  surface: PrintSurface,
  data: PrintData,
  settings: PrintSettings,
  styles: ChordProStylesSettings | null,
  content: { width: number; height: number },
  isCancelled: () => boolean
): Promise<PrintLayout | null> {
  const { api, host } = surface;
  const reflow = settings.view.wrapMode === "REFLOW";
  const autoWrap = settings.view.wrapMode !== "NONE";
  const showInstructions = printShowsInstructions(settings.instructions);
  configureSong(surface, data, settings, styles, autoWrap);
  api.enableInstructionRendering(showInstructions ? "FIRST_LINE" : "", false);
  const collapsedRepeats = showInstructions && api.hasCollapsedRepeats();
  api.setContentFontSize(null, false);
  const themeFontSize = api.getContentFontSize();
  const columnPlan = printColumnPlan(settings);
  const breakAt = settings.view.columnBreak === "LINE" ? "line" : "section";
  const paneSize = { width: content.width, height: content.height };

  const fit: SongFit | null = await planSongFit({
    mode: "FIT_PAGE",
    autoWrap,
    reflow,
    pane: { width: content.width, scrollWidth: content.width, height: content.height },
    manualFontSize: themeFontSize,
    themeFontSize,
    maxFontSize: MAX_AUTO_FONT_SIZE,
    collapsedRepeats,
    ...(columnPlan.count > 1 ? { columns: { max: columnPlan.count, exact: columnPlan.exact } } : {}),
    isCancelled,
    layout: (state: FitLayoutState) => {
      if (isCancelled()) return Promise.resolve(null);
      api.setViewportWidth(state.width);
      api.setLineWrapping(state.wrap !== "none", state.wrap === "shrink", false);
      api.setContentFontSize(state.fontSize, false);
      api.setColumns(state.columns ?? 1, breakAt, false, null);
      api.enableInstructionRendering(showInstructions ? (state.expandRepeats ? "FULL" : "FIRST_LINE") : "", false);
      const probe = api.probeFitToPane(false, paneSize);
      if (probe !== "pending") return Promise.resolve(probe);
      // Fonts or scores still loading: only the commit knows the size.
      if (state.wrap !== "none") return snapshotAfterUpdate(api, () => api.fitToPane(false, paneSize));
      api.fitToPane(false, paneSize);
      return settledSnapshot(api);
    },
  });
  if (isCancelled() || !fit) return null;
  // The planned state was probed: wait for its one commit.
  await settledSnapshot(api);
  if (isCancelled()) return null;
  const { size, paneWidth, scale } = fit;
  const tx = (paneWidth - size.width * scale) / 2;
  return {
    pages: 1,
    buildPage: () => {
      const box = pageBox(content.width, content.height);
      const scaled = document.createElement("div");
      scaled.className = "print-page-scaled";
      scaled.style.transformOrigin = "top left";
      scaled.style.transform = `translateX(${tx}px) scale(${scale})`;
      scaled.appendChild(copyOfSong(host));
      box.appendChild(scaled);
      return box;
    },
  };
}

async function layoutFixed(
  surface: PrintSurface,
  data: PrintData,
  settings: PrintSettings,
  styles: ChordProStylesSettings | null,
  content: { width: number; height: number },
  isCancelled: () => boolean
): Promise<PrintLayout | null> {
  const { api, host } = surface;
  const showInstructions = printShowsInstructions(settings.instructions);
  // On paper nothing may run past the margin: "no wrapping" wraps like the long-line mode.
  configureSong(surface, data, settings, styles, true);
  api.enableInstructionRendering(showInstructions ? "FULL" : "", false);
  api.setContentFontSize(ptToPx(settings.sizing.fontSizePt), false);
  api.setLineWrapping(true, false, false);
  api.setViewportWidth(content.width);
  const breakAt = settings.view.columnBreak === "LINE" ? "line" : "section";
  const snapshot = await snapshotAfterUpdate(api, () => {
    api.setColumns(settings.columns.count, breakAt, false, { pageHeight: content.height });
    // The settings above only declare; this is the one draw (an unchanged column setting would not draw by itself).
    api.update();
  });
  if (isCancelled()) return null;
  const settled = snapshot ?? (await settledSnapshot(api));
  if (isCancelled()) return null;
  const pages = Math.max(1, settled.pages ?? 1);
  return {
    pages,
    buildPage: (index) => {
      const box = pageBox(content.width, content.height);
      const slice = document.createElement("div");
      slice.className = "print-page-slice";
      slice.style.transform = `translateY(${-index * content.height}px)`;
      slice.appendChild(copyOfSong(host));
      box.appendChild(slice);
      return box;
    },
  };
}
