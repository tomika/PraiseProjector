/**
 * What a device knows of the version a playlist entry was made with
 * (PlaylistEntry.rev) besides its text, as POST /list_song_versions told it:
 * its kind for this reader, and how a playlist row marks it. Shared by the full
 * view and the client view (which may not import db-common).
 */

import type { ListSongVersion, ListSongVersionDetail, ListSongVersionKind } from "./pp-types";

export interface ListSongVersionInfo {
  kind: ListSongVersionKind;
  /** Which of the leader's own versions (only for those who may read it). */
  detail?: ListSongVersionDetail;
  /** When its row was created (ISO). */
  created?: string;
  /** The reader's own version. */
  own?: boolean;
}

/** The info of an answered version; a served one without a kind (an older
 *  server or local host) counts as published. */
export function listSongVersionInfoOf(version: ListSongVersion): ListSongVersionInfo {
  const info: ListSongVersionInfo = { kind: version.kind ?? "published" };
  if (version.detail) info.detail = version.detail;
  if ("created" in version && version.created) info.created = version.created;
  if ("own" in version && version.own) info.own = true;
  return info;
}

/** Whether the row shows the list's version ("shown"), this device holds it and
 *  shows another one ("held"), or holds no text of it ("none"). */
export type ListVersionMarkState = "shown" | "held" | "none";

/** How a playlist row marks the version it was made with. */
export interface ListVersionMark {
  kind: ListSongVersionKind;
  /** Nothing is known of the version on this device: not asked yet, offline, or
   *  a backend that does not tell. Marked like an unavailable one. */
  unknown: boolean;
  detail?: ListSongVersionDetail;
  created?: string;
  own?: boolean;
  /** The row's instruction lines naming no section of the version shown. */
  unresolved: readonly string[];
  state: ListVersionMarkState;
}

/**
 * The row's mark, or null when it needs none. `revision`: the shown song is
 * another version than the row's (null: the same, or the song is not known);
 * `info`: what this device knows of the row's version; `knowsSong`: this device
 * has a version of the song (otherwise only the list's can be shown).
 */
export function listVersionMark(
  revision: { readonly unresolved: readonly string[] } | null,
  info: ListSongVersionInfo | undefined,
  state: ListVersionMarkState,
  knowsSong: boolean
): ListVersionMark | null {
  if (!revision && state !== "shown" && (knowsSong || !info)) return null;
  const kind: ListSongVersionKind = info?.kind ?? (state === "none" ? "unavailable" : "published");
  return {
    kind,
    unknown: !info && state === "none",
    ...(info?.detail ? { detail: info.detail } : {}),
    ...(info?.created ? { created: info.created } : {}),
    ...(info?.own ? { own: true } : {}),
    unresolved: state === "shown" ? [] : (revision?.unresolved ?? []),
    state,
  };
}

/** A mark of a list version this reader can do nothing with: withheld from
 *  them (the leader's own) or not available at all, and not at hand on this
 *  device. They show only with the setting `playlistShowUnreachableVersionMarks` (off by default). */
export function isUnreachableListVersionMark(mark: ListVersionMark): boolean {
  return mark.state === "none" && mark.kind !== "published" && !mark.own;
}
