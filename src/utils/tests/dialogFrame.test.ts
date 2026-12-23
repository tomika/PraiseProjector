import assert from "node:assert/strict";
import { test } from "node:test";
import { dragDialogFrame, fitDialogFrame, readDialogFrame } from "../dialogFrame";

const viewport = { width: 1000, height: 800 };
const minimum = { width: 400, height: 300 };
const frame = { left: 100, top: 100, width: 600, height: 500 };

test("a resize grows and shrinks the dialog around its centre", () => {
  assert.deepEqual(dragDialogFrame(frame, "resize", 50, 20, viewport, minimum), { left: 50, top: 80, width: 700, height: 540 });
  assert.deepEqual(dragDialogFrame(frame, "resize", -50, -20, viewport, minimum), { left: 150, top: 120, width: 500, height: 460 });
});

test("a resize stops at the app's window and at the smallest size", () => {
  assert.deepEqual(dragDialogFrame(frame, "resize", 5000, 5000, viewport, minimum), { left: 0, top: 0, width: 1000, height: 800 });
  assert.deepEqual(dragDialogFrame(frame, "resize", 125, 0, viewport, minimum), { left: 0, top: 100, width: 850, height: 500 });
  assert.deepEqual(dragDialogFrame(frame, "resize", -5000, -5000, viewport, minimum), { left: 200, top: 200, width: 400, height: 300 });
});

test("moving keeps the size and the whole dialog in the window", () => {
  assert.deepEqual(dragDialogFrame(frame, "move", 5000, -5000, viewport, minimum), { left: 400, top: 0, width: 600, height: 500 });
});

test("a stored frame fits a smaller window", () => {
  assert.deepEqual(fitDialogFrame({ left: 900, top: 50, width: 1500, height: 500 }, viewport, minimum), {
    left: 0,
    top: 50,
    width: 1000,
    height: 500,
  });
  assert.deepEqual(fitDialogFrame(frame, { width: 300, height: 200 }, minimum), { left: 0, top: 0, width: 300, height: 200 });
});

test("a broken stored frame is ignored", () => {
  assert.deepEqual(readDialogFrame({ ...frame, extra: 1 }), frame);
  for (const value of [null, 1, "x", {}, { ...frame, left: null }, { ...frame, width: NaN }]) assert.equal(readDialogFrame(value), null);
});
