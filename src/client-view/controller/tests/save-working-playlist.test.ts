import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { LeaderDBProfile } from "../../../../common/pp-types";
import type { UploadListOptions } from "../../api/ClientApi";
import { installFakeWindow } from "../../../../tests/support/browserEnv";
import { createFakeClientApi } from "../../../../tests/support/fakeClientApi";
import { scheduleVersionRefresh } from "../../../shared/scheduleVersionRefresh";
import { ClientViewStore } from "../ClientViewStore";

const dated = new Date(2026, 11, 13);
const personalDay = new Date(1983, 4, 5);
const OWN: LeaderDBProfile = {
  leaderId: "own",
  leaderName: "Own",
  version: 1,
  access: "own",
  preferences: [],
  playlists: [
    { label: "2026.12.13", scheduled: dated, songs: [] },
    { label: "★ Advent", scheduled: personalDay, songs: [] },
    { label: "1983.05.06", scheduled: new Date(1983, 4, 6), songs: [] },
  ],
};
// Another leader's profile with the same id must not feed the dialog.
const LISTED: LeaderDBProfile = { ...OWN, visibility: "group", playlists: [{ label: "2026.01.01", scheduled: new Date(2026, 0, 1), songs: [] }] };

function fixture(context: TestContext, canPersistPlaylist = true) {
  const env = installFakeWindow({ storage: { "pp-settings": JSON.stringify({ clientViewAutoScanSessions: "off" }) } });
  const fake = createFakeClientApi({ capabilities: { canControlDisplay: true, canEditWorkingPlaylist: true, canPersistPlaylist } });
  const uploads: UploadListOptions[] = [];
  let answers = ["OK"];
  fake.api.playlist.saveTarget = () => ({ leaderId: "own", leaderName: "Own" });
  fake.api.playlist.getLeaderPlaylists = async () => [LISTED, OWN];
  fake.api.playlist.upload = async (options) => {
    uploads.push(options ?? {});
    return answers.shift() ?? "OK";
  };
  const store = new ClientViewStore(fake.api);
  context.after(() => {
    store.dispose();
    env.restore();
  });
  return {
    store,
    api: fake.api,
    uploads,
    answer: (...next: string[]) => {
      answers = next;
    },
  };
}

test("the save dialog shows the target leader's days and personal lists", async (context) => {
  const { store } = fixture(context);
  await store.init({ entryMode: "standalone" });
  await store.openSaveDialog();
  const dialog = store.getSnapshot().saveDialog;
  assert.ok(dialog);
  assert.equal(dialog.loading, false);
  assert.deepEqual(dialog.target, { leaderId: "own", leaderName: "Own" });
  assert.deepEqual(
    dialog.dates.map((date) => date.getTime()),
    [dated.getTime()]
  );
  // A personal day whose label lost its name stays a personal list, without a name.
  assert.deepEqual(
    dialog.personal.map(({ date, name }) => [date.getTime(), name]),
    [
      [personalDay.getTime(), "Advent"],
      [new Date(1983, 4, 6).getTime(), ""],
    ]
  );
});

test("saving uploads a day or a personal list; only success closes the dialog", async (context) => {
  const { store, uploads, answer } = fixture(context);
  await store.init({ entryMode: "standalone" });
  await store.openSaveDialog();
  answer("OVERWRITE");
  assert.equal(await store.saveWorkingPlaylist(dated, undefined, false), "OVERWRITE");
  assert.ok(store.getSnapshot().saveDialog, "an answer other than OK keeps the dialog open");
  answer("OK");
  assert.equal(await store.saveWorkingPlaylist(dated, undefined, true), "OK");
  assert.equal(store.getSnapshot().saveDialog, null);
  assert.equal(await store.saveWorkingPlaylist(personalDay, "Advent", true), "OK");
  assert.deepEqual(uploads, [
    { label: "2026.12.13", scheduled: dated, forced: false },
    { label: "2026.12.13", scheduled: dated, forced: true },
    { scheduled: personalDay, personalName: "Advent", forced: true },
  ]);
});

test("without the right to save, the dialog does not open", async (context) => {
  const { store } = fixture(context, false);
  await store.init({ entryMode: "standalone" });
  await store.openSaveDialog();
  assert.equal(store.getSnapshot().saveDialog, null);
});

test("saving elsewhere offers the songs' current versions; back to the source it does not by default", async (context) => {
  const songText = (words: string) => `{title:Song}\n{start_of_verse:Verse 1}\n${words}\n{end_of_verse}\n`;
  const stored: LeaderDBProfile = {
    ...OWN,
    playlists: [
      { label: "2026.12.13", scheduled: dated, songs: [{ songId: "s", title: "Song", transpose: 0, capo: -1, instructions: "", rev: "old" }] },
    ],
  };
  const { store, uploads, api } = fixture(context);
  api.playlist.getLeaderPlaylists = async () => [stored];
  let loads = 0;
  api.song.getSongData = async () => {
    loads++;
    return { text: songText("new"), system: "G" };
  };
  await store.init({ entryMode: "standalone" });
  await store.loadLeaderPlaylists();
  store.selectLeader("own");
  store.selectLeaderDate("2026.12.13");
  const replaced = store.replaceWithLeaderPlaylist();
  store.resolveConfirm(true);
  await replaced;

  await store.openSaveDialog();
  const dialog = store.getSnapshot().saveDialog;
  assert.ok(dialog?.versions);
  assert.ok(loads > 0, "a song not seen yet is loaded to compare");
  assert.deepEqual(dialog.source && { leaderId: dialog.source.leaderId, scheduledAt: dialog.source.scheduledAt }, {
    leaderId: "own",
    scheduledAt: dated.getTime(),
  });
  assert.deepEqual(
    dialog.versions.rows.map(({ songId, rev }) => [songId, rev]),
    [["s", "old"]]
  );
  const option = scheduleVersionRefresh(dialog.versions, dialog.source, "own", (key) => key);
  assert.equal(option?.onByDefault(dated), false);
  assert.equal(option?.onByDefault(new Date(2026, 11, 20)), true);
  assert.equal(option?.onByDefault(null), true);

  const next = new Date(2026, 11, 20);
  await store.saveWorkingPlaylist(next, undefined, false, true);
  assert.deepEqual(uploads.at(-1)?.versionRows, dialog.versions.rows);
  await store.openSaveDialog();
  assert.equal(store.getSnapshot().saveDialog?.source?.scheduledAt, next.getTime(), "the saved list is the source now");
  await store.setPlaylist([
    { songId: "x", title: "X", transpose: 0, capo: -1, instructions: "" },
    { songId: "y", title: "Y", transpose: 0, capo: -1, instructions: "" },
  ]);
  await store.openSaveDialog();
  assert.equal(store.getSnapshot().saveDialog?.source, null, "another list has no source");
});
