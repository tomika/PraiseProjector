import assert from "node:assert/strict";
import { test } from "node:test";
import { updateStoredPlaylistOrigin } from "../playlistOrigin";

test("editing a stored list updates only a working copy linked to that exact list", () => {
  const origin = { leaderId: "leader", scheduledAt: Date.UTC(1980, 0, 1), label: "★ Rehearsal" };
  assert.deepEqual(updateStoredPlaylistOrigin(origin, { origin, newLabel: "★ Sunday" }), { ...origin, label: "★ Sunday" });
  assert.equal(updateStoredPlaylistOrigin(origin, { origin, newLabel: null }), null);

  const other = { ...origin, label: "★ Other" };
  assert.equal(updateStoredPlaylistOrigin(other, { origin, newLabel: null }), other);
});
