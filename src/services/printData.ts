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
  /** The wand state of the client view the song was printed from, when it is the source. */
  instructionsMode?: "off" | "comments" | "instructions";
  source: "full" | "client";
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
  const mode = r.instructionsMode;
  return {
    songText: r.songText,
    songTitle: typeof r.songTitle === "string" ? r.songTitle : "",
    chordSystem: r.chordSystem === "S" ? "S" : "G",
    ...(typeof r.language === "string" && r.language ? { language: r.language } : {}),
    transpose: clampInt(r.transpose, -48, 48),
    capo: clampInt(r.capo, 0, 24),
    ...(typeof r.instructions === "string" && r.instructions ? { instructions: r.instructions } : {}),
    ...(mode === "off" || mode === "comments" || mode === "instructions" ? { instructionsMode: mode } : {}),
    source: r.source === "client" ? "client" : "full",
  };
}

/** The shift the chords are displayed with: the transposition less the capo fret. */
export function printNetShift(data: Pick<PrintData, "transpose" | "capo">): number {
  return data.transpose - data.capo;
}

/** How a print window can be opened from here. */
export type PrintRoute = "electron" | "web";

/**
 * Where printing works: Electron has a native print job; a browser prints through
 * the web app's `#/print` route when its bundle serves it. The Android WebView
 * (a host device without Electron) has no print bridge at all.
 */
export function resolvePrintRoute(env: { electronPrint: boolean; hostDevice: boolean; webPrintRoute: boolean }): PrintRoute | null {
  if (env.electronPrint) return "electron";
  if (env.hostDevice) return null;
  return env.webPrintRoute ? "web" : null;
}
