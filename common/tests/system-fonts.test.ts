import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFontRows, cssFontFamily, filterFontFamilies, firstFontFamily, mergeFontFamilies } from "../system-fonts";

test("merged lists keep the first spelling and sort", () => {
  assert.deepEqual(mergeFontFamilies(["verdana", "Arial"], ["Verdana", " Georgia ", ""]), ["Arial", "Georgia", "verdana"]);
});

test("hidden system faces are left out", () => {
  assert.deepEqual(mergeFontFamilies([".SF NS", "Ubuntu"], []), ["Ubuntu"]);
});

test("a search finds every word, ignores case and accents, and ranks prefixes first", () => {
  const fonts = ["Noto Sans Mono", "Open Sans", "Sans Forgetica", "Source Sans 3", "Ősz Serif"];
  assert.deepEqual(filterFontFamilies(fonts, "sans"), ["Sans Forgetica", "Noto Sans Mono", "Open Sans", "Source Sans 3"]);
  assert.deepEqual(filterFontFamilies(fonts, "  sans  mono "), ["Noto Sans Mono"]);
  assert.deepEqual(filterFontFamilies(fonts, "osz"), ["Ősz Serif"]);
  assert.deepEqual(filterFontFamilies(fonts, "ősz"), ["Ősz Serif"]);
  assert.deepEqual(filterFontFamilies(fonts, "zzz"), []);
  assert.deepEqual(filterFontFamilies(fonts, ""), fonts);
});

test("the list shows recommended fonts first and the others under their own heading", () => {
  const rows = buildFontRows(["Arial", "Georgia"], ["Arial", "Cantarell", "Georgia", "Inter"], "");
  assert.deepEqual(rows, [
    { kind: "header", section: "recommended" },
    { kind: "font", family: "Arial" },
    { kind: "font", family: "Georgia" },
    { kind: "header", section: "all" },
    { kind: "font", family: "Cantarell" },
    { kind: "font", family: "Inter" },
  ]);
  assert.deepEqual(buildFontRows(["Arial"], ["Arial"], ""), [
    { kind: "header", section: "recommended" },
    { kind: "font", family: "Arial" },
  ]);
});

test("a search gives one list, plus the typed name unless a font has exactly that name", () => {
  const recommended = ["Arial"];
  const all = ["Arial", "Arimo", "Inter"];
  assert.deepEqual(buildFontRows(recommended, all, "ari"), [
    { kind: "font", family: "Arial" },
    { kind: "font", family: "Arimo" },
    { kind: "typed", family: "ari" },
  ]);
  assert.deepEqual(buildFontRows(recommended, all, " arial "), [{ kind: "font", family: "Arial" }]);
  assert.deepEqual(buildFontRows(recommended, all, "Comic Neue"), [{ kind: "empty" }, { kind: "typed", family: "Comic Neue" }]);
});

test("the short list has no headings and ends with the row that loads every font", () => {
  assert.deepEqual(buildFontRows(["Arial", "Tinos"], ["Arial", "Tinos"], "", "offer"), [
    { kind: "font", family: "Arial" },
    { kind: "font", family: "Tinos" },
    { kind: "more", loading: false },
  ]);
  assert.deepEqual(buildFontRows(["Arial"], ["Arial"], "Comic", "loading"), [
    { kind: "empty" },
    { kind: "typed", family: "Comic" },
    { kind: "more", loading: true },
  ]);
});

test("family names are quoted for CSS, generic keywords and lists are not", () => {
  assert.equal(cssFontFamily("Source Sans 3"), '"Source Sans 3"');
  assert.equal(cssFontFamily(' Say "hi" '), '"Say \\"hi\\""');
  assert.equal(cssFontFamily("sans-serif"), "sans-serif");
  assert.equal(cssFontFamily('"Arial", serif'), '"Arial", serif');
  assert.equal(firstFontFamily('"Times New Roman", serif'), "Times New Roman");
  assert.equal(firstFontFamily('"Say \\"hi\\""'), 'Say "hi"');
  assert.equal(firstFontFamily("Times  New Roman, serif"), "Times New Roman");
});
