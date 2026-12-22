import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Database } from "../Database";
import { Leader, type ListSongVersionText } from "../Leader";
import { PlaylistEntry } from "../PlaylistEntry";
import { Song } from "../Song";
import { CloudApiError, cloudApi } from "../../common/cloudApi";
import type { ListSongVersionsRequest } from "../../common/pp-types";
import { songRev } from "../../common/song-rev";

const db = Database.getInstance();
db.autoSave = false;
beforeEach(() => db.clear());

const oldText = "{title: Song}\n{start_of_verse: Verse 1}\n[G]Old words\n{end_of_verse}";
const newText = "{title: Song}\n{start_of_verse: Verse 1}\n[G]New words\n{end_of_verse}";
const date = new Date(2026, 11, 20);

function leaderWithList(songId: string, rev: string, id = "leader-1"): Leader {
  const leader = new Leader(id, "Leader", 7);
  const entry = new PlaylistEntry(songId);
  entry.rev = rev;
  leader.addSyncedPlaylist({ label: "x", scheduled: date, songs: [entry.toJSON()] });
  return leader;
}

const held = (songId: string, text = oldText): ListSongVersionText => ({
  songId,
  rev: songRev(text),
  title: "Song",
  text,
  system: "G",
  language: "hu",
});

test("a leader holds a list's song versions locally, never in its uploaded profile", () => {
  const leader = leaderWithList("song-1", songRev(oldText));
  leader.setListSongVersion(held("song-1"));
  const stored = leader.toStorageJSON();
  assert.equal(stored.listSongVersions?.length, 1);
  assert.equal("listSongVersions" in leader.toJSON(), false);
  const loaded = Leader.fromJSON(JSON.parse(JSON.stringify(stored)));
  assert.equal(loaded.getListSongVersion("song-1", songRev(oldText))?.text, oldText);
  assert.equal(loaded.clone().getListSongVersion("song-1", songRev(oldText))?.text, oldText);
});

test("a version no list names any more is not stored, and a replaced profile keeps the named ones", () => {
  const leader = leaderWithList("song-1", songRev(oldText));
  leader.setListSongVersion(held("song-1"));
  leader.setListSongVersion(held("song-2"));
  assert.deepEqual(
    leader.toStorageJSON().listSongVersions?.map((v) => v.songId),
    ["song-1"]
  );
  const newer = leaderWithList("song-1", songRev(oldText));
  newer.retainFrom(leader);
  assert.ok(newer.getListSongVersion("song-1", songRev(oldText)));
  assert.equal(newer.getListSongVersion("song-2", songRev(oldText)), undefined);
});

test("refreshing asks only for the versions shown otherwise, keeps the answers and drops what is refused", async (context) => {
  context.mock.method(db, "forceSave", () => {});
  const current = new Song(newText);
  db.addSong(current);
  const leader = leaderWithList(current.Id, songRev(oldText));
  // A second row with the version in the database needs nothing.
  leader.getPlaylist(date)!.items.push(Object.assign(new PlaylistEntry(current.Id), { rev: current.Rev }));
  db.leaders.add(leader);

  const requests: ListSongVersionsRequest[] = [];
  let answer: (request: ListSongVersionsRequest) => unknown[] = (request) =>
    request.songs.map((song) => (song.have ? { ...song, have: true } : { ...held(current.Id), songId: song.songId, rev: song.rev }));
  context.mock.method(cloudApi, "fetchListSongVersions", async (request: ListSongVersionsRequest) => {
    requests.push(request);
    return answer(request);
  });

  assert.equal(await db.refreshListSongVersions(), true);
  assert.deepEqual(requests[0], { leaderId: "leader-1", songs: [{ songId: current.Id, rev: songRev(oldText) }], kinds: true });
  assert.equal(db.findListSongVersion(current.Id, songRev(oldText))?.text, oldText);

  // Held: only asked whether it may be kept; a confirmation changes nothing.
  assert.equal(await db.refreshListSongVersions(), false);
  assert.deepEqual(requests[1].songs, [{ songId: current.Id, rev: songRev(oldText), have: true }]);

  // Left out of the answer: it may not be held any more.
  answer = () => [];
  assert.equal(await db.refreshListSongVersions(), true);
  assert.equal(db.findListSongVersion(current.Id, songRev(oldText)), undefined);
});

