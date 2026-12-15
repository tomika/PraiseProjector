import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PRINT_SETTINGS,
  fromClientViewSettings,
  migrateLegacyPrinting,
  normalizePrintSettings,
  pageContentPx,
  pageCssSize,
  pageSizeMm,
  printColumnPlan,
  printJobFromPaper,
  ptToPx,
  pxToPt,
  resolvePrintSettings,
  type ClientViewDisplayInput,
} from "../printSettings.ts";
import { buildPrintChordFlags, printChordBoxType, printCommentDisplay } from "../printRender.ts";
import {
  CHORDFORMAT_NOCHORDS,
  CHORDFORMAT_ROMAN,
  CHORDFORMAT_SUBSCRIPT,
  CHORDFORMAT_BB,
  CHORDFORMAT_INKEY,
} from "../../../chordpro/render/chord-visual.ts";
import { PRINT_CHORD_MODES } from "../printSettings.ts";

const clientDisplay = (patch: Partial<ClientViewDisplayInput> = {}): ClientViewDisplayInput => ({
  chordMode: 1,
  subscript: true,
  bb: true,
  simplified: false,
  noSecChordDup: true,
  autoTone: false,
  chordBoxType: "GUITAR",
  plainView: {
    hideTitle: false,
    hideMeta: true,
    hideMusicMeta: false,
    metaLayout: "FLOW",
    musicBesideTitle: true,
    hideMetaLabels: false,
    wrapMode: "WRAP",
    tagMode: "ABBREV",
    tagInline: true,
    maxColumns: 3,
    exactColumns: true,
    columnBreak: "LINE",
    abcMode: "CHORDS",
  },
  zoomView: {
    hideTitle: true,
    hideMeta: true,
    hideMusicMeta: true,
    metaLayout: "GRID",
    musicBesideTitle: false,
    hideMetaLabels: true,
    wrapMode: "REFLOW",
    tagMode: "HIDDEN",
    tagInline: false,
    maxColumns: 2,
    exactColumns: false,
    columnBreak: "SECTION",
    abcMode: "NOTATION",
  },
  zoomSizingMode: "MANUAL",
  zoomFontSize: 24,
  ...patch,
});

test("the defaults are valid, A4 portrait with 15 mm margins", () => {
  assert.deepEqual(normalizePrintSettings(DEFAULT_PRINT_SETTINGS), DEFAULT_PRINT_SETTINGS);
  assert.deepEqual(normalizePrintSettings(undefined), DEFAULT_PRINT_SETTINGS);
  assert.deepEqual(DEFAULT_PRINT_SETTINGS.paper, { size: "A4", orientation: "portrait", marginsMm: { top: 15, right: 15, bottom: 15, left: 15 } });
  assert.equal(DEFAULT_PRINT_SETTINGS.sizing.fontSizePt, 11);
});

test("every stored field is validated with a fallback", () => {
  const bad = normalizePrintSettings({
    chords: { chordMode: 7, subscript: "yes", chordBoxType: "ORGAN" },
    view: { metaLayout: "WAVY", wrapMode: 3, tagMode: "x" },
    columns: { mode: "many", count: 17 },
    sizing: { mode: "huge", fontSizePt: 500 },
    instructions: "all",
    paper: { size: "A0", orientation: "diagonal", marginsMm: { top: -4, left: 999, right: "1", bottom: 20 } },
  });
  assert.equal(bad.chords.chordMode, 0);
  assert.equal(bad.chords.subscript, false);
  assert.equal(bad.chords.chordBoxType, "");
  assert.equal(bad.view.metaLayout, DEFAULT_PRINT_SETTINGS.view.metaLayout);
  assert.equal(bad.view.wrapMode, DEFAULT_PRINT_SETTINGS.view.wrapMode);
  assert.deepEqual(bad.columns, { mode: "auto", count: 4 });
  assert.deepEqual(bad.sizing, { mode: "fixed", fontSizePt: 36 });
  assert.equal(bad.instructions, "off");
  assert.equal(bad.paper.size, "A4");
  assert.equal(bad.paper.orientation, "portrait");
  assert.deepEqual(bad.paper.marginsMm, { top: 0, right: 15, bottom: 20, left: 50 });
});

test("valid values survive normalization", () => {
  const settings = normalizePrintSettings({
    chords: { chordMode: CHORDFORMAT_ROMAN, subscript: true, bb: true, simplified: true, noSecChordDup: true, autoTone: true, chordBoxType: "PIANO" },
    view: { hideTitle: true, metaLayout: "SINGLE", wrapMode: "REFLOW", tagMode: "HIDDEN", tagInline: true, columnBreak: "LINE", abcMode: "CHORDS" },
    columns: { mode: "fixed", count: 2.4 },
    sizing: { mode: "fitPage", fontSizePt: 9.5 },
    instructions: "instructions",
    paper: { size: "Letter", orientation: "landscape", marginsMm: { top: 10, right: 11, bottom: 12, left: 13 } },
  });
  assert.equal(settings.chords.chordMode, CHORDFORMAT_ROMAN);
  assert.equal(settings.chords.chordBoxType, "PIANO");
  assert.equal(settings.view.metaLayout, "SINGLE");
  assert.deepEqual(settings.columns, { mode: "fixed", count: 2 });
  assert.deepEqual(settings.sizing, { mode: "fitPage", fontSizePt: 9.5 });
  assert.equal(settings.instructions, "instructions");
  assert.deepEqual(settings.paper, { size: "Letter", orientation: "landscape", marginsMm: { top: 10, right: 11, bottom: 12, left: 13 } });
});

