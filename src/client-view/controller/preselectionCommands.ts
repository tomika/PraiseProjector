/**
 * Hardware commands on the song preselected in the options panel's visible list
 * (the cursor the legacy PageUp/PageDown rows move). Pure: which row is the
 * target and what a command would do there; the store carries the plan out
 * through its own list and playlist methods.
 */
import { CAPO_RANGE, TRANSPOSE_RANGE, type NumberOp, type PreselectionCommand } from "../../../common/hardware-input";
import type { PlaylistEntry, SongEntry, SongFound } from "../../../common/pp-types";
import { resolvePlaylistIndex } from "../../../common/playlist-position";
import type { ClientViewState } from "./ClientViewStore";

export type ListRow = SongEntry | SongFound | PlaylistEntry;

/** The songs of the selected leader + dated playlist (the rows the picker shows). */
export function selectedLeaderEntriesOf(state: ClientViewState): PlaylistEntry[] {
  const profile = state.leaderProfiles.find((p) => p.leaderId === state.selectedLeaderId);
  const playlist = profile?.playlists.find((pl) => pl.label === state.selectedPlaylistLabel);
  return playlist?.songs ?? [];
}

/** The rows currently rendered by the active options-panel list mode. */
export function visibleListRows(state: ClientViewState): ListRow[] {
  if (state.listMode === "playlist") {
    const filter = state.playlistFilterText.trim();
    const showFilteredRows = !!filter && (!state.playlistSearching || state.playlistSearchResults.length > 0);
    if (!showFilteredRows) return state.playlist;
    const resultIds = new Set(state.playlistSearchResults.map((entry) => entry.songId));
    return state.playlist.filter((entry) => resultIds.has(entry.songId));
  }
  if (state.listMode === "leaderlists") return selectedLeaderEntriesOf(state);
  if (!state.searchText.trim()) return state.songs;
  return state.searching && state.searchResults.length === 0 ? state.songs : state.searchResults;
}

/** The working-playlist row shown (one song may be listed more than once), or -1. */
export function shownPlaylistRow(state: ClientViewState): number {
  return resolvePlaylistIndex(state.playlist, state.display.songId, state.display.playlistIndex);
}

/** The row of the selected leader list that is viewed, or -1. */
export function viewedArchiveRow(state: ClientViewState): number {
  return resolvePlaylistIndex(selectedLeaderEntriesOf(state), state.display.songId, state.archiveIndex);
}

/** The row of `rows` (a list of the options panel) that stands for the viewed
 *  song: the very row it was picked from when `rows` lists that, else its first row. */
export function viewedRowIndex(state: ClientViewState, rows: readonly ListRow[]): number {
  const entry =
    state.navigationMode === "playlist"
      ? state.playlist[shownPlaylistRow(state)]
      : state.navigationMode === "archive"
        ? selectedLeaderEntriesOf(state)[viewedArchiveRow(state)]
        : undefined;
  const at = entry ? rows.indexOf(entry) : -1;
  return at >= 0 ? at : rows.findIndex((row) => row.songId === state.display.songId);
}

/** The row of the visible list the hotkey cursor stands on (before any
 *  preselection, the viewed song's row), or -1. */
export function cursorRowIndex(state: ClientViewState, rows: readonly ListRow[] = visibleListRows(state)): number {
  return state.hotkeySongId ? resolvePlaylistIndex(rows, state.hotkeySongId, state.hotkeyRowIndex) : viewedRowIndex(state, rows);
}

export type PreselectionPlan =
  | { kind: "show"; row: ListRow }
  | { kind: "add"; row: ListRow }
  /** `cursor`: where the preselection goes when the removed row leaves the visible list
   *  (`row`: its index in the visible list after the removal). */
  | { kind: "remove"; index: number; cursor: { songId: string; row: number } | null }
  | { kind: "move"; from: number; to: number }
  | { kind: "update"; index: number; patch: { transpose: number } | { capo: number } };

function numberValue(current: number, command: NumberOp, range: { min: number; max: number; reset: number }): number {
  if (command.op === "set") return command.value;
  if (command.op === "reset") return range.reset;
  return Math.max(range.min, Math.min(range.max, current + command.step));
}

/**
 * What the command would do on the preselected row (before any preselection,
 * the shown song's row), or null when it has nothing to do: the options panel
 * is closed, the row is not in the visible list, the playlist cannot be edited
 * or the change would be empty. A follower view never gets here (its caller
 * checks), since it shows no lists.
 */
export function preselectionPlan(state: ClientViewState, command: PreselectionCommand): PreselectionPlan | null {
  if (!state.optionsOpen) return null;
  const rows = visibleListRows(state);
  const position = cursorRowIndex(state, rows);
  if (position < 0) return null;
  const row = rows[position];
  if (command.action === "preselected-song" && command.op === "show") return position === viewedRowIndex(state, rows) ? null : { kind: "show", row };
  if (!state.capabilities.canEditWorkingPlaylist) return null;
  // The playlist's own rows are its entries; another list's row stands for the song's first one.
  const index = state.listMode === "playlist" ? state.playlist.indexOf(row as PlaylistEntry) : resolvePlaylistIndex(state.playlist, row.songId);
  if (command.action === "preselected-song" && command.op.startsWith("playlist-")) {
    const add = command.op === "playlist-toggle" ? index < 0 : command.op === "playlist-add";
    if (add) return index < 0 ? { kind: "add", row } : null;
    if (index < 0) return null;
    // In the playlist itself the removed row disappears: the cursor moves to its neighbour.
    if (state.listMode !== "playlist") return { kind: "remove", index, cursor: { songId: row.songId, row: position } };
    const next = rows[position + 1];
    const previous = rows[position - 1];
    const cursor = next ? { songId: next.songId, row: position } : previous ? { songId: previous.songId, row: position - 1 } : null;
    return { kind: "remove", index, cursor };
  }
  // Moving, transposing and capo belong to the working playlist's own rows.
  if (state.listMode !== "playlist" || index < 0) return null;
  const entry = state.playlist[index];
  switch (command.action) {
    case "preselected-song": {
      const to = index + (command.op === "move-up" ? -1 : 1);
      return to >= 0 && to < state.playlist.length ? { kind: "move", from: index, to } : null;
    }
    case "preselected-transpose": {
      const transpose = numberValue(entry.transpose ?? 0, command, TRANSPOSE_RANGE);
      return transpose === (entry.transpose ?? 0) ? null : { kind: "update", index, patch: { transpose } };
    }
    case "preselected-capo": {
      const capo = numberValue(entry.capo ?? 0, command, CAPO_RANGE);
      return capo === (entry.capo ?? 0) ? null : { kind: "update", index, patch: { capo } };
    }
  }
}
