/**
 * Songs made of the version a playlist entry was made with (PlaylistEntry.rev),
 * as this device holds it beside the list (Leader.getListSongVersion). Such a
 * song is shown, projected and controlled from the editor like any other, but
 * it is not this user's song: it must never be edited or saved. A song counts
 * as one while its id and text are those of the list version it was made of,
 * so every clone (the editor's, the projection's) still counts.
 */

import type { ChordSystemCode } from "../../common/pp-types";
import type { ListSongVersionText } from "../../db-common/Leader";
import { Song } from "../../db-common/Song";

const MAX_TRACKED = 32;
/** songId → the texts of the list versions made into songs, most recent last. */
const listVersionTexts = new Map<string, string[]>();

/** A song of a held list version, with the song's own id. */
export function listVersionSong(version: ListSongVersionText): Song {
  const song = new Song(version.text, (version.system || "G") as ChordSystemCode, undefined, version.language || undefined);
  song.Id = version.songId;
  const texts = (listVersionTexts.get(version.songId) ?? []).filter((text) => text !== song.Text);
  texts.push(song.Text);
  listVersionTexts.delete(version.songId);
  listVersionTexts.set(version.songId, texts);
  while (listVersionTexts.size > MAX_TRACKED) listVersionTexts.delete(listVersionTexts.keys().next().value!);
  return song;
}

/** Whether the song is a list version made by listVersionSong. */
export function isListVersionSong(song: Song | null | undefined): boolean {
  return !!song && !!listVersionTexts.get(song.Id)?.includes(song.Text);
}
