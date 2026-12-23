import assert from "node:assert/strict";
import { test } from "node:test";
import { projectedImageFit, storedImageSize } from "../imageFit";

const screen = { width: 1920, height: 1080 };

test("a picture's own fit goes before the projection's, the margins stay", () => {
  assert.equal(projectedImageFit("touchOuter", undefined), "touchOuter");
  assert.equal(projectedImageFit("touchInnerMargins", undefined), "touchInnerMargins");
  assert.equal(projectedImageFit("touchInner", "stretch"), "stretch");
  assert.equal(projectedImageFit("touchInnerMargins", "touchOuter"), "touchOuterMargins");
});

test("a stored picture keeps its proportions and is large enough for its fit", () => {
  const photo = { width: 6000, height: 4000 };
  assert.deepEqual(storedImageSize(photo, screen, "touchInner"), { width: 1620, height: 1080 });
  assert.deepEqual(storedImageSize(photo, screen, "touchOuter"), { width: 1920, height: 1280 });
  assert.deepEqual(storedImageSize(photo, screen, "stretch"), { width: 1920, height: 1280 });
});

test("only a vector image is enlarged", () => {
  const small = { width: 300, height: 200 };
  assert.deepEqual(storedImageSize(small, screen, "touchOuter"), small);
  assert.deepEqual(storedImageSize(small, screen, "touchInner", true), { width: 1620, height: 1080 });
});
