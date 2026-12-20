import { mergeFontFamilies } from "../../common/system-fonts";

/**
 * Families the app ships (assets/fonts/bundled-fonts.css): the Windows names, backed by metric-compatible
 * fonts where the system has none, so they look the same on every platform.
 */
export const BUNDLED_FONT_FAMILIES: readonly string[] = ["Arial", "Times New Roman", "Courier New"];

export interface FontFamilyLists {
  /** Bundled and well-known families that are available here. */
  recommended: string[];
  /** Every family known: the recommended ones and the installed ones. */
  all: string[];
}

/**
 * Well-known families probed by measuring text. Besides being the only source where the host
 * cannot list fonts (web, Android), it keeps a family that the system answers for by a
 * metric-compatible substitute (Arial → Liberation Sans on Linux) selectable, so a choice made
 * on another platform stays visible.
 */
const COMMON_FONT_FAMILIES = [
  // Sans-serif
  "Arial",
  "Arial Black",
  "Verdana",
  "Tahoma",
  "Trebuchet MS",
  "Segoe UI",
  "Calibri",
  "Helvetica",
  "Helvetica Neue",
  "Open Sans",
  "Roboto",
  "Ubuntu",
  "Noto Sans",
  "Liberation Sans",
  "DejaVu Sans",
  "Lucida Sans",
  "Lucida Grande",
  "Century Gothic",
  "Franklin Gothic Medium",
  "Gill Sans",
  "Optima",
  // Serif
  "Times New Roman",
  "Georgia",
  "Palatino Linotype",
  "Palatino",
  "Book Antiqua",
  "Cambria",
  "Garamond",
  "Baskerville",
  "Bodoni MT",
  "Bookman Old Style",
  "Century Schoolbook",
  "Constantia",
  "Didot",
  "Liberation Serif",
  "DejaVu Serif",
  "Noto Serif",
  "PT Serif",
  // Monospace
  "Courier New",
  "Consolas",
  "Monaco",
  "Lucida Console",
  "Liberation Mono",
  "DejaVu Sans Mono",
  "Source Code Pro",
  "Fira Mono",
  "Ubuntu Mono",
  "Menlo",
  // Display / decorative
  "Impact",
  "Comic Sans MS",
  "Papyrus",
  "Copperplate",
  "Rockwell",
  "Brush Script MT",
  // Cursive
  "Lucida Handwriting",
  "Segoe Script",
  "Script MT",
];

/** Which of the well-known families draw differently from the monospace fallback. */
export function detectCommonFontFamilies(): string[] {
  if (typeof document === "undefined") return [];
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return [];
  const testString = "mmmmmmmmmmlli";
  const baseline = "monospace";
  ctx.font = `72px ${baseline}`;
  const baselineWidth = ctx.measureText(testString).width;
  return COMMON_FONT_FAMILIES.filter((font) => {
    ctx.font = `72px "${font}", ${baseline}`;
    return ctx.measureText(testString).width !== baselineWidth;
  });
}

type LocalFontData = { family: string };
type QueryLocalFonts = () => Promise<LocalFontData[]>;

/** Installed families from Chromium's Local Font Access API; null where it is missing or refused. */
async function queryInstalledFamilies(): Promise<string[] | null> {
  const query = (window as unknown as { queryLocalFonts?: QueryLocalFonts }).queryLocalFonts;
  if (typeof query !== "function") return null;
  try {
    return (await query.call(window)).map((font) => font.family);
  } catch {
    // No permission: the well-known list stays
    return null;
  }
}

/** Resolves after the next paint, so a loading indicator shows before synchronous work. */
function afterNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== "function" || document.hidden) setTimeout(resolve, 0);
    else requestAnimationFrame(() => setTimeout(resolve, 0));
  });
}

let fullLists: Promise<FontFamilyLists> | null = null;

/**
 * Every font family the format panel can offer: the recommended ones (bundled, and the well-known
 * ones that are available, also through a substitute) and, where the platform can list them,
 * every installed family. Slow on a system with many fonts, so the list asks for it only on the
 * user's request; call it inside that gesture: a browser may then ask for access to the installed
 * fonts. The answer is kept for the session (a refused or failed listing is asked again next time).
 * Never rejects.
 */
export function loadFontFamilies(): Promise<FontFamilyLists> {
  if (fullLists) return fullLists;
  // Started before anything is awaited, while the gesture still counts
  const installed = typeof window === "undefined" ? Promise.resolve(null) : queryInstalledFamilies();
  const loading = (async () => {
    const families = await installed;
    if (typeof document !== "undefined") await afterNextPaint();
    const recommended = mergeFontFamilies(BUNDLED_FONT_FAMILIES, detectCommonFontFamilies());
    // A refused listing may be allowed next time; without the API there is nothing to retry
    if (families === null && typeof (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts === "function") fullLists = null;
    return { recommended, all: mergeFontFamilies(recommended, families ?? []) };
  })();
  fullLists = loading;
  return loading;
}

const loadedFontFaces = new Set<string>();

/**
 * Makes sure the faces of a bundled family are loaded before text is measured with them (a canvas
 * measures with the fallback font until then). Resolves true when something was loaded just now,
 * i.e. when earlier measurements are stale; false for an installed font, which needs no loading.
 */
export async function ensureFontLoaded(family: string, bold: boolean, italic: boolean): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts?.load) return false;
  const key = `${family}|${bold}|${italic}`;
  if (loadedFontFaces.has(key)) return false;
  const spec = `${italic ? "italic " : ""}${bold ? "bold " : ""}16px "${family.replace(/"/g, '\\"')}"`;
  // One character of each script the bundled files are split into. The promise rejects when one of
  // the faces cannot load (a local()-only face of a font this system lacks), but only after the
  // others have finished: what did load is in use now, so earlier measurements are stale anyway.
  const fresh = await document.fonts.load(spec, "Aőяα").then(
    (faces) => faces.length > 0,
    () => true
  );
  loadedFontFaces.add(key);
  return fresh;
}
