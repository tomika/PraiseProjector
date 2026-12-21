import assert from "node:assert/strict";
import { test } from "node:test";
import { Database } from "../../../db-common/Database";
import { Leader } from "../../../db-common/Leader";
import { PlaylistEntry } from "../../../db-common/PlaylistEntry";
import { Song } from "../../../db-common/Song";
import { songRev } from "../../../common/song-rev";
import {
  chooseListVersion,
  heldListVersion,
  isListVersionSong,
  listVersionSong,
  showsListVersion,
  subscribeListVersionChoices,
} from "../listVersionSongs";

const text = "{title: Song}\n{start_of_verse}\n[G]Old words\n{end_of_verse}";

test("a list version keeps the song's id and counts as one in every clone", () => {
  const song = listVersionSong({ songId: "song-1", rev: songRev(text), title: "Song", text, system: "G", language: "hu" });
  assert.equal(song.Id, "song-1");
  assert.equal(song.Text, new Song(text).Text);
  assert.ok(isListVersionSong(song));
  assert.ok(isListVersionSong(song.clone()));
});

test("the song itself, or another text of it, is no list version", () => {
  listVersionSong({ songId: "song-2", rev: songRev(text), title: "Song", text, system: "G", language: "hu" });
  const own = new Song(text.replace("Old", "New"));
  own.Id = "song-2";
  assert.equal(isListVersionSong(own), false);
  assert.equal(isListVersionSong(null), false);
});

test("a row shows its held list version when chosen, or by itself for a song the device cannot see", () => {
  const db = Database.getInstance();
  db.autoSave = false;
  db.clear();
  const own = new Song(text.replace("Old", "New"));
  db.addSong(own);
  const rev = songRev(text);
  const leader = new Leader("leader-1", "Leader", 7);
  const entry = new PlaylistEntry(own.Id);
  entry.rev = rev;
  leader.addSyncedPlaylist({ label: "x", scheduled: new Date(2026, 11, 20), songs: [entry.toJSON()] });
  leader.setListSongVersion({ songId: own.Id, rev, title: "Song", text, system: "G", language: "hu" });
  db.leaders.add(leader);

  const row = { songId: own.Id, rev };
  assert.equal(heldListVersion(row, own)?.text, text);
  assert.equal(heldListVersion({ songId: own.Id, rev: own.Rev }, own), undefined, "the version shown needs no list version");
  assert.equal(showsListVersion(row, own), false);
  assert.equal(showsListVersion(row, undefined), true, "no other version to show");

  const changes: string[] = [];
  const unsubscribe = subscribeListVersionChoices((songId, changedRev) => changes.push(`${songId}:${changedRev}`));
  chooseListVersion(row, true);
  chooseListVersion(row, true);
  assert.equal(showsListVersion(row, own), true);
  chooseListVersion(row, false);
  assert.equal(showsListVersion(row, own), false);
  unsubscribe();
  chooseListVersion(row, true);
  assert.deepEqual(changes, [`${own.Id}:${rev}`, `${own.Id}:${rev}`], "one notice per change");
  chooseListVersion(row, false);
  db.clear();
});
