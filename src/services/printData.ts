/**
 * What the print window prints: the song as the opener shows it, handed over
 * through `localStorage` (the print window is a window or tab of its own). Pure:
 * the storage access is `printHandoff.ts`.
 */

/** Key used to pass print data between the opening window and the print window. */
export const PRINT_DATA_KEY = "pp-print-data";

export interface PrintData {
  songText: string;
  songTitle: string;
  chordSystem: "G" | "S";
  /** The song's language: where its words may be split into syllables. */
  language?: string;
  /** The transposition in semitones. */
  transpose: number;
  /** The capo fret the chords are shown for; 0 is none. */
  capo: number;
  /** The song's instructions, which order its sections. */
  instructions?: string;
}

const clampInt = (value: unknown, min: number, max: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : 0;

/**
 * Print data from a stored value, checked field by field. The shape before the
 * print window got its own settings (`songText`, `songTitle`, `chordSystem`) is
 * still accepted. Null when there is no song text to print.
 */
export function normalizePrintData(raw: unknown): PrintData | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.songText !== "string" || r.songText.trim() === "") return null;
  return {
    songText: r.songText,
    songTitle: typeof r.songTitle === "string" ? r.songTitle : "",
    chordSystem: r.chordSystem === "S" ? "S" : "G",
    ...(typeof r.language === "string" && r.language ? { language: r.language } : {}),
    transpose: clampInt(r.transpose, -48, 48),
    capo: clampInt(r.capo, 0, 24),
    ...(typeof r.instructions === "string" && r.instructions ? { instructions: r.instructions } : {}),
  };
}

/** The shift the chords are displayed with: the transposition less the capo fret. */
export function printNetShift(data: Pick<PrintData, "transpose" | "capo">): number {
  return data.transpose - data.capo;
}
