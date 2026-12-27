import assert from "node:assert/strict";
import { test } from "node:test";
import {
  comparableText,
  lineIdentity,
  linesOfChunks,
  matchingPosition,
  matchingScrollLeft,
  matchingScrollTop,
  pairLines,
  referenceOffset,
  type PanelGeometry,
} from "../compareScrollSync";

const LINE = 20;

/** A panel of equally high lines. */
const panel = (lines: number, viewHeight: number, screenTop = 0): PanelGeometry => ({
  centres: Array.from({ length: lines }, (_, i) => (i + 0.5) * LINE),
  contentHeight: lines * LINE,
  viewHeight,
  screenTop,
});

const words = (from: number, count: number) => Array.from({ length: count }, (_, i) => `line${String.fromCharCode(97 + from + i).repeat(4)}`);

const near = (actual: number, expected: number, message?: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? ""} expected ${expected}, got ${actual}`);

test("comparableText ignores blanks, letter case and the line break sign", () => {
  assert.equal(comparableText("  Hello \t World⏎"), "helloworld");
  assert.equal(comparableText("⏎"), "");
});

test("pairLines pairs equal lines and leaves out inserted and deleted ones", () => {
  assert.deepEqual(pairLines(["aaaa", "cccc"], ["aaaa", "bbbb", "cccc"]), [
    [0, 0],
    [1, 2],
  ]);
  assert.deepEqual(pairLines(["aaaa", "bbbb", "cccc"], ["aaaa", "cccc"]), [
    [0, 0],
    [2, 1],
  ]);
  assert.deepEqual(pairLines([], ["aaaa"]), []);
});

test("pairLines finds a reworded line among new ones", () => {
  const pairs = pairLines(["first", "amazinggracehowsweet", "last"], ["first", "xyzxyz", "qwertz", "amazinggracesosweet", "last"]);
  assert.deepEqual(pairs, [
    [0, 0],
    [1, 3],
    [2, 4],
  ]);
});

test("pairLines never pairs a line that the version lacks, and identities only with their equal", () => {
  assert.deepEqual(pairLines(["aaaa", null, "bbbb"], ["aaaa", "bbbb"]), [
    [0, 0],
    [2, 1],
  ]);
  assert.deepEqual(pairLines([lineIdentity("lyricist"), "aaaa"], [lineIdentity("lyricistx"), "aaaa"]), [[1, 1]]);
});

test("pairLines keeps a repeated chorus together", () => {
  const chorus = ["choone", "chotwo", "chothree"];
  const pairs = pairLines(["start", ...chorus, "end"], ["begin", ...chorus, "", ...chorus, "finish"]);
  const targets = pairs.map(([, target]) => target);
  assert.equal(targets.length, 3);
  assert.deepEqual(
    targets.map((target) => target - targets[0]),
    [0, 1, 2]
  );
});

test("the reference moves from the top edge to the middle and on to the bottom edge", () => {
  // 100 high view, 500 high content: 400 to scroll.
  assert.deepEqual(
    [0, 25, 50, 200, 350, 375, 400].map((top) => referenceOffset(top, 100, 500)),
    [0, 25, 50, 50, 50, 75, 100]
  );
  // Content of exactly two views: the middle part has no length.
  assert.deepEqual(
    [0, 49, 50, 51, 100].map((top) => referenceOffset(top, 100, 200)),
    [0, 49, 50, 51, 100]
  );
  // Lower content: still from edge to edge.
  assert.deepEqual(
    [0, 20, 40].map((top) => referenceOffset(top, 100, 140)),
    [0, 50, 100]
  );
  assert.equal(referenceOffset(0, 100, 80), 0);
});

test("matchingPosition meets the middles of paired lines and interpolates between them", () => {
  const source = panel(3, 40);
  const target = panel(5, 40);
  const pairs: [number, number][] = [
    [0, 0],
    [1, 3],
    [2, 4],
  ];
  assert.equal(matchingPosition(10, pairs, source, target), 10);
  assert.equal(matchingPosition(30, pairs, source, target), 70);
  assert.equal(matchingPosition(20, pairs, source, target), 40);
  assert.equal(matchingPosition(0, pairs, source, target), 0);
  assert.equal(matchingPosition(60, pairs, source, target), 100);
});

test("equal versions scroll by the same amount, also when a view begins lower", () => {
  const pairs = pairLines(words(0, 20), words(0, 20));
  for (let top = 0; top <= 300; top += 7) near(matchingScrollTop(top, pairs, panel(20, 100), panel(20, 100)), top);
  // The target's view begins 30 lower on the screen: its content is scrolled 30 more.
  near(matchingScrollTop(150, pairs, panel(20, 100, 0), panel(20, 100, 30)), 180);
  assert.equal(matchingScrollTop(0, pairs, panel(20, 100, 0), panel(20, 100, 30)), 0);
});

test("the matching line stands at the height of the reference line", () => {
  const before = words(0, 24);
  const after = [...before.slice(0, 10), "xxxx1", "yyyy2", "zzzz3", ...before.slice(10)];
  const pairs = pairLines(before, after);
  const source = panel(before.length, 100, 40);
  const target = panel(after.length, 120, 25);
  for (const [a, b] of pairs.slice(6, 18)) {
    // The source's middle is on the line, as in the constant part.
    const top = source.centres[a] - 50;
    const targetTop = matchingScrollTop(top, pairs, source, target);
    near(target.screenTop + target.centres[b] - targetTop, source.screenTop + 50, `line ${a}`);
  }
});

test("both ends of the content belong together, and nothing jumps on the way", () => {
  const before = words(0, 24);
  const after = [...before.slice(3, 10), "xxxx1", "yyyy2", "zzzz3", ...before.slice(10, 20), "vvvv4"];
  const pairs = pairLines(before, after);
  for (const [viewA, viewB, topB] of [
    [100, 100, 0],
    [100, 140, 30],
    [300, 100, -20],
  ]) {
    const source = panel(before.length, viewA);
    const target = panel(after.length, viewB, topB);
    const range = source.contentHeight - viewA;
    assert.equal(matchingScrollTop(0, pairs, source, target), 0);
    assert.equal(matchingScrollTop(range, pairs, source, target), target.contentHeight - viewB);
    let last = 0;
    for (let top = 0; top <= range; top += 0.25) {
      const next = matchingScrollTop(top, pairs, source, target);
      assert.ok(Math.abs(next - last) <= 4, `a step of ${next - last} at ${top}`);
      last = next;
    }
  }
});

test("a panel that lacks lines waits for its line instead of going back", () => {
  const before = words(0, 24);
  // From the 120 high view of 480 high content: a missing block near the beginning, near the end.
  for (const [from, to] of [
    [2, 7],
    [18, 22],
  ]) {
    const after = [...before.slice(0, from), ...before.slice(to)];
    const source = panel(before.length, 120);
    const target = panel(after.length, 120);
    const pairs = pairLines(before, after);
    let last = 0;
    let waited = 0;
    for (let top = 0; top <= 360; top += 0.5) {
      const next = matchingScrollTop(top, pairs, source, target);
      assert.ok(next >= last - 1e-6, `back by ${last - next} at ${top}`);
      if (next === last) waited++;
      last = next;
    }
    assert.ok(waited > 0);
    near(last, target.contentHeight - 120);
  }
  // Past the wait the lines are level again.
  const pairs = pairLines(before, [...before.slice(0, 2), ...before.slice(7)]);
  near(matchingScrollTop(200, pairs, panel(24, 120), panel(19, 120)), 100);
});

test("the panels never move against each other, whatever differs", () => {
  let seed = 7;
  const random = (limit: number) => (seed = (seed * 16807) % 2147483647) % limit;
  for (let round = 0; round < 300; round++) {
    const before = words(0, 5 + random(45));
    const after = before.flatMap((line) => (random(5) === 0 ? [] : random(6) === 0 ? [line, `new${random(1000)}`] : [line]));
    const pairs = pairLines(before, after);
    const source = panel(before.length, 40 + random(400), random(60));
    const target = panel(after.length, 40 + random(400), random(60));
    const range = source.contentHeight - source.viewHeight;
    let last = 0;
    for (let top = 0; top <= range; top += 1) {
      const next = matchingScrollTop(top, pairs, source, target);
      assert.ok(next >= last - 1e-6, `round ${round}: back by ${last - next} at ${top}`);
      last = next;
    }
    if (range > 0) near(matchingScrollTop(range, pairs, source, target), Math.max(0, target.contentHeight - target.viewHeight), `round ${round}`);
  }
});

test("sideways the panels keep the same proportion", () => {
  assert.equal(matchingScrollLeft(50, 200, 100), 25);
  assert.equal(matchingScrollLeft(200, 200, 60), 60);
  assert.equal(matchingScrollLeft(10, 100, 0), 0);
  assert.equal(matchingScrollLeft(0, 0, 100), null);
});

test("linesOfChunks tells which version has each line of the differences", () => {
  const chunk = (text: string, added = false, removed = false) => ({ text, added, removed });
  assert.deepEqual(linesOfChunks([chunk("one\n"), chunk("old\n", false, true), chunk("two "), chunk("new", true), chunk("\n\nend")]), [
    { before: "one", after: "one" },
    { before: "old", after: null },
    { before: "two", after: "twonew" },
    { before: "", after: "" },
    { before: "end", after: "end" },
  ]);
  assert.deepEqual(linesOfChunks([chunk("a\n")]), [{ before: "a", after: "a" }]);
  assert.deepEqual(linesOfChunks([]), []);
});
