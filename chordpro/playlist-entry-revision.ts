/**
 * Whether the song shown for a playlist entry is the version the entry was made
 * with (`PlaylistEntry.rev`, common/song-rev.ts). Works on a song's text, for the
 * client view without a database; the database's Song has the same through
 * db-common/playlistEntryRevision.ts with its own cached document.
 */
import type { ChordSystemCode } from "../common/pp-types";
import { songRev } from "../common/song-rev";
import { ChordProDocument, getChordSystem } from "./chordpro_base";
import { Instructions } from "./chordpro_instructions";

/** The song shown for a playlist entry is another version than the one the entry
 *  was made with: it changed since, or the viewer sees another version.
 *  `unresolved`: the entry's instruction lines that name no section of the shown
 *  version (they may have referred to the other one). */
export type PlaylistEntryRevision = { readonly unresolved: readonly string[] };

/** A shown version of a song: its fingerprint and the instruction lines it cannot resolve. */
export interface ShownSongVersion {
  readonly Rev: string;
  unresolvedInstructions(instructions: string): string[];
}

/** Null when the versions agree, the entry has no fingerprint, or the song is not known. */
export function playlistEntryRevision(
  entry: { rev?: string; instructions?: string },
  shown: ShownSongVersion | null | undefined
): PlaylistEntryRevision | null {
  if (!entry.rev || !shown || shown.Rev === entry.rev) return null;
  return { unresolved: shown.unresolvedInstructions(entry.instructions ?? "") };
}

const versionsOfText = new Map<string, ShownSongVersion>();
const maxVersionsOfText = 64;

/** The shown version of a song's text, kept for the next renders (the document is parsed on first need). */
export function shownSongVersion(text: string, system: ChordSystemCode): ShownSongVersion {
  const key = system + "\n" + text;
  let version = versionsOfText.get(key);
  if (version) {
    versionsOfText.delete(key);
  } else {
    let doc: ChordProDocument | undefined;
    version = {
      Rev: songRev(text),
      unresolvedInstructions: (instructions) =>
        instructions.trim() ? Instructions.unresolvedLines(instructions, (doc ??= new ChordProDocument(getChordSystem(system), text))) : [],
    };
    if (versionsOfText.size >= maxVersionsOfText) versionsOfText.delete(versionsOfText.keys().next().value!);
  }
  versionsOfText.set(key, version);
  return version;
}
