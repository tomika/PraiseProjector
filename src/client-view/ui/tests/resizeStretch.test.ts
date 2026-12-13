import assert from "node:assert/strict";
import { test } from "node:test";
import { stretchedFitTransform, type AppliedFit } from "../resizeStretch";

const fitted: AppliedFit = { songWidth: 500, scale: 2, pane: { width: 1000, scrollWidth: 985, height: 800 }, scrolls: false };

test("a full page shrinks with the pane's tighter dimension and stays centred", () => {
  const { scale, translateX } = stretchedFitTransform(fitted, "FIT_PAGE", { width: 500, scrollWidth: 485, height: 760 });
  assert.equal(scale, 1);
  assert.equal(translateX, 0);
  const taller = stretchedFitTransform(fitted, "FIT_PAGE", { width: 1000, scrollWidth: 985, height: 400 });
  assert.equal(taller.scale, 1);
  assert.equal(taller.translateX, 250);
});

test("a page fitted to its width follows the width, beside the scrollbar when it scrolls", () => {
  const scrolling: AppliedFit = { ...fitted, songWidth: 492.5, scrolls: true };
  const { scale, translateX } = stretchedFitTransform(scrolling, "FIT_WIDTH", { width: 1500, scrollWidth: 1477.5, height: 300 });
  assert.equal(scale, 3);
  assert.ok(Math.abs(translateX) < 1e-9);
});

test("a manual font size keeps its scale and is re-centred", () => {
  const { scale, translateX } = stretchedFitTransform(fitted, "MANUAL", { width: 1200, scrollWidth: 1185, height: 800 });
  assert.equal(scale, 2);
  assert.equal(translateX, 100);
});
