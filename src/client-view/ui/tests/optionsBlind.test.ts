import assert from "node:assert/strict";
import test from "node:test";
import { dragHeight, gripRightOffset, openGripRightOffset, settleOptionsBlind, showsSidePane, type BlindHeights } from "../optionsBlind";

const H: BlindHeights = { strip: 100, full: 800 };

test("a short pull opens only the button rows, a long one the whole panel", () => {
  assert.equal(settleOptionsBlind("closed", 10, H), "closed", "a twitch stays closed");
  assert.equal(settleOptionsBlind("closed", 40, H), "strip");
  assert.equal(settleOptionsBlind("closed", 200, H), "strip", "a little past the rows still settles on them");
  assert.equal(settleOptionsBlind("closed", 400, H), "full");
  assert.equal(settleOptionsBlind("strip", 160, H), "strip");
  assert.equal(settleOptionsBlind("strip", 300, H), "full");
});

test("pushing up rolls the blind back stage by stage", () => {
  assert.equal(settleOptionsBlind("full", 780, H), "full", "a twitch keeps it open");
  assert.equal(settleOptionsBlind("full", 500, H), "strip");
  assert.equal(settleOptionsBlind("full", 50, H), "closed");
  assert.equal(settleOptionsBlind("strip", 90, H), "strip");
  assert.equal(settleOptionsBlind("strip", 60, H), "closed");
});

test("a drag never settles against its direction", () => {
  assert.equal(settleOptionsBlind("full", 900, H), "full");
  assert.equal(settleOptionsBlind("strip", 101, H), "strip", "pulling down never closes");
  assert.equal(settleOptionsBlind("full", 799, H), "full", "pushing up never opens further");
});

test("the dragged height follows the finger within the panel", () => {
  assert.equal(dragHeight("closed", 50, H), 50);
  assert.equal(dragHeight("closed", -50, H), 0);
  assert.equal(dragHeight("strip", 30, H), 130);
  assert.equal(dragHeight("full", 50, H), 800);
  assert.equal(dragHeight("full", -300, H), 500);
});

test("the wide layout shows the side pane only where releasing opens the whole panel", () => {
  for (const from of ["closed", "strip", "full"] as const) {
    for (let height = 0; height <= H.full; height += 5) {
      assert.equal(showsSidePane(from, height, H, false), settleOptionsBlind(from, height, H) === "full", `${from} ${height}`);
    }
  }
  // Pulling down from the rows, the whole panel opens from 275 px on (strip + a quarter of the rest).
  assert.equal(showsSidePane("strip", 270, H, false), false);
  assert.equal(showsSidePane("strip", 270, H, true), true, "once shown, it stays a little longer on the way back");
  assert.equal(showsSidePane("strip", 260, H, true), false);
});

test("the grip centres over the toolbar's slot, inside the blind", () => {
  // Portrait: a 400 px wide blind from x=0, the slot centred at x=120, an 80 px grip.
  assert.equal(gripRightOffset(0, 400, 120, 80), 240);
  // The wide layout's 56 px column at the right edge: the wider grip stays inside.
  assert.equal(gripRightOffset(0, 1000, 972, 80), 0);
  // A slot near the left edge never pushes the grip out of the blind.
  assert.equal(gripRightOffset(0, 400, 10, 80), 320);
});

test("a pulled-down grip keeps its place in portrait and centres on the side pane when wide", () => {
  assert.equal(openGripRightOffset(400, false, 80, 240), 240, "portrait: where the rolled-up grip was");
  assert.equal(openGripRightOffset(400, false, 80), 160, "portrait without a slot: the middle of the blind");
  assert.equal(openGripRightOffset(1280, true, 80, 0), 280, "wide: the middle of the side pane on the right half");
});