test("the chord modes are the client view's notations", () => {
  assert.deepEqual([...PRINT_CHORD_MODES], [0, 1, 3, CHORDFORMAT_ROMAN, CHORDFORMAT_ROMAN * 2]);
});

test("the former six printing settings migrate", () => {
  assert.equal(migrateLegacyPrinting({}), null);
  const migrated = migrateLegacyPrinting({
    printingTitle: false,
    printingMetaData: false,
    printingSuperScript: true,
    printingBB: true,
    printingMollMode: "am",
    printingSectionLabels: "Abbreviated",
  });
  assert.ok(migrated);
  assert.equal(migrated.view.hideTitle, true);
  assert.equal(migrated.view.hideMeta, true);
  assert.equal(migrated.chords.subscript, true);
  assert.equal(migrated.chords.bb, true);
  assert.equal(migrated.chords.chordMode, 1);
  assert.equal(migrated.view.tagMode, "ABBREV");
  assert.equal(migrateLegacyPrinting({ printingMollMode: "a" })?.chords.chordMode, 3);
  assert.equal(migrateLegacyPrinting({ printingSectionLabels: "None" })?.view.tagMode, "HIDDEN");
  // One stored value leaves the rest at the former defaults: title and metadata shown, full labels.
  const partial = migrateLegacyPrinting({ printingBB: true });
  assert.equal(partial?.view.hideTitle, false);
  assert.equal(partial?.view.hideMeta, false);
  assert.equal(partial?.view.tagMode, "VISIBLE");
});

test("a stored printSettings wins over the former keys, which win over the defaults", () => {
  assert.deepEqual(resolvePrintSettings({}), DEFAULT_PRINT_SETTINGS);
  assert.equal(resolvePrintSettings({ printingBB: true }).chords.bb, true);
  const own = { ...DEFAULT_PRINT_SETTINGS, instructions: "comments" };
  assert.equal(resolvePrintSettings({ printingBB: true, printSettings: own }).chords.bb, false);
  assert.equal(resolvePrintSettings({ printSettings: own }).instructions, "comments");
});

test("taking over the plain set fits the page and keeps the paper", () => {
  const base = normalizePrintSettings({ paper: { size: "A5", orientation: "landscape" }, instructions: "comments" });
  const taken = fromClientViewSettings(clientDisplay(), "plain", { base });
  assert.deepEqual(taken.paper, base.paper);
  assert.equal(taken.instructions, "comments");
  assert.equal(taken.sizing.mode, "fitPage");
  assert.deepEqual(taken.columns, { mode: "fixed", count: 3 });
  assert.equal(taken.view.columnBreak, "LINE");
  assert.equal(taken.view.tagMode, "ABBREV");
  assert.equal(taken.view.abcMode, "CHORDS");
  assert.equal(taken.chords.chordMode, 1);
  assert.equal(taken.chords.chordBoxType, "GUITAR");
  assert.equal(taken.chords.bb, true);
  assert.equal("maxColumns" in taken.view, false);
  assert.equal("exactColumns" in taken.view, false);
});

test("taking over the zoom set follows its sizing mode", () => {
  const manual = fromClientViewSettings(clientDisplay(), "zoom");
  assert.equal(manual.sizing.mode, "fixed");
  assert.equal(manual.sizing.fontSizePt, 18);
  assert.equal(manual.view.wrapMode, "REFLOW");
  assert.deepEqual(manual.columns, { mode: "auto", count: 2 });
  assert.equal(fromClientViewSettings(clientDisplay({ zoomSizingMode: "FIT_PAGE" }), "zoom").sizing.mode, "fitPage");
  const width = fromClientViewSettings(clientDisplay({ zoomSizingMode: "FIT_WIDTH" }), "zoom");
  assert.deepEqual(width.sizing, DEFAULT_PRINT_SETTINGS.sizing);
  const passed = fromClientViewSettings(clientDisplay(), "zoom", { instructions: "instructions" });
  assert.equal(passed.instructions, "instructions");
});

test("pixel and point conversion is 96 dpi", () => {
  assert.equal(ptToPx(72), 96);
  assert.equal(pxToPt(96), 72);
  assert.equal(ptToPx(pxToPt(20)), 20);
});

