import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Database } from "../Database";
import { Leader } from "../Leader";
import { Playlist } from "../Playlist";
import { PlaylistEntry } from "../PlaylistEntry";
import { Song } from "../Song";
import { playlistEntryRevision, shownSongVersion } from "../../chordpro/playlist-entry-revision";
import { songRev } from "../../common/song-rev";

const db = Database.getInstance();
db.autoSave = false;
beforeEach(() => db.clear());

const text = "{title: Song}\n{start_of_verse: Verse 1}\n[G]One\n{end_of_verse}\n{start_of_chorus}\n[C]Two\n{end_of_chorus}";

test("a song's Rev is the fingerprint of its text, and follows a new text", () => {
  const song = new Song(text);
  assert.equal(song.Rev, songRev(text));
  song.updateChordProText(text.replace("One", "Uno"));
  assert.equal(song.Rev, songRev(text.replace("One", "Uno")));
});

test("an entry made for a song records its version", () => {
  const song = new Song(text);
  const entry = PlaylistEntry.forSong(song);
  assert.equal(entry.rev, song.Rev);
  assert.equal(PlaylistEntry.fromJSON(entry.toJSON()).rev, song.Rev);
  assert.equal("rev" in new PlaylistEntry("x").toJSON(), false);
});

test("an unknown fingerprint matches any, a different one does not", () => {
  const a = new PlaylistEntry("x");
  const b = a.clone();
  b.rev = "1234";
  assert.ok(a.equals(b) && b.equals(a));
  const c = b.clone();
  c.rev = "5678";
  assert.ok(!b.equals(c));
});

test("the same version, no fingerprint or no song show nothing; another version names the lost instructions", () => {
  const song = new Song(text);
  const entry = PlaylistEntry.forSong(song);
  assert.equal(playlistEntryRevision(entry, song), null);
  assert.equal(playlistEntryRevision({ instructions: "Verse 1" }, song), null);
  assert.equal(playlistEntryRevision(entry, null), null);

  // "Verse 1" still finds "Verse A" by its base name; the chorus is gone.
  const changed = new Song(text.replace("Verse 1", "Verse A").replace(/\{start_of_chorus\}[^]*$/, ""));
  assert.deepEqual(playlistEntryRevision({ ...entry.toJSON(), instructions: "Verse 1\nChorus 2x\n# pp-colour-ranges/1 []" }, changed), {
    unresolved: ["Chorus 2x"],
  });
  assert.deepEqual(playlistEntryRevision({ ...entry.toJSON(), instructions: "" }, changed), { unresolved: [] });
});

test("a received text gives the same marks as the database's Song, and is reused", () => {
  const version = shownSongVersion(text, "G");
  assert.equal(shownSongVersion(text, "G"), version);
  assert.equal(version.Rev, songRev(text));
  const entry = { rev: "older", instructions: "Verse 1\nBridge" };
  assert.deepEqual(playlistEntryRevision(entry, version), playlistEntryRevision(entry, new Song(text)));
  assert.deepEqual(playlistEntryRevision(entry, version), { unresolved: ["Bridge"] });
});

test("storing a list fills the missing fingerprints from the database, and the profile keeps them", () => {
  const song = new Song(text);
  db.addSong(song);
  const leader = new Leader("leader-1", "Leader");
  db.leaders.add(leader);
  const entry = new PlaylistEntry(song.Id);
  const unknown = new PlaylistEntry("not-in-db");
  const date = new Date(2026, 11, 20);
  db.schedule(leader, date, new Playlist("x", [entry, unknown]));
  const stored = leader.getPlaylist(date)!;
  assert.equal(stored.items[0].rev, song.Rev);
  assert.equal(stored.items[1].rev, "");
  const profile = leader.toJSON();
  assert.equal(profile.playlists[0].songs[0].rev, song.Rev);
  assert.equal("rev" in profile.playlists[0].songs[1], false);
});
