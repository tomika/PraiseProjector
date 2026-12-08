import assert from "node:assert/strict";
import test from "node:test";
import { LINE_BREAK_GAIN, planColumns, type ColumnSplitItem } from "../layout/column-split";

const line = (height = 10): ColumnSplitItem => ({ height, sectionStart: false, blank: false });
const section = (height = 10): ColumnSplitItem => ({ height, sectionStart: true, blank: false });
const blank = (height = 10): ColumnSplitItem => ({ height, sectionStart: false, blank: true });

/** `sections` sections of `lines` lines each. */
function song(...lines: number[]) {
  return lines.flatMap((count, index) => [index === 0 ? line() : section(), ...Array.from({ length: count - 1 }, () => line())]);
}

test("one column, or an empty song, keeps every item in one column", () => {
  assert.deepEqual(planColumns(song(4, 4), 1), { starts: [0], heights: [80] });
  assert.deepEqual(planColumns([], 3), { starts: [0], heights: [0] });
});

test("columns balance the tallest one at section boundaries", () => {
  const split = planColumns(song(4, 4, 4, 4), 2);
  assert.deepEqual(split.starts, [0, 8]);
  assert.deepEqual(split.heights, [80, 80]);

  const three = planColumns(song(4, 4, 4), 3);
  assert.deepEqual(three.starts, [0, 4, 8]);
});

test("a blank line ends a stanza: a column may start after it but never with it", () => {
  const items = [line(), line(), blank(), line(), line(), blank(), line(), line()];
  const split = planColumns(items, 2);
  assert.deepEqual(split.starts, [0, 3]);
  // The blank line ending the first column does not count towards its height.
  assert.deepEqual(split.heights, [20, 50]);
});

test("too few section boundaries give fewer columns", () => {
  assert.deepEqual(planColumns(song(6), 3).starts, [0]);
  assert.deepEqual(planColumns(song(3, 3), 3).starts, [0, 3]);
});

test("section mode never splits a section, however unbalanced", () => {
  assert.deepEqual(planColumns(song(10, 2), 2).starts, [0, 10]);
});

test("line mode splits inside a section only when that clearly balances the columns", () => {
  // Sections of 10 and 2 lines: the section split is 100 high, a line split 60.
  assert.deepEqual(planColumns(song(10, 2), 2, "line").starts, [0, 6]);
  // Sections of 5, 5 and 1 line: the section split [5][5,1] is 60 high; a line
  // split cannot get below 60, so the section boundary is kept.
  assert.deepEqual(planColumns(song(5, 5, 1), 2, "line").starts, [0, 5]);
});

test("line mode keeps a section boundary unless the gain reaches LINE_BREAK_GAIN", () => {
  // Sections of 6 and 4 lines: section split 60, line split 50; 50 < 60 × 0.9 = 54.
  assert.ok(50 < 60 * (1 - LINE_BREAK_GAIN));
  assert.deepEqual(planColumns(song(6, 4), 2, "line").starts, [0, 5]);
  // Sections of 11 and 9 lines: section split 110, line split 100, above 99.
  assert.deepEqual(planColumns(song(11, 9), 2, "line").starts, [0, 11]);
});
