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

/** ChordPro's short directive names (as ChordProDocument reads them): `{t:}`
 *  and `{title:}` are the same line. */
const DIRECTIVE_ALIASES: Record<string, string> = {
  t: "title",
  st: "subtitle",
  c: "comment",
  ci: "comment_italic",
  cb: "comment_box",
  soc: "start_of_chorus",
  eoc: "end_of_chorus",
  sob: "start_of_bridge",
  eob: "end_of_bridge",
  sot: "start_of_tab",
  eot: "end_of_tab",
  sov: "start_of_verse",
  eov: "end_of_verse",
  sog: "start_of_grid",
  eog: "end_of_grid",
  npp: "new_physical_page",
  g: "grid",
  np: "new_page",
  ng: "no_grid",
  col: "columns",
};
/** Directives whose value is text to read (title, comments): it is
 *  normalized like a lyric. */
const TEXT_DIRECTIVES = new Set(["title", "subtitle", "comment", "comment_italic", "comment_box"]);
/** Blocks whose lines are notation, kept as written: a punctuation mark there
 *  means something (`C,` an octave, `|` a bar line). */
const VERBATIM_BLOCKS: Record<string, string> = {
  start_of_abc: "end_of_abc",
  start_of_grid: "end_of_grid",
  start_of_tab: "end_of_tab",
};
const DIRECTIVE = /^\{\s*([^}:\s]+)\s*(?::([^}]*))?\}$/;
/** A chord or an inline directive, kept as written. */
const NOTATION = /(\[[^\]]*\]|\{[^}]*\})/;

/** Words of a lyric or of a title: letter case and punctuation do not count. */
function normalizeWords(text: string): string {
  return text.toLowerCase().replace(/\p{P}/gu, "");
}

const collapseBlanks = (text: string) => text.replace(/\s+/g, " ").trim();

/** A lyric line: its words normalized, the chords between them as written. */
function normalizeLyricLine(line: string): string {
  return collapseBlanks(
    line
      .split(NOTATION)
      .map((part, i) => (i % 2 ? part : normalizeWords(part)))
      .join("")
  );
}

/** What does not change the song as it is sung and played makes no new
 *  revision: the kind of line breaks, empty lines, blanks, the source comments
 *  (`#` lines: the song's marks set per device, the legacy group id line, any
 *  note), and in the lyrics, the title and the comments the letter case and the
 *  punctuation. Chords, directives, scores, grids and tabs count as written. */
export function normalizeSongRevText(text: string): string {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  const out: string[] = [];
  let verbatimEnd: string | undefined;
  for (const raw of lines) {
    const line = raw.trim();
    const directive = DIRECTIVE.exec(line);
    const lower = directive?.[1].toLowerCase();
    const name = lower && (DIRECTIVE_ALIASES[lower] ?? lower);
    if (verbatimEnd) {
      if (name === verbatimEnd) verbatimEnd = undefined;
      const kept = raw.replace(/[ \t]+$/, "");
      if (kept) out.push(kept);
      continue;
    }
    if (!line || line.startsWith("#")) continue;
    if (directive && name) {
      verbatimEnd = VERBATIM_BLOCKS[name];
      const value = directive[2];
      if (value === undefined) out.push(`{${name}}`);
      else {
        const normalized = collapseBlanks(TEXT_DIRECTIVES.has(name) ? normalizeWords(value) : value);
        out.push(`{${name}:${normalized}}`);
      }
      continue;
    }
    const lyric = normalizeLyricLine(line);
    if (lyric) out.push(lyric);
  }
  return out.join("\n");
}

/** 128 bits of the SHA-256 of the normalized text, as 32 hex digits. */
export function songRev(text: string): string {
  return sha256Hex(utf8Bytes(normalizeSongRevText(text))).slice(0, 32);
}
