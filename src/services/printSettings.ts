/**
 * The print window's own settings: everything the client view can set for a song
 * (chords, title and metadata, wrapping, labels, columns, notation) plus what only
 * paper has (size, orientation, margins, fit-on-one-page or a fixed font size).
 *
 * Pure and DOM-free: persistence is `printSettingsStore.ts`, the rendering is
 * `PrintWindow`. The page geometry here is the single place that converts
 * millimetres and points to CSS pixels, so the preview sheets, the injected
 * `@page` rule and the Electron print job all describe the same paper.
 */
import { SONG_META_LAYOUTS, type SongMetaLayout } from "../../common/meta-layout-setting";
import type { PrintJobOptions } from "../../common/print-job";
import { NO_SONG_VIEW_SPLIT, resolveSongView, resolveZoomFontSize, type SongViewSplit } from "../../common/song-view-sets";

// The client view's own option types (client-view/controller/ClientViewStore.ts), restated so
// that this module, which `types.ts` imports for the Electron main process, stays free of the
// client view. `fromClientViewSettings` keeps the two in step at compile time.
export type PrintChordBoxKind = "" | "GUITAR" | "PIANO" | "NO_CHORDS";
export type PrintWrapMode = "NONE" | "WRAP" | "REFLOW";
export type PrintTagMode = "VISIBLE" | "ABBREV" | "HIDDEN";
export type PrintColumnBreak = "SECTION" | "LINE";
export type PrintAbcMode = "NOTATION" | "CHORDS";

export type PrintPaperSize = "A4" | "A5" | "Letter" | "Legal";
export type PrintOrientation = "portrait" | "landscape";
export type PrintSizingMode = "fitPage" | "fixed";
export type PrintColumnsMode = "auto" | "fixed";
/** Like the client view's wand: nothing, the song's comments, or the song's instructions. */
export type PrintInstructionsMode = "off" | "comments" | "instructions";

export const PRINT_PAPER_SIZES: readonly PrintPaperSize[] = ["A4", "A5", "Letter", "Legal"];
export const PRINT_ORIENTATIONS: readonly PrintOrientation[] = ["portrait", "landscape"];
export const PRINT_INSTRUCTIONS_MODES: readonly PrintInstructionsMode[] = ["off", "comments", "instructions"];
/** The chord notations the renderer knows: Am, am, a, VI, ♭VI (the client view's `CHORD_MODES`). */
export const PRINT_CHORD_MODES: readonly number[] = [0, 1, 3, 256, 512];
export const PRINT_CHORD_BOX_TYPES: readonly PrintChordBoxKind[] = ["", "GUITAR", "PIANO", "NO_CHORDS"];
export const PRINT_WRAP_MODES: readonly PrintWrapMode[] = ["NONE", "WRAP", "REFLOW"];
export const PRINT_TAG_MODES: readonly PrintTagMode[] = ["VISIBLE", "ABBREV", "HIDDEN"];
export const PRINT_COLUMN_BREAKS: readonly PrintColumnBreak[] = ["SECTION", "LINE"];
export const PRINT_ABC_MODES: readonly PrintAbcMode[] = ["NOTATION", "CHORDS"];

export const PRINT_MIN_COLUMNS = 1;
export const PRINT_MAX_COLUMNS = 4;
export const PRINT_MIN_FONT_PT = 6;
export const PRINT_MAX_FONT_PT = 36;
export const PRINT_MAX_MARGIN_MM = 50;

export interface PrintChordSettings {
  /** The chord notation flag: 0 Am, 1 am, 3 a, or a Roman mode. */
  chordMode: number;
  subscript: boolean;
  bb: boolean;
  simplified: boolean;
  noSecChordDup: boolean;
  autoTone: boolean;
  /** "" no diagrams, GUITAR/PIANO diagrams, NO_CHORDS hides the chords. */
  chordBoxType: PrintChordBoxKind;
}

/** The client view's song view options (`SongViewOptions`), without its column count (see {@link PrintSettings.columns}). */
export interface PrintViewOptions {
  hideTitle: boolean;
  /** The metadata other than key, time and tempo. */
  hideMeta: boolean;
  /** Key, time, tempo and capo. */
  hideMusicMeta: boolean;
  metaLayout: SongMetaLayout;
  musicBesideTitle: boolean;
  hideMetaLabels: boolean;
  wrapMode: PrintWrapMode;
  tagMode: PrintTagMode;
  tagInline: boolean;
  columnBreak: PrintColumnBreak;
  abcMode: PrintAbcMode;
}

