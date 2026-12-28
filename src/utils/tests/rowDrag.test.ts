import assert from "node:assert/strict";
import { test } from "node:test";
import { draggedRowPlace, type RowBox } from "../rowDrag";

const GAP = 8;

/** The others' boxes with a row of this height standing at `place`, and the box of its slot. */
function layout(heights: readonly number[], place: number, height: number): { others: RowBox[]; slot: number } {
  let top = 0;
  let slot = 0;
  const others: RowBox[] = [];
  for (let index = 0; index <= heights.length; index++) {
    if (index === place) {
      slot = top;
      top += height + GAP;
    }
    if (index < heights.length) {
      others.push({ top, height: heights[index] });
      top += heights[index] + GAP;
    }
  }
  return { others, slot };
}

test("a row that has not been moved keeps its place", () => {
  for (const height of [20, 60, 200])
    for (let place = 0; place <= 3; place++) {
      const { others, slot } = layout([40, 120, 30], place, height);
      assert.equal(draggedRowPlace(others, place, { top: slot, height }), place);
    }
});

test("a row passes a neighbour at its middle, and settles in the place it has reached", () => {
  const heights = [40, 120, 30, 60];
  for (const height of [20, 60, 200])
    for (let from = 0; from <= heights.length; from++)
      for (let top = -50; top <= 400; top += 3) {
        const place = draggedRowPlace(layout(heights, from, height).others, from, { top, height });
        assert.ok(place >= 0 && place <= heights.length);
        // Laid out in its new place, the same position does not send it back
        assert.equal(draggedRowPlace(layout(heights, place, height).others, place, { top, height }), place);
      }
});

test("the ends of the list can be reached", () => {
  const { others } = layout([40, 120, 30], 1, 50);
  assert.equal(draggedRowPlace(others, 1, { top: 0, height: 50 }), 0);
  assert.equal(draggedRowPlace(others, 1, { top: 214, height: 50 }), 3);
  assert.equal(draggedRowPlace([], 0, { top: 30, height: 50 }), 0);
});
