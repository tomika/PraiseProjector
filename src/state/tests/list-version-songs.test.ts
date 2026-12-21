import assert from "node:assert/strict";
import { test } from "node:test";
import { Song } from "../../../db-common/Song";
import { songRev } from "../../../common/song-rev";
import { isListVersionSong, listVersionSong } from "../listVersionSongs";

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
