import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePlaylistIndex, remapPlaylistIndex, resolvePlaylistIndex } from "../playlist-position";
import { compareDisplays, getEmptyDisplay } from "../pp-utils";

const rows = (...ids: string[]) => ids.map((songId) => ({ songId }));
const LIST = rows("a", "b", "a", "c");

test("a row index from the wire: non-negative integers only", () => {
  assert.equal(parsePlaylistIndex(2), 2);
  assert.equal(parsePlaylistIndex("3"), 3);
  assert.equal(parsePlaylistIndex(0), 0);
  for (const raw of [undefined, null, "", -1, "-1", "1.5", "x", Number.NaN]) assert.equal(parsePlaylistIndex(raw), undefined, String(raw));
});

test("the hinted row when it lists the song, else the song's first row", () => {
  assert.equal(resolvePlaylistIndex(LIST, "a", 2), 2);
  assert.equal(resolvePlaylistIndex(LIST, "a", 0), 0);
  assert.equal(resolvePlaylistIndex(LIST, "a", undefined), 0, "no hint: the first row, as before");
  assert.equal(resolvePlaylistIndex(LIST, "a", 1), 0, "a stale hint naming another song");
  assert.equal(resolvePlaylistIndex(LIST, "a", 9), 0, "a hint past the end");
  assert.equal(resolvePlaylistIndex(LIST, "x", 0), -1);
  assert.equal(resolvePlaylistIndex(LIST, "", 0), -1);
  assert.equal(resolvePlaylistIndex(undefined, "a", 0), -1);
});

test("after a list edit the same occurrence of the song stays shown", () => {
  // The second "a" (row 2) shown; a row inserted before it.
  assert.equal(remapPlaylistIndex(LIST, rows("x", "a", "b", "a", "c"), "a", 2), 3);
  // The first "a" removed: the shown second one moves up.
  assert.equal(remapPlaylistIndex(LIST, rows("b", "a", "c"), "a", 2), 1);
  // The shown second "a" removed: the remaining one.
  assert.equal(remapPlaylistIndex(LIST, rows("a", "b", "c"), "a", 2), 0);
  // The song gone altogether.
  assert.equal(remapPlaylistIndex(LIST, rows("b", "c"), "a", 2), -1);
  // No known row before: the first one.
  assert.equal(remapPlaylistIndex(LIST, rows("c", "a", "a"), "a", undefined), 1);
});

test("displays differing only in the shown row are different", () => {
  const shown = { ...getEmptyDisplay(), songId: "a" };
  assert.equal(compareDisplays({ ...shown, playlistIndex: 0 }, { ...shown, playlistIndex: 2 }), false);
  assert.equal(compareDisplays({ ...shown, playlistIndex: 2 }, { ...shown, playlistIndex: 2 }), true);
  assert.equal(compareDisplays(shown, { ...shown, playlistIndex: undefined }), true);
});
