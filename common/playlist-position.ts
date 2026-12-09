/**
 * A playlist may list the same song more than once, so a song id alone does not
 * say which row is shown. `Display.playlistIndex` names the row; these helpers
 * read it defensively, since the list may have changed since the index was set
 * and older peers send no index at all.
 */

type Row = { readonly songId: string };

/** A row index from a wire value: a non-negative integer, else undefined
 *  ("no row": -1, empty, missing or malformed). */
export function parsePlaylistIndex(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const value = typeof raw === "number" ? raw : Number(String(raw));
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** The row of `list` that shows `songId`: `hint` when that row lists the song,
 *  else the song's first row, else -1. */
export function resolvePlaylistIndex(list: readonly Row[] | null | undefined, songId: string | null | undefined, hint?: number | null): number {
  if (!list || !songId) return -1;
  if (hint != null && hint >= 0 && list[hint]?.songId === songId) return hint;
  return list.findIndex((row) => row.songId === songId);
}

/** The row of `next` that takes over row `index` of `previous` showing `songId`:
 *  the same occurrence of the song (its n-th row), else its first row, else -1. */
export function remapPlaylistIndex(
  previous: readonly Row[] | null | undefined,
  next: readonly Row[] | null | undefined,
  songId: string | null | undefined,
  index: number | null | undefined
): number {
  if (!next || !songId) return -1;
  const at = resolvePlaylistIndex(previous, songId, index);
  let occurrence = 0;
  for (let i = 0; i < at; i++) if (previous?.[i]?.songId === songId) occurrence++;
  let first = -1;
  for (let i = 0; i < next.length; i++) {
    if (next[i].songId !== songId) continue;
    if (first < 0) first = i;
    if (occurrence-- === 0) return i;
  }
  return first;
}
