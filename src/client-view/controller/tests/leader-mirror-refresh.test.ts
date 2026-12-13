import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { LeaderDBProfile } from "../../../../common/pp-types";
import { installFakeWindow } from "../../../../tests/support/browserEnv";
import { createFakeClientApi } from "../../../../tests/support/fakeClientApi";
import { ClientViewStore } from "../ClientViewStore";

const leader = (leaderId: string, access: "own" | "public", labels: string[]): LeaderDBProfile => ({
  leaderId,
  leaderName: leaderId,
  version: 1,
  preferences: [],
  access,
  playlists: labels.map((label) => ({ label, songs: [{ songId: "a", title: "A" }] })),
});

/** The store over a listing the test changes, with a mirror refresh it ends. */
function fixture(context: TestContext) {
  const env = installFakeWindow({ storage: { "pp-settings": JSON.stringify({ clientViewAutoScanSessions: "off" }) } });
  const fake = createFakeClientApi({ capabilities: { canControlDisplay: true, canEditWorkingPlaylist: true }, storageScope: "remote" });
  let listing: LeaderDBProfile[] = [];
  let endRefresh: (() => void) | undefined;
  fake.api.playlist.getLeaderPlaylists = async () => listing;
  fake.api.playlist.refreshLeaderPlaylists = () => new Promise<void>((resolve) => (endRefresh = resolve));
  const store = new ClientViewStore(fake.api);
  context.after(() => {
    store.dispose();
    env.restore();
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    store,
    settle,
    setListing: (next: LeaderDBProfile[]) => (listing = next),
    endRefresh: () => endRefresh?.(),
  };
}

test("the stored leaders show at once while the mirror refresh runs", async (context) => {
  const { store, settle, setListing, endRefresh } = fixture(context);
  setListing([leader("own-1", "own", ["2026.12.13"])]);
  store.setListMode("leaderlists");
  await settle();
  let state = store.getSnapshot();
  assert.deepEqual(
    state.leaderProfiles.map((p) => p.leaderId),
    ["own-1"]
  );
  assert.equal(state.leaderProfilesRefreshing, true);
  assert.equal(state.selectedLeaderId, "own-1");

  setListing([leader("own-1", "own", ["2026.12.13"]), leader("public-1", "public", ["2026.12.06"])]);
  endRefresh();
  await settle();
  state = store.getSnapshot();
  assert.deepEqual(
    state.leaderProfiles.map((p) => p.leaderId),
    ["own-1", "public-1"]
  );
  assert.equal(state.leaderProfilesRefreshing, false);
  assert.equal(state.leaderProfilesLoading, false);
});

test("an empty stored listing is still refreshing, not final", async (context) => {
  const { store, settle, endRefresh } = fixture(context);
  store.setListMode("leaderlists");
  await settle();
  assert.equal(store.getSnapshot().leaderProfiles.length, 0);
  assert.equal(store.getSnapshot().leaderProfilesRefreshing, true);
  endRefresh();
  await settle();
  assert.equal(store.getSnapshot().leaderProfilesRefreshing, false);
});

test("the stored listing keeps a pick only the refreshed mirror brings", async (context) => {
  const { store, settle, setListing, endRefresh } = fixture(context);
  setListing([leader("own-1", "own", ["2026.12.13"]), leader("public-1", "public", ["2026.12.06"])]);
  store.setListMode("leaderlists");
  await settle();
  endRefresh();
  await settle();
  store.selectLeader("public-1");
  store.setListMode("database");

  // The stored mirror lost the leader; the refresh brings it back with a new list.
  setListing([leader("own-1", "own", ["2026.12.13"])]);
  store.setListMode("leaderlists");
  await settle();
  assert.equal(store.getSnapshot().selectedLeaderId, "public-1", "the provisional listing must not drop the pick");
  assert.equal(store.getSnapshot().selectedPlaylistLabel, "2026.12.06");

  setListing([leader("own-1", "own", ["2026.12.13"]), leader("public-1", "public", ["2026.12.13", "2026.12.06"])]);
  endRefresh();
  await settle();
  assert.equal(store.getSnapshot().selectedLeaderId, "public-1");
  assert.equal(store.getSnapshot().selectedPlaylistLabel, "2026.12.06");
});

test("a pick missing after the refresh falls back to the first leader", async (context) => {
  const { store, settle, setListing, endRefresh } = fixture(context);
  setListing([leader("own-1", "own", ["2026.12.13"]), leader("public-1", "public", ["2026.12.06"])]);
  store.setListMode("leaderlists");
  await settle();
  endRefresh();
  await settle();
  store.selectLeader("public-1");

  setListing([leader("own-1", "own", ["2026.12.13"])]);
  void store.refreshLeaderPlaylists();
  await settle();
  assert.equal(store.getSnapshot().selectedLeaderId, "public-1");
  endRefresh();
  await settle();
  assert.equal(store.getSnapshot().selectedLeaderId, "own-1");
  assert.equal(store.getSnapshot().selectedPlaylistLabel, "2026.12.13");
});
