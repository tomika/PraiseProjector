/**
 * The versions of the followed PPD host's list songs, for a leader in the full
 * app (the full view and the embedded client view): asked from the host over the
 * control plane (POST /list_song_versions there) and held for the session only
 * (state/listVersionSongs), since the host is at hand while it is followed.
 */

import { findHeldListVersion, rememberListVersionAnswer, type ListVersionRow } from "../state/listVersionSongs";
import { isHostDevicePpdListSongVersionsAvailable, requestHostDevicePpdListSongVersions } from "./hostDevicePpd";

/** Versions asked for in one control request (each answer is one PPD message). */
const PPD_BATCH = 8;

const asked = new Set<string>();

/** Asks the followed host for the rows' versions this device does not hold. A
 *  version once asked for is not asked again in the session, answered or not. */
export async function fetchHostListSongVersions(rows: readonly ListVersionRow[]): Promise<void> {
  if (!isHostDevicePpdListSongVersionsAvailable()) return;
  const wanted = new Map<string, { songId: string; rev: string }>();
  for (const { songId, rev } of rows) {
    const key = `${songId}:${rev}`;
    if (rev && !asked.has(key) && !findHeldListVersion(songId, rev)) wanted.set(key, { songId, rev });
  }
  const songs = [...wanted.values()];
  for (const key of wanted.keys()) asked.add(key);
  for (let start = 0; start < songs.length; start += PPD_BATCH) {
    const batch = songs.slice(start, start + PPD_BATCH);
    try {
      const answer = await requestHostDevicePpdListSongVersions({ leaderId: "", songs: batch, kinds: true });
      for (const version of answer) rememberListVersionAnswer(version);
    } catch (error) {
      // Asked again when the rows change.
      for (const { songId, rev } of songs.slice(start)) asked.delete(`${songId}:${rev}`);
      console.warn("[PPD] Could not fetch the host's list song versions:", error);
      return;
    }
  }
}