/** The part of the client view's `DisplaySettings` a print set can take over. */
export interface ClientViewDisplayInput {
  chordMode: number;
  subscript: boolean;
  bb: boolean;
  simplified: boolean;
  noSecChordDup: boolean;
  autoTone: boolean;
  chordBoxType: PrintChordBoxKind;
  plainView: PrintViewOptions & { maxColumns: number; exactColumns: boolean };
  zoomView: PrintViewOptions & { maxColumns: number; exactColumns: boolean };
  /** The finer view sets (per sizing mode and/or orientation), see common/song-view-sets.ts. */
  songViews?: Partial<Record<string, PrintViewOptions & { maxColumns: number; exactColumns: boolean }>>;
  zoomSizingMode: "FIT_PAGE" | "FIT_WIDTH" | "MANUAL";
  zoomFontSize: number;
  /** The manual font size per orientation, see common/song-view-sets.ts. */
  zoomFontSizes?: Partial<Record<"PORTRAIT" | "LANDSCAPE", number>>;
}

export interface PrintMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PrintSettings {
  chords: PrintChordSettings;
  view: PrintViewOptions;
  /** Automatic: the best count up to `count`; fixed: exactly `count`. */
  columns: { mode: PrintColumnsMode; count: number };
  /** Fit the whole song on one page, or a fixed font size over as many pages as it takes. */
  sizing: { mode: PrintSizingMode; fontSizePt: number };
  instructions: PrintInstructionsMode;
  paper: { size: PrintPaperSize; orientation: PrintOrientation; marginsMm: PrintMargins };
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  chords: {
    chordMode: 0,
    subscript: false,
    bb: false,
    simplified: false,
    noSecChordDup: false,
    autoTone: false,
    chordBoxType: "",
  },
  view: {
    hideTitle: false,
    hideMeta: false,
    hideMusicMeta: false,
    metaLayout: "GRID",
    musicBesideTitle: false,
    hideMetaLabels: false,
    wrapMode: "WRAP",
    tagMode: "VISIBLE",
    tagInline: false,
    columnBreak: "SECTION",
    abcMode: "NOTATION",
  },
  columns: { mode: "auto", count: 1 },
  sizing: { mode: "fixed", fontSizePt: 11 },
  instructions: "off",
  paper: { size: "A4", orientation: "portrait", marginsMm: { top: 15, right: 15, bottom: 15, left: 15 } },
};

// ── normalization ────────────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const pick = <T>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const bool = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);
const clampNumber = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

function normalizeChords(raw: unknown, defaults: PrintChordSettings): PrintChordSettings {
  const c = isRecord(raw) ? raw : {};
  return {
    chordMode: pick<number>(c.chordMode, PRINT_CHORD_MODES, defaults.chordMode),
    subscript: bool(c.subscript, defaults.subscript),
    bb: bool(c.bb, defaults.bb),
    simplified: bool(c.simplified, defaults.simplified),
    noSecChordDup: bool(c.noSecChordDup, defaults.noSecChordDup),
    autoTone: bool(c.autoTone, defaults.autoTone),
    chordBoxType: pick<PrintChordBoxKind>(c.chordBoxType, PRINT_CHORD_BOX_TYPES, defaults.chordBoxType),
  };
}

function normalizeView(raw: unknown, defaults: PrintViewOptions): PrintViewOptions {
  const v = isRecord(raw) ? raw : {};
  return {
    hideTitle: bool(v.hideTitle, defaults.hideTitle),
    hideMeta: bool(v.hideMeta, defaults.hideMeta),
    hideMusicMeta: bool(v.hideMusicMeta, defaults.hideMusicMeta),
    metaLayout: pick<SongMetaLayout>(v.metaLayout, SONG_META_LAYOUTS, defaults.metaLayout),
    musicBesideTitle: bool(v.musicBesideTitle, defaults.musicBesideTitle),
    hideMetaLabels: bool(v.hideMetaLabels, defaults.hideMetaLabels),
    wrapMode: pick<PrintWrapMode>(v.wrapMode, PRINT_WRAP_MODES, defaults.wrapMode),
    tagMode: pick<PrintTagMode>(v.tagMode, PRINT_TAG_MODES, defaults.tagMode),
    tagInline: bool(v.tagInline, defaults.tagInline),
    columnBreak: pick<PrintColumnBreak>(v.columnBreak, PRINT_COLUMN_BREAKS, defaults.columnBreak),
    abcMode: pick<PrintAbcMode>(v.abcMode, PRINT_ABC_MODES, defaults.abcMode),
  };
}

