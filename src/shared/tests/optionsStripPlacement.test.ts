import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeOptionsStripPlacement } from "../optionsStripPlacement.ts";
import { pickProfileSettings, withProfileSettings } from "../../services/settingsProfileModel.ts";

test("the strip placement keeps a valid value and carries the replaced boolean over", () => {
  assert.equal(normalizeOptionsStripPlacement("shift"), "shift");
  assert.equal(normalizeOptionsStripPlacement(undefined), "shift", "the default slides the song down");
  assert.equal(normalizeOptionsStripPlacement("bogus"), "shift");
  assert.equal(normalizeOptionsStripPlacement(undefined, false), "reflow", "covering off meant the re-laid-out push");
  assert.equal(normalizeOptionsStripPlacement(undefined, true), "cover", "covering on stays covering");
  assert.equal(normalizeOptionsStripPlacement("bogus", false), "reflow");
  assert.equal(normalizeOptionsStripPlacement("cover", false), "cover", "a stored new value wins");
});

test("a profile stored with the replaced boolean keeps its choice", () => {
  const legacy = { clientViewOptionsStripCoversSong: false } as Record<string, unknown>;
  assert.equal(pickProfileSettings(legacy).clientViewOptionsStripPlacement, "reflow");
  const switched = withProfileSettings({ ...legacy, theme: "dark" } as never, {});
  assert.equal((switched as Record<string, unknown>).clientViewOptionsStripCoversSong, undefined, "the boolean leaves with its successor");
});
