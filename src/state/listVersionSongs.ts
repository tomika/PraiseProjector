/**
 * Songs made of the version a playlist entry was made with (PlaylistEntry.rev),
 * as this device holds it beside the list (Leader.getListSongVersion). Such a
 * song is shown, projected and controlled from the editor like any other, but
 * it is not this user's song: it must never be edited or saved. A song counts
 * as one while its id and text are those of the list version it was made of,
 * so every clone (the editor's, the projection's) still counts.
 *
 * Which rows show it is one choice for the whole app (the full view's playlist
 * and the embedded client view alike), kept for the session.
 */

import type { ChordSystemCode } from "../../common/pp-types";
import { Database } from "../../db-common/Database";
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

/** A playlist row as far as its song's version goes. */
export interface ListVersionRow {
  songId: string;
  rev?: string;
}

const listVersionKey = (songId: string, rev: string) => `${songId}:${rev}`;
/** The rows (song + version) chosen to show the list's version. */
const chosenListVersions = new Set<string>();
const choiceListeners = new Set<(songId: string, rev: string) => void>();

/** The row's own version of its song, when this device shows another one (or
 *  none: a song it cannot see) and holds the list's. `current`: the song this
 *  device has under the row's id. */
export function heldListVersion(row: ListVersionRow, current: Song | null | undefined): ListSongVersionText | undefined {
  if (!row.rev || current?.Rev === row.rev) return undefined;
  return Database.getInstance().findListSongVersion(row.songId, row.rev);
}

/** The row shows and projects the list's version of its song: when chosen, or
 *  when this device has no other version of it. */
export function showsListVersion(row: ListVersionRow, current: Song | null | undefined): boolean {
  if (!row.rev || !heldListVersion(row, current)) return false;
  return !current || chosenListVersions.has(listVersionKey(row.songId, row.rev));
}

/** Chooses the list's version of the row's song, or the current one. */
export function chooseListVersion(row: ListVersionRow, chosen: boolean): void {
  if (!row.rev) return;
  const key = listVersionKey(row.songId, row.rev);
  if (chosenListVersions.has(key) === chosen) return;
  if (chosen) chosenListVersions.add(key);
  else chosenListVersions.delete(key);
  for (const listener of [...choiceListeners]) listener(row.songId, row.rev);
}

/** Calls back with the row (song + version) whose choice changed. */
export function subscribeListVersionChoices(listener: (songId: string, rev: string) => void): () => void {
  choiceListeners.add(listener);
  return () => choiceListeners.delete(listener);
}