function normalizeMargins(raw: unknown, defaults: PrintMargins): PrintMargins {
  const m = isRecord(raw) ? raw : {};
  const side = (value: unknown, fallback: number) => clampNumber(value, 0, PRINT_MAX_MARGIN_MM, fallback);
  return {
    top: side(m.top, defaults.top),
    right: side(m.right, defaults.right),
    bottom: side(m.bottom, defaults.bottom),
    left: side(m.left, defaults.left),
  };
}

/** A stored print settings value with every field checked, falling back to `defaults`. */
export function normalizePrintSettings(raw: unknown, defaults: PrintSettings = DEFAULT_PRINT_SETTINGS): PrintSettings {
  const r = isRecord(raw) ? raw : {};
  const columns = isRecord(r.columns) ? r.columns : {};
  const sizing = isRecord(r.sizing) ? r.sizing : {};
  const paper = isRecord(r.paper) ? r.paper : {};
  return {
    chords: normalizeChords(r.chords, defaults.chords),
    view: normalizeView(r.view, defaults.view),
    columns: {
      mode: pick<PrintColumnsMode>(columns.mode, ["auto", "fixed"], defaults.columns.mode),
      count: Math.round(clampNumber(columns.count, PRINT_MIN_COLUMNS, PRINT_MAX_COLUMNS, defaults.columns.count)),
    },
    sizing: {
      mode: pick<PrintSizingMode>(sizing.mode, ["fitPage", "fixed"], defaults.sizing.mode),
      fontSizePt: clampNumber(sizing.fontSizePt, PRINT_MIN_FONT_PT, PRINT_MAX_FONT_PT, defaults.sizing.fontSizePt),
    },
    instructions: pick<PrintInstructionsMode>(r.instructions, PRINT_INSTRUCTIONS_MODES, defaults.instructions),
    paper: {
      size: pick<PrintPaperSize>(paper.size, PRINT_PAPER_SIZES, defaults.paper.size),
      orientation: pick<PrintOrientation>(paper.orientation, PRINT_ORIENTATIONS, defaults.paper.orientation),
      marginsMm: normalizeMargins(paper.marginsMm, defaults.paper.marginsMm),
    },
  };
}

// ── migration from the six former `printing*` settings ──────────────────────

/** The settings the print window had before it got a set of its own. */
export interface LegacyPrintingSettings {
  printingBB?: unknown;
  printingMetaData?: unknown;
  printingSuperScript?: unknown;
  printingTitle?: unknown;
  printingMollMode?: unknown;
  printingSectionLabels?: unknown;
}

export const LEGACY_PRINTING_KEYS = [
  "printingBB",
  "printingMetaData",
  "printingSuperScript",
  "printingTitle",
  "printingMollMode",
  "printingSectionLabels",
] as const satisfies readonly (keyof LegacyPrintingSettings)[];

/** The print settings the former six values describe; null when none of them was ever stored. */
export function migrateLegacyPrinting(legacy: LegacyPrintingSettings): PrintSettings | null {
  if (!LEGACY_PRINTING_KEYS.some((key) => legacy[key] !== undefined)) return null;
  const defaults = DEFAULT_PRINT_SETTINGS;
  const mollMode = legacy.printingMollMode === "am" ? 1 : legacy.printingMollMode === "a" ? 3 : 0;
  const labels = legacy.printingSectionLabels;
  const tagMode: PrintTagMode = labels === "None" ? "HIDDEN" : labels === "Abbreviated" ? "ABBREV" : "VISIBLE";
  return {
    ...defaults,
    chords: {
      ...defaults.chords,
      chordMode: mollMode,
      subscript: bool(legacy.printingSuperScript, defaults.chords.subscript),
      bb: bool(legacy.printingBB, defaults.chords.bb),
    },
    view: {
      ...defaults.view,
      hideTitle: !bool(legacy.printingTitle, true),
      hideMeta: !bool(legacy.printingMetaData, true),
      tagMode,
    },
  };
}

/**
 * The print settings a persisted `pp-settings` object holds: its `printSettings`,
 * else what the six former `printing*` keys describe, else the defaults.
 */
export function resolvePrintSettings(persisted: Record<string, unknown>): PrintSettings {
  if (persisted.printSettings !== undefined) return normalizePrintSettings(persisted.printSettings);
  return migrateLegacyPrinting(persisted as LegacyPrintingSettings) ?? DEFAULT_PRINT_SETTINGS;
}

// ── taking over the client view's settings ──────────────────────────────────

/** The zoom sizing the client view stores in CSS pixels, as print points. */
export function pxToPt(px: number): number {
  return (px * 72) / 96;
}

export function ptToPx(pt: number): number {
  return (pt * 96) / 72;
}

