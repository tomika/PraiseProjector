import assert from "node:assert/strict";
import { test } from "node:test";
import { listVersionMarkIcon } from "../ListVersionMarkIcon";
import type { ListVersionMark } from "../../../common/list-song-version-info";

const mark = (over: Partial<ListVersionMark>): ListVersionMark => ({ kind: "published", unknown: false, unresolved: [], state: "none", ...over });

test("a mark's picture tells the kind; the reader's own version is no hidden one", () => {
  assert.equal(listVersionMarkIcon(mark({})), "song-other-version.svg");
  assert.equal(listVersionMarkIcon(mark({ state: "shown" })), "song-other-version-shown.svg");
  assert.equal(listVersionMarkIcon(mark({ kind: "private", detail: "rejected", state: "held" })), "song-private-version.svg");
  assert.equal(listVersionMarkIcon(mark({ kind: "private" })), "song-hidden-version.svg", "withheld: nothing to compare");
  assert.equal(listVersionMarkIcon(mark({ kind: "private", state: "shown" })), "song-private-version-shown.svg");
  assert.equal(listVersionMarkIcon(mark({ kind: "private", own: true })), "song-other-version.svg", "the own one is never hidden");
  assert.equal(listVersionMarkIcon(mark({ kind: "private", own: true, state: "held" })), "song-other-version.svg");
  assert.equal(listVersionMarkIcon(mark({ kind: "private", own: true, state: "shown" })), "song-other-version-shown.svg");
  assert.equal(listVersionMarkIcon(mark({ kind: "unavailable" })), "song-unavailable-version.svg");
});
