import { sha256Hex, utf8Bytes } from "./sha256";

/**
 * The content fingerprint of a song's stored text: a playlist entry records it
 * (`PlaylistEntry.rev`) when the song is added, so a loaded list can tell the
 * songs that changed since, or that another version is shown than the one the
 * list was made with. Clients and the cloud compute it the same way.
 *
 * Not `songs.version`: that is a synchronization counter that state changes
 * (approval, rejection) move too. A pure-JS hash, synchronous and available
 * everywhere: `crypto.subtle` is missing on a plain http page (the client view
 * served on the LAN).
 */

/** What the database's Song does not keep or keeps apart does not count: the
 *  kind of line breaks, empty lines (Song collapses them), blanks at the line
 *  ends and around the text, the song's marks (`# notes:`, set per device) and
 *  the legacy `# group_id:` line. */
export function normalizeSongRevText(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^# (?:notes|group_id):.*$/gm, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** 128 bits of the SHA-256 of the normalized text, as 32 hex digits. */
export function songRev(text: string): string {
  return sha256Hex(utf8Bytes(normalizeSongRevText(text))).slice(0, 32);
}