export function mmToPx(mm: number): number {
  return (mm * 96) / 25.4;
}

export interface TakeOverOptions {
  /** What the client view does not hold (paper, a sizing it leaves open): defaults to the defaults. */
  base?: PrintSettings;
  /** The client view's wand state, when known. */
  instructions?: PrintInstructionsMode;
  /** How the client view splits its view sets; the paper's orientation picks between portrait and landscape sets. */
  split?: SongViewSplit;
}

/**
 * The client view's current song view settings as print settings: its chord
 * settings and one of its two view sets. The plain set fits the song on the page;
 * the zoom set carries its own sizing (manual font size, fit page, fit width).
 * Where the client view splits its sets, the zoom set is the one of its remembered
 * sizing mode, and the paper's orientation chooses the portrait or landscape set
 * (and manual font size).
 */
export function fromClientViewSettings(display: ClientViewDisplayInput, set: "plain" | "zoom", options: TakeOverOptions = {}): PrintSettings {
  const base = options.base ?? DEFAULT_PRINT_SETTINGS;
  const context = { ...(options.split ?? NO_SONG_VIEW_SPLIT), landscape: base.paper.orientation === "landscape" };
  const source = resolveSongView(display, set === "zoom" ? display.zoomSizingMode : "OFF", context);
  const { maxColumns, exactColumns, ...view } = source;
  const sizing: PrintSettings["sizing"] =
    set === "plain" || display.zoomSizingMode === "FIT_PAGE"
      ? { mode: "fitPage", fontSizePt: base.sizing.fontSizePt }
      : display.zoomSizingMode === "MANUAL"
        ? { mode: "fixed", fontSizePt: pxToPt(resolveZoomFontSize(display, context)) }
        : { mode: "fixed", fontSizePt: base.sizing.fontSizePt };
  return normalizePrintSettings(
    {
      chords: {
        chordMode: display.chordMode,
        subscript: display.subscript,
        bb: display.bb,
        simplified: display.simplified,
        noSecChordDup: display.noSecChordDup,
        autoTone: display.autoTone,
        chordBoxType: display.chordBoxType,
      },
      view,
      columns: { mode: exactColumns ? "fixed" : "auto", count: maxColumns },
      sizing,
      instructions: options.instructions ?? base.instructions,
      paper: base.paper,
    },
    base
  );
}

// ── what the renderer is told

/** The most columns a page-fitted layout may try, and whether that count is a must. */
export function printColumnPlan(settings: PrintSettings): { count: number; exact: boolean } {
  return { count: settings.columns.count, exact: settings.columns.mode === "fixed" };
}

// ── paper geometry ──────────────────────────────────────────────────────────

const PAPER_MM: Record<PrintPaperSize, { width: number; height: number }> = {
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  Letter: { width: 215.9, height: 279.4 },
  Legal: { width: 215.9, height: 355.6 },
};

/** The page in millimetres, in its orientation. */
export function pageSizeMm(paper: PrintSettings["paper"]): { width: number; height: number } {
  const { width, height } = PAPER_MM[paper.size];
  return paper.orientation === "landscape" ? { width: height, height: width } : { width, height };
}

/** The whole page in CSS pixels (96 dpi). */
export function pageSizePx(paper: PrintSettings["paper"]): { width: number; height: number } {
  const mm = pageSizeMm(paper);
  return { width: mmToPx(mm.width), height: mmToPx(mm.height) };
}

/** The page's content box (inside the margins) in CSS pixels. Never smaller than a pixel. */
export function pageContentPx(paper: PrintSettings["paper"]): { width: number; height: number } {
  const page = pageSizeMm(paper);
  const m = paper.marginsMm;
  return {
    width: Math.max(1, mmToPx(page.width - m.left - m.right)),
    height: Math.max(1, mmToPx(page.height - m.top - m.bottom)),
  };
}

/** The CSS `size` of the `@page` rule, e.g. `210mm 297mm`. */
export function pageCssSize(paper: PrintSettings["paper"]): string {
  const mm = pageSizeMm(paper);
  return `${roundMm(mm.width)}mm ${roundMm(mm.height)}mm`;
}

const roundMm = (mm: number) => Math.round(mm * 100) / 100;

/** The native print job for this paper: the page in portrait micrometres plus the orientation. */
export function printJobFromPaper(paper: PrintSettings["paper"]): PrintJobOptions {
  const { width, height } = PAPER_MM[paper.size];
  return {
    pageSize: { widthMicrons: Math.round(width * 1000), heightMicrons: Math.round(height * 1000) },
    landscape: paper.orientation === "landscape",
  };
}