test("a refused leader loses every held version, an unreachable cloud none", async (context) => {
  context.mock.method(db, "forceSave", () => {});
  const leader = leaderWithList("song-1", songRev(oldText));
  leader.setListSongVersion(held("song-1"));
  db.leaders.add(leader);

  context.mock.method(cloudApi, "fetchListSongVersions", async () => {
    throw new CloudApiError("network", "offline");
  });
  assert.equal(await db.refreshListSongVersions(), false);
  assert.ok(db.findListSongVersion("song-1", songRev(oldText)));

  context.mock.method(cloudApi, "fetchListSongVersions", async () => {
    throw new CloudApiError("http", "Forbidden", { status: 403 });
  });
  assert.equal(await db.refreshListSongVersions(), true);
  assert.equal(db.findListSongVersion("song-1", songRev(oldText)), undefined);
});

test("refreshing a list narrows the request to it, and the coming lists keep the personal ones", async (context) => {
  context.mock.method(db, "forceSave", () => {});
  const leader = leaderWithList("song-1", songRev(oldText));
  const later = new Date(2027, 0, 10);
  const entry = new PlaylistEntry("song-2");
  entry.rev = songRev(newText);
  leader.addSyncedPlaylist({ label: "y", scheduled: later, songs: [entry.toJSON()] });
  db.leaders.add(leader);
  const asked: string[][] = [];
  context.mock.method(cloudApi, "fetchListSongVersions", async (request: ListSongVersionsRequest) => {
    asked.push(request.songs.map((song) => song.songId));
    return [];
  });
  await db.refreshListSongVersions({ leaderId: "leader-1", date: later });
  await db.refreshListSongVersions({ from: new Date(2027, 0, 1) });
  assert.deepEqual(asked, [["song-2"], ["song-2"]]);
});

test("a withheld version is known by its kind, stored beside the lists, and its held text goes", async (context) => {
  const current = new Song(newText);
  db.addSong(current);
  const rev = songRev(oldText);
  const leader = leaderWithList(current.Id, rev);
  leader.setListSongVersion(held(current.Id));
  db.leaders.add(leader);
  const requests: ListSongVersionsRequest[] = [];
  context.mock.method(cloudApi, "fetchListSongVersions", async (request: ListSongVersionsRequest) => {
    requests.push(request);
    return [{ songId: current.Id, rev, kind: "private" as const }];
  });
  assert.equal(await db.refreshListSongVersions(), true);
  assert.equal(requests[0].kinds, true, "the device understands withheld answers");
  assert.equal(leader.getListSongVersion(current.Id, rev), undefined);
  assert.deepEqual(leader.getListSongVersionInfo(current.Id, rev), { kind: "private" });
  assert.deepEqual(db.findListSongVersionInfo(current.Id, rev), { kind: "private" });

  const loaded = Leader.fromJSON(leader.toStorageJSON());
  assert.deepEqual(loaded.getListSongVersionInfo(current.Id, rev), { kind: "private" }, "kept for offline use");
  assert.equal(await db.refreshListSongVersions(), false, "the same answer changes nothing");
});

test("a confirmed held version takes the kind the answer tells", () => {
  const leader = leaderWithList("song-1", songRev(oldText));
  leader.setListSongVersion(held("song-1"));
  assert.deepEqual(leader.getListSongVersionInfo("song-1", songRev(oldText)), { kind: "published" }, "an older server tells no kind");
  assert.equal(
    leader.applyListSongVersionAnswer({
      songId: "song-1",
      rev: songRev(oldText),
      have: true,
      kind: "private",
      detail: "rejected",
      created: "2023-02-01T10:00:00.000Z",
    }),
    true
  );
  assert.deepEqual(leader.getListSongVersionInfo("song-1", songRev(oldText)), {
    kind: "private",
    detail: "rejected",
    created: "2023-02-01T10:00:00.000Z",
  });
  assert.equal(leader.getListSongVersion("song-1", songRev(oldText))?.text, oldText);
  assert.equal(
    leader.applyListSongVersionAnswer({
      songId: "song-1",
      rev: songRev(oldText),
      have: true,
      kind: "private",
      detail: "rejected",
      created: "2023-02-01T10:00:00.000Z",
    }),
    false
  );
});
