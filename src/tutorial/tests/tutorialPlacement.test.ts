import assert from "node:assert/strict";
import { test } from "node:test";
import { placeWizard } from "../tutorialPlacement";

const screen = { width: 1200, height: 800 };
const long = { width: 370, height: 640, text: 450 };

test("a long text gets the height it needs beside its target", () => {
  assert.deepEqual(placeWizard({ left: 100, top: 200, width: 300, height: 500 }, long, screen), { left: 414, top: 148, maxHeight: 776 });
  assert.deepEqual(placeWizard({ left: 800, top: 20, width: 300, height: 700 }, long, screen), { left: 416, top: 20, maxHeight: 776 });
  // Longer than the screen: the text scrolls
  assert.deepEqual(placeWizard({ left: 100, top: 200, width: 300, height: 500 }, { ...long, height: 1000 }, screen), {
    left: 414,
    top: 12,
    maxHeight: 776,
  });
});

test("above and below a wide target the window gets lower rather than cover it", () => {
  const wide = { left: 0, width: 1200 };
  assert.deepEqual(placeWizard({ ...wide, top: 0, height: 100 }, long, screen), { left: 415, top: 114, maxHeight: 776 });
  assert.deepEqual(placeWizard({ ...wide, top: 0, height: 300 }, long, screen), { left: 415, top: 314, maxHeight: 474 });
  assert.deepEqual(placeWizard({ ...wide, top: 500, height: 300 }, long, screen), { left: 415, top: 12, maxHeight: 474 });
});

test("a target that fills the screen is covered from the corner", () => {
  assert.deepEqual(placeWizard({ left: 0, top: 0, width: 1200, height: 800 }, long, screen), { left: 818, top: 188, maxHeight: 600 });
  assert.deepEqual(placeWizard({ left: 0, top: 0, width: 390, height: 780 }, { ...long, width: 366 }, { width: 390, height: 780 }), {
    left: 12,
    top: 300,
    maxHeight: 468,
  });
  // The buttons and some lines of the text always have their place
  assert.equal(
    placeWizard({ left: 0, top: 0, width: 390, height: 780 }, { width: 366, height: 700, text: 300 }, { width: 390, height: 780 }).maxHeight,
    560
  );
  // A target at the bottom is covered from the top
  assert.equal(placeWizard({ left: 0, top: 200, width: 390, height: 580 }, { ...long, width: 366 }, { width: 390, height: 780 }).top, 12);
});
