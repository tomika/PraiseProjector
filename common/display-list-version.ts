/**
 * Which version of its song a projected playlist row shows (state/listVersionSongs
 * in the app): the version the list was made with (`rev`, PlaylistEntry.rev) or
 * the host's current one. Sent with a remote display update by a leader (local
 * webserver, PPD); `text` carries the sender's copy of that version, which the host
 * projects when it holds none, as the cloud projects the text a leader sends.
 */

import type { ChordSystemCode } from "./pp-types";
import { songRev } from "./song-rev";

export type DisplayListVersion = {
  /** The row's version (PlaylistEntry.rev). */
  rev: string;
  /** Whether the row shows that version (false: the host's current version). */
  shown: boolean;
  /** The sender's text of that version, when shown. */
  text?: string;
  system?: ChordSystemCode;
  language?: string;
};

/** The field as received (an object or its JSON text); undefined when absent or
 *  malformed. A text that is not the named version is dropped. */
export function parseDisplayListVersion(value: unknown): DisplayListVersion | undefined {
  let raw = value;
  if (typeof raw === "string") {
    if (!raw) return undefined;
    try {
      raw = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const fields = raw as Record<string, unknown>;
  if (typeof fields.rev !== "string" || !fields.rev || typeof fields.shown !== "boolean") return undefined;
  const parsed: DisplayListVersion = { rev: fields.rev, shown: fields.shown };
  if (fields.shown && typeof fields.text === "string" && fields.text && songRev(fields.text) === fields.rev) {
    parsed.text = fields.text;
    parsed.system = fields.system === "S" ? "S" : "G";
    if (typeof fields.language === "string" && fields.language) parsed.language = fields.language;
  }
  return parsed;
}
