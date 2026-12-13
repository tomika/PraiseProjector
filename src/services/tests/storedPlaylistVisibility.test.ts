import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudApi } from "../../../common/cloudApi";
import { PERSONAL_LIST_NOT_SHARED, setStoredPlaylistPublic } from "../storedPlaylistVisibility";

test("a personal list is never made public, nothing reaches the cloud", async (t) => {
  const setPublic = t.mock.method(cloudApi, "setPlaylistPublic", async () => "OK");
  const store = t.mock.method(cloudApi, "storeList", async () => "OK");
  const personal = { label: "★ Easter", scheduled: new Date(1980, 0, 2), songs: [] };
  assert.equal(await setStoredPlaylistPublic("leader", personal, true), PERSONAL_LIST_NOT_SHARED);
  assert.equal(setPublic.mock.callCount(), 0);
  assert.equal(store.mock.callCount(), 0);
  // Making one private (an old public flag) still goes through.
  assert.equal(await setStoredPlaylistPublic("leader", personal, false), "OK");
  assert.equal(setPublic.mock.callCount(), 1);
});

test("a dated list is made public in the cloud", async (t) => {
  const setPublic = t.mock.method(cloudApi, "setPlaylistPublic", async () => "OK");
  const dated = { label: "2026.12.13", scheduled: new Date(2026, 11, 13), songs: [] };
  assert.equal(await setStoredPlaylistPublic("leader", dated, true), "OK");
  assert.deepEqual(setPublic.mock.calls[0].arguments, ["leader", "2026.12.13", true]);
});
