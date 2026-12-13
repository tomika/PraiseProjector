import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { LeaderDBProfile } from "../../../../common/pp-types";
import type { UploadListOptions } from "../../api/ClientApi";
import { installFakeWindow } from "../../../../tests/support/browserEnv";
import { createFakeClientApi } from "../../../../tests/support/fakeClientApi";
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
