import assert from "node:assert/strict";
import test from "node:test";
import { LINE_BREAK_GAIN, PAGED_SECTION_SLACK, planColumns, planPagedColumns, type ColumnSplitItem } from "../layout/column-split";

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

// ── Paged columns (printouts) ──

/** Every slot holds `capacity` except the first page's, shorter by `firstPageShortfall`. */
function pagedCapacity(capacity: number, columnsPerPage: number, firstPageShortfall = 0) {
  return (slot: number) => (slot < columnsPerPage ? capacity - firstPageShortfall : capacity);
}

test("paged columns fill one after the other at section boundaries", () => {
  // Sections of 4 lines (40 px); a column holds 85 px: two sections each.
  const columns = planPagedColumns(song(4, 4, 4, 4, 4), 2, pagedCapacity(85, 2), 85);
  assert.deepEqual(
    columns.map(({ start, end, slot, height }) => [start, end, slot, height]),
    [
      [0, 8, 0, 80],
      [8, 16, 1, 80],
      [16, 20, 2, 40],
    ]
  );
});

test("a section that does not fit moves on whole, unless it would not fit an empty column either", () => {
  // 3 + 5 lines in a 60 px column: the 5-line section moves on to the next column.
  const kept = planPagedColumns(song(3, 5), 1, pagedCapacity(60, 1), 60);
  assert.deepEqual(
    kept.map(({ start, end }) => [start, end]),
    [
      [0, 3],
      [3, 8],
    ]
  );
  // A 9-line section never fits 60 px: the column breaks inside it instead of leaving a gap.
  const broken = planPagedColumns(song(3, 9), 1, pagedCapacity(60, 1), 60);
  assert.deepEqual(
    broken.map(({ start, end }) => [start, end]),
    [
      [0, 6],
      [6, 12],
    ]
  );
});

test("line breaks fill a column unless a section boundary keeps most of it", () => {
  // 2 + 6 lines, 70 px: the section boundary keeps only 20 of 70 px, so the line wins.
  const lines = planPagedColumns(song(2, 6), 1, pagedCapacity(70, 1), 70, "line");
  assert.deepEqual(lines[0], { start: 0, end: 7, slot: 0, height: 70 });
  // 6 + 4 lines, 70 px: the boundary keeps 60 of 70 px (more than 1 - slack), so it wins.
  const sections = planPagedColumns(song(6, 4), 1, pagedCapacity(70, 1), 70, "line");
  assert.equal(sections[0].end, 6);
  assert.ok(60 >= 70 * (1 - PAGED_SECTION_SLACK));
});

test("the first page's shorter slots are skipped by an item that only fits a full one", () => {
  // The title leaves 15 px on the first page; a 40 px score goes to the second page.
  const columns = planPagedColumns([section(40), section(40)], 1, pagedCapacity(100, 1, 85), 100);
  assert.deepEqual(
    columns.map(({ start, end, slot }) => [start, end, slot]),
    [[0, 2, 1]]
  );
});

test("an item taller than every column takes a column of its own", () => {
  const columns = planPagedColumns([section(30), section(250), section(30)], 1, pagedCapacity(100, 1), 100);
  assert.deepEqual(
    columns.map(({ start, end, slot }) => [start, end, slot]),
    [
      [0, 1, 0],
      [1, 2, 1],
      [2, 3, 2],
    ]
  );
});

test("blank lines stay at the end of a column and never start one", () => {
  const items = [line(), line(), blank(), line(), line(), blank(), line(), line()];
  const columns = planPagedColumns(items, 1, pagedCapacity(45, 1), 45);
  assert.deepEqual(
    columns.map(({ start, end, height }) => [start, end, height]),
    [
      [0, 3, 20],
      [3, 6, 20],
      [6, 8, 20],
    ]
  );
});

test("the last page's columns are balanced when the balanced ones fit", () => {
  // Everything fits the first column; balanced, the second section takes the second column.
  const short = planPagedColumns(song(4, 4), 2, pagedCapacity(200, 2), 200);
  assert.deepEqual(
    short.map(({ start, end, slot }) => [start, end, slot]),
    [
      [0, 4, 0],
      [4, 8, 1],
    ]
  );
  // Earlier pages stay filled; only the last page's remainder is balanced.
  const long = planPagedColumns(song(4, 4, 4, 4, 4, 4), 2, pagedCapacity(85, 2), 85);
  assert.deepEqual(
    long.map(({ start, end, slot }) => [start, end, slot]),
    [
      [0, 8, 0],
      [8, 16, 1],
      [16, 20, 2],
      [20, 24, 3],
    ]
  );
});
