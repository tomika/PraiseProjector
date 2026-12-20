import { mergeFontFamilies } from "../../common/system-fonts";

/**
 * Families the app ships (assets/fonts/bundled-fonts.css): the Windows names, backed by metric-compatible
 * fonts where the system has none, so they look the same on every platform.
 */
export const BUNDLED_FONT_FAMILIES: readonly string[] = ["Arial", "Times New Roman", "Courier New"];

/** Shown until (and unless) a better list arrives. */
export const DEFAULT_FONT_FAMILIES: readonly string[] = [...BUNDLED_FONT_FAMILIES, "Verdana", "Georgia"];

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

/** Installed families from Chromium's Local Font Access API; null until a query succeeded. */
let installedFamilies: string[] | null = null;
/** A user-triggered query was already made (a browser's permission prompt is not repeated). */
let askedOnInteraction = false;
let pending: Promise<void> | null = null;

async function queryInstalledFamilies(): Promise<void> {
  const query = (window as unknown as { queryLocalFonts?: QueryLocalFonts }).queryLocalFonts;
  if (typeof query !== "function") return;
  try {
    installedFamilies = (await query.call(window)).map((font) => font.family);
  } catch {
    // No permission or no user gesture yet: the well-known list stays
  }
}

/**
 * Font families the format panel offers: the recommended ones (bundled, and the well-known ones that
 * are available, also through a substitute) and, where the platform can list them, every installed
 * family. `interactive` marks a call made while handling a user gesture (opening the font list):
 * only then may a browser show its permission prompt; the desktop app asks without one.
 * Never rejects.
 */
export async function loadFontFamilies(interactive = false): Promise<FontFamilyLists> {
  if (typeof window !== "undefined" && installedFamilies === null && !pending) {
    // Without a gesture only the desktop app may ask; a browser asks when the user opens the list
    const mayAsk = interactive ? !askedOnInteraction : Boolean(window.electronAPI);
    if (mayAsk) {
      if (interactive) askedOnInteraction = true;
      pending = queryInstalledFamilies().finally(() => {
        pending = null;
      });
    }
  }
  await pending;
  const recommended = mergeFontFamilies(BUNDLED_FONT_FAMILIES, detectCommonFontFamilies());
  return { recommended, all: mergeFontFamilies(recommended, installedFamilies ?? []) };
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
