/**
 * Saving a playlist with the songs' current versions. A list keeps the version of
 * each song it was made with (`PlaylistEntry.rev`, common/song-rev.ts). Saved back
 * to where it came from it stays the same list, and the marks of the songs changed
 * since are worth keeping; saved elsewhere it is a new list, which takes the
 * versions its maker sees now instead of carrying the old ones along unnoticed.
 */
import { formatLocalDateKey } from "../common/date-only";
import { playlistEntryRevision, type ShownSongVersion } from "./playlist-entry-revision";

/** The stored list a working list was loaded from or saved to. */
export interface PlaylistPlace {
  leaderId: string;
  scheduledAt: number;
}

/** Whether a save for that leader and day goes back to `source` (`date` null: a new list). */
export function isPlaylistPlace(source: PlaylistPlace | null | undefined, leaderId: string, date: Date | null): boolean {
  return !!source && !!date && source.leaderId === leaderId && formatLocalDateKey(new Date(source.scheduledAt)) === formatLocalDateKey(date);
}

/** Whether `after` is `before` edited, not another list: an edit adds or removes one
 *  row at most. Tells them apart where a changed list arrives as a whole. */
export function continuesPlaylist(before: readonly { songId: string }[], after: readonly { songId: string }[]): boolean {
  if (!before.length || !after.length || Math.abs(before.length - after.length) > 1) return false;
  const counts = new Map<string, number>();
  for (const { songId } of before) counts.set(songId, (counts.get(songId) ?? 0) + 1);
  for (const { songId } of after) counts.set(songId, (counts.get(songId) ?? 0) - 1);
  let changed = 0;
  for (const count of counts.values()) changed += Math.abs(count);
  return changed <= 1;
}

interface VersionedEntry {
  songId: string;
  title?: string;
  instructions?: string;
  rev?: string;
}

export interface PlaylistVersionRefresh {
  /** The rows that take the current version: `rev` is the one they have, `currentRev` the new one. */
  rows: { index: number; songId: string; rev: string; currentRev: string }[];
  /** The titles of the rows left with their version: some of their instructions name
   *  no section of the current one, and taking it would hide that warning. */
  review: string[];
}

/**
 * What saving with the current versions changes. `shown`: the version of the row's
 * song this user has (none: the row stays as it is); `keepsListVersion`: the user
 * chose to show the list's own version in that row, so it stays too.
 */
export function planVersionRefresh<E extends VersionedEntry>(
  entries: readonly E[],
  shown: (entry: E) => ShownSongVersion | null | undefined,
  keepsListVersion: (entry: E) => boolean
): PlaylistVersionRefresh {
  const refresh: PlaylistVersionRefresh = { rows: [], review: [] };
  entries.forEach((entry, index) => {
    const current = shown(entry);
    const revision = playlistEntryRevision(entry, current);
    if (!revision || !current || !entry.rev || keepsListVersion(entry)) return;
    if (revision.unresolved.length) refresh.review.push(entry.title || entry.songId);
    else refresh.rows.push({ index, songId: entry.songId, rev: entry.rev, currentRev: current.Rev });
  });
  return refresh;
}

/** The entries with the refreshed versions (`withRev` copies an entry). A row that is
 *  not the planned one any more (the list changed meanwhile) stays as it is. */
export function applyVersionRefresh<E extends VersionedEntry>(
  entries: readonly E[],
  rows: PlaylistVersionRefresh["rows"],
  withRev: (entry: E, rev: string) => E
): E[] {
  const next = [...entries];
  for (const { index, songId, rev, currentRev } of rows) {
    const entry = next[index];
    if (entry?.songId === songId && entry.rev === rev) next[index] = withRev(entry, currentRev);
  }
  return next;
}
