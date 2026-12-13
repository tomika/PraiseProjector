import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { LeaderDBProfile } from "../../../../common/pp-types";
import { installFakeWindow } from "../../../../tests/support/browserEnv";
import { createFakeClientApi } from "../../../../tests/support/fakeClientApi";
import { ClientViewStore } from "../ClientViewStore";

const listing = (isPublic: boolean): LeaderDBProfile[] => [
  {
    leaderId: "leader-1",
    leaderName: "Leader",
    version: 1,
    preferences: [],
    access: "own",
    playlists: [{ label: "2026.11.22", songs: [{ songId: "a", title: "A" }], ...(isPublic ? { public: true } : {}) }],
  },
];

/** The store with getLeaderPlaylists answering each call when the test says so. */
function fixture(context: TestContext) {
  const env = installFakeWindow({ storage: { "pp-settings": JSON.stringify({ clientViewAutoScanSessions: "off" }) } });
  const fake = createFakeClientApi({ capabilities: { canControlDisplay: true, canEditWorkingPlaylist: true }, storageScope: "remote" });
  const answers: Array<{ resolve: (profiles: LeaderDBProfile[]) => void; reject: (error: Error) => void }> = [];
  fake.api.playlist.getLeaderPlaylists = () => new Promise((resolve, reject) => answers.push({ resolve, reject }));
  const store = new ClientViewStore(fake.api);
  context.after(() => {
    store.dispose();
    env.restore();
  });
  const shownPublic = () => store.getSnapshot().leaderProfiles[0]?.playlists[0]?.public === true;
  return { store, answers, shownPublic };
}

test("an older leader listing arriving late does not replace a newer one", async (context) => {
  const { store, answers, shownPublic } = fixture(context);
  const older = store.loadLeaderPlaylists();
  const newer = store.loadLeaderPlaylists();
  answers[1].resolve(listing(true));
  await newer;
  assert.equal(shownPublic(), true);
  assert.equal(store.getSnapshot().leaderProfilesLoading, false);

  answers[0].resolve(listing(false));
  await older;
  assert.equal(shownPublic(), true, "the late answer is older than the shown one");
  assert.equal(store.getSnapshot().leaderProfilesLoading, false);
});

test("an older listing still applies when the newer request fails", async (context) => {
  const { store, answers, shownPublic } = fixture(context);
  const older = store.loadLeaderPlaylists();
  const newer = store.loadLeaderPlaylists();
  answers[1].reject(new Error("offline"));
  await newer;
  answers[0].resolve(listing(true));
  await older;
  assert.equal(shownPublic(), true);
  assert.equal(store.getSnapshot().leaderProfilesLoading, false);
});

test("loading lasts until the latest request ends", async (context) => {
  const { store, answers } = fixture(context);
  const older = store.loadLeaderPlaylists();
  const newer = store.loadLeaderPlaylists();
  answers[0].resolve(listing(false));
  await older;
  assert.equal(store.getSnapshot().leaderProfilesLoading, true);
  answers[1].resolve(listing(true));
  await newer;
  assert.equal(store.getSnapshot().leaderProfilesLoading, false);
});
