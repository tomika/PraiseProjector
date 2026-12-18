import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PRINT_SETTINGS,
  migrateLegacyPrinting,
  normalizePrintSettings,
  pageContentPx,
  pageCssSize,
  pageSizeMm,
  printColumnPlan,
  printJobFromPaper,
  ptToPx,
  resolvePrintSettings,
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
    useColours: "yes",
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
  assert.equal(bad.useColours, false);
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
    useColours: true,
    paper: { size: "Letter", orientation: "landscape", marginsMm: { top: 10, right: 11, bottom: 12, left: 13 } },
  });
  assert.equal(settings.chords.chordMode, CHORDFORMAT_ROMAN);
  assert.equal(settings.chords.chordBoxType, "PIANO");
  assert.equal(settings.view.metaLayout, "SINGLE");
  assert.deepEqual(settings.columns, { mode: "fixed", count: 2 });
  assert.deepEqual(settings.sizing, { mode: "fitPage", fontSizePt: 9.5 });
  assert.equal(settings.instructions, "instructions");
  assert.equal(settings.useColours, true);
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

test("pixel and point conversion is 96 dpi", () => {
  assert.equal(ptToPx(72), 96);
  assert.equal(ptToPx(15), 20);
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
