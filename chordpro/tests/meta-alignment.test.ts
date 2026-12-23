import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pinnedTitleShift, safeMetaAlignment } from "../layout/meta-alignment";

describe("title of a viewport-wide row", () => {
  it("starts at the left edge when it does not fit", () => {
    assert.equal(safeMetaAlignment("center", 500, 400), "left");
    assert.equal(safeMetaAlignment("center", 300, 400), "center");
  });

  it("follows an edited song only while its beginning stays visible", () => {
    // A short title over a song of the same width
    assert.equal(pinnedTitleShift("center", 40, 612, 275), 275);
    // A title wider than the song: its beginning stands at the edge
    assert.equal(pinnedTitleShift("center", 362, 612, 275), 125);
    assert.equal(pinnedTitleShift("left", 100, 612, 275), 0);
    assert.equal(pinnedTitleShift("right", 500, 612, 275), 112);
    assert.equal(pinnedTitleShift("left", 700, 612, 275), 0);
  });
});