test("the page geometry follows size, orientation and margins", () => {
  const a4 = DEFAULT_PRINT_SETTINGS.paper;
  assert.deepEqual(pageSizeMm(a4), { width: 210, height: 297 });
  assert.deepEqual(pageSizeMm({ ...a4, orientation: "landscape" }), { width: 297, height: 210 });
  const content = pageContentPx(a4);
  assert.ok(Math.abs(content.width - ((210 - 30) * 96) / 25.4) < 1e-9);
  assert.ok(Math.abs(content.height - ((297 - 30) * 96) / 25.4) < 1e-9);
  assert.equal(pageCssSize({ ...a4, size: "Letter" }), "215.9mm 279.4mm");
  assert.equal(pageCssSize({ ...a4, orientation: "landscape" }), "297mm 210mm");
  // Margins larger than the page never produce an empty content box.
  const tiny = pageContentPx({ size: "A5", orientation: "portrait", marginsMm: { top: 50, right: 50, bottom: 50, left: 50 } });
  assert.ok(tiny.width >= 1 && tiny.height >= 1);
});

test("the native print job is the page in portrait micrometres plus the orientation", () => {
  assert.deepEqual(printJobFromPaper(DEFAULT_PRINT_SETTINGS.paper), { pageSize: { widthMicrons: 210000, heightMicrons: 297000 }, landscape: false });
  assert.deepEqual(printJobFromPaper({ ...DEFAULT_PRINT_SETTINGS.paper, size: "Legal", orientation: "landscape" }), {
    pageSize: { widthMicrons: 215900, heightMicrons: 355600 },
    landscape: true,
  });
});

test("the column plan says whether the count is a must", () => {
  assert.deepEqual(printColumnPlan(normalizePrintSettings({ columns: { mode: "fixed", count: 3 } })), { count: 3, exact: true });
  assert.deepEqual(printColumnPlan(normalizePrintSettings({ columns: { mode: "auto", count: 2 } })), { count: 2, exact: false });
});

test("chord flags follow the client view's assembly", () => {
  const chords = { ...DEFAULT_PRINT_SETTINGS.chords, subscript: true, bb: true, autoTone: true, chordMode: 1 };
  assert.equal(buildPrintChordFlags(chords), 1 | CHORDFORMAT_SUBSCRIPT | CHORDFORMAT_BB | CHORDFORMAT_INKEY);
  const none = buildPrintChordFlags({ ...chords, chordBoxType: "NO_CHORDS", chordMode: CHORDFORMAT_ROMAN });
  assert.equal(none, CHORDFORMAT_NOCHORDS | CHORDFORMAT_ROMAN);
  assert.equal(printChordBoxType({ ...chords, chordBoxType: "NO_CHORDS" }), "");
  assert.equal(printChordBoxType({ ...chords, chordBoxType: "PIANO" }), "PIANO");
});

test("comments are hidden only with the instructions off", () => {
  assert.equal(printCommentDisplay("off"), "HIDE");
  assert.equal(printCommentDisplay("comments"), "PREVIEW");
  assert.equal(printCommentDisplay("instructions"), "PREVIEW");
});

test("with split view sets, taking over picks the sizing mode's set for the paper's orientation", () => {
  const plain = clientDisplay().plainView;
  const display = {
    ...clientDisplay({ zoomSizingMode: "FIT_PAGE" }),
    songViews: {
      FIT_PAGE: { ...plain, tagMode: "HIDDEN" as const },
      "FIT_PAGE:LANDSCAPE": { ...plain, wrapMode: "NONE" as const },
      "OFF:PORTRAIT": { ...plain, hideTitle: true },
    },
  };
  const landscape = normalizePrintSettings({ paper: { orientation: "landscape" } });
  const portrait = normalizePrintSettings({ paper: { orientation: "portrait" } });
  const both = { perMode: true, perOrientation: true, fontPerOrientation: false };
  assert.equal(fromClientViewSettings(display, "zoom", { base: landscape, split: both }).view.wrapMode, "NONE");
  assert.equal(fromClientViewSettings(display, "zoom", { base: portrait, split: both }).view.tagMode, "HIDDEN", "falls back to the mode's set");
  assert.equal(fromClientViewSettings(display, "plain", { base: portrait, split: both }).view.hideTitle, true);
  assert.equal(fromClientViewSettings(display, "zoom", { base: landscape }).view.wrapMode, "REFLOW", "without a split: the zoom set");
});

test("taking over a manual zoom split per orientation uses the paper orientation's font size", () => {
  const display = { ...clientDisplay({ zoomSizingMode: "MANUAL", zoomFontSize: 24 }), zoomFontSizes: { LANDSCAPE: 32 } };
  const landscape = normalizePrintSettings({ paper: { orientation: "landscape" } });
  const portrait = normalizePrintSettings({ paper: { orientation: "portrait" } });
  const split = { perMode: false, perOrientation: false, fontPerOrientation: true };
  assert.equal(fromClientViewSettings(display, "zoom", { base: landscape, split }).sizing.fontSizePt, 24);
  assert.equal(fromClientViewSettings(display, "zoom", { base: portrait, split }).sizing.fontSizePt, 18);
  assert.equal(fromClientViewSettings(display, "zoom", { base: landscape }).sizing.fontSizePt, 18);
});
