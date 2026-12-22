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
 *
 * Next to the versions Database holds beside the lists (the cloud's, kept for
 * offline use), a session holds the ones a followed host or a leading client
 * sent (local webserver, PPD): those are always at hand there, so they are
 * never stored.
 */

import type { DisplayListVersion } from "../../common/display-list-version";
import { listSongVersionsRequestCodec } from "../../common/pp-codecs";
import type { ChordSystemCode, ListSongVersion, ListSongVersionWithheld } from "../../common/pp-types";
import { listSongVersionInfoOf, type ListSongVersionInfo } from "../../common/list-song-version-info";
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
  return findHeldListVersion(row.songId, row.rev);
}

/** The versions received for this session only (see the module comment). */
const sessionListVersions = new Map<string, ListSongVersionText>();
const MAX_SESSION_VERSIONS = 500;

/** A list version this device holds: beside the lists, or for this session. */
export function findHeldListVersion(songId: string, rev: string): ListSongVersionText | undefined {
  if (!rev) return undefined;
  return Database.getInstance().findListSongVersion(songId, rev) ?? sessionListVersions.get(listVersionKey(songId, rev));
}

/** The versions a followed host withholds, and why (for this session). */
const sessionWithheldVersions = new Map<string, ListSongVersionWithheld>();

/** What this device knows of the row's version besides its text (its kind),
 *  when it shows another version of the song or none. */
export function listVersionInfo(row: ListVersionRow, current: Song | null | undefined): ListSongVersionInfo | undefined {
  if (!row.rev || current?.Rev === row.rev) return undefined;
  const known = Database.getInstance().findListSongVersionInfo(row.songId, row.rev);
  if (known) return known;
  const key = listVersionKey(row.songId, row.rev);
  const session = sessionListVersions.get(key) ?? sessionWithheldVersions.get(key);
  return session ? listSongVersionInfoOf(session) : undefined;
}

/** Holds what a followed host answered of a version, for this session: its
 *  text (rememberListVersion) or why it is withheld. */
export function rememberListVersionAnswer(version: ListSongVersion): void {
  if ("text" in version) return rememberListVersion(version);
  if ("have" in version || !version.rev) return;
  const key = listVersionKey(version.songId, version.rev);
  if (sessionWithheldVersions.get(key)?.kind === version.kind) return;
  sessionWithheldVersions.delete(key);
  sessionWithheldVersions.set(key, { ...version });
  while (sessionWithheldVersions.size > MAX_SESSION_VERSIONS) sessionWithheldVersions.delete(sessionWithheldVersions.keys().next().value!);
  for (const listener of [...choiceListeners]) listener(version.songId, version.rev);
}

/** Holds a version a followed host or a leading client sent, for this session. */
export function rememberListVersion(version: ListSongVersionText): void {
  if (!version.rev || !version.text) return;
  const key = listVersionKey(version.songId, version.rev);
  const known = sessionListVersions.get(key);
  if (known?.text === version.text && known.kind === version.kind) return;
  sessionWithheldVersions.delete(key);
  sessionListVersions.delete(key);
  sessionListVersions.set(key, { ...version });
  while (sessionListVersions.size > MAX_SESSION_VERSIONS) sessionListVersions.delete(sessionListVersions.keys().next().value!);
  for (const listener of [...choiceListeners]) listener(version.songId, version.rev);
}

/** Applies the version a leading client chose for a projected row (a remote
 *  display update): its choice, and its text when this device holds none. */
export function applyRemoteListVersion(
  row: ListVersionRow | undefined,
  choice: DisplayListVersion | undefined,
  current: Song | null | undefined
): void {
  if (!row || !choice || row.rev !== choice.rev) return;
  if (choice.shown && choice.text && current?.Rev !== choice.rev && !findHeldListVersion(row.songId, choice.rev)) {
    rememberListVersion({
      songId: row.songId,
      rev: choice.rev,
      title: "",
      text: choice.text,
      system: choice.system ?? "G",
      language: choice.language ?? "",
    });
  }
  chooseListVersion(row, choice.shown);
}

/** The most versions one request may ask for (as the cloud). */
const MAX_REQUESTED_VERSIONS = 300;

/**
 * Answers POST /list_song_versions for this device's clients (local webserver,
 * PPD): the request and answer of the cloud's route. Asked by the clients that
 * may lead only, it gives the versions this device holds of the rows of the
 * leader's lists (`leaderId`, also a leader it mirrors) or of `workingList`, the
 * list projected here; this device's own song where it is the version asked for.
 * Null when the request is invalid.
 */
export function answerListSongVersions(body: unknown, workingList: readonly ListVersionRow[]): ListSongVersion[] | null {
  if (!listSongVersionsRequestCodec.is(body) || body.songs.length > MAX_REQUESTED_VERSIONS) return null;
  const db = Database.getInstance();
  const named = new Set<string>();
  for (const { songId, rev } of db.findAnyLeader(body.leaderId)?.listedSongVersions() ?? []) named.add(listVersionKey(songId, rev));
  for (const { songId, rev } of workingList) if (rev) named.add(listVersionKey(songId, rev));
  const answer: ListSongVersion[] = [];
  for (const { songId, rev, have } of body.songs) {
    if (!rev || !named.has(listVersionKey(songId, rev))) {
      if (rev && body.kinds) answer.push({ songId, rev, kind: "unavailable" });
      continue;
    }
    const own = db.getSongById(songId);
    const version =
      findHeldListVersion(songId, rev) ??
      (own?.Rev === rev ? { songId, rev, title: own.Title, text: own.Text, system: own.System, language: own.Language ?? "" } : undefined);
    if (!version) {
      // Why this device was refused it; what it was never told stays unknown.
      const info = body.kinds ? listVersionInfo({ songId, rev }, own) : undefined;
      if (info) answer.push({ songId, rev, kind: info.kind === "private" ? "private" : "unavailable" });
      continue;
    }
    if (have) {
      const { kind, detail, created } = version;
      answer.push({ songId, rev, have: true, ...(kind ? { kind } : {}), ...(detail ? { detail } : {}), ...(created ? { created } : {}) });
    } else {
      // `own` is this device's user's, not the asking client's.
      const { own: _own, ...served } = version;
      answer.push(served);
    }
  }
  return answer;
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
