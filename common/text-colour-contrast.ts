import { readPersistedSettingsText } from "./persisted-settings";

/**
 * The contrast ratio (WCAG, 1–21) that song and instruction text colours are
 * moved to against the background where they show (`textColourContrast`): one
 * setting for projection, the client view, the editor and printing.
 */
export const TEXT_COLOUR_CONTRAST_MIN = 3;
export const TEXT_COLOUR_CONTRAST_MAX = 12;
export const TEXT_COLOUR_CONTRAST_STEP = 0.5;
export const DEFAULT_TEXT_COLOUR_CONTRAST = 7;

export function normalizeTextColourContrast(value: unknown): number {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(number)) return DEFAULT_TEXT_COLOUR_CONTRAST;
  const stepped = Math.round(number / TEXT_COLOUR_CONTRAST_STEP) * TEXT_COLOUR_CONTRAST_STEP;
  return Math.min(TEXT_COLOUR_CONTRAST_MAX, Math.max(TEXT_COLOUR_CONTRAST_MIN, stepped));
}

let cachedText: string | null | undefined;
let cachedValue = DEFAULT_TEXT_COLOUR_CONTRAST;

/**
 * The saved contrast, read from `pp-settings` itself: the renderer (`chordpro/`)
 * also runs in the standalone client view and the print window, which have no
 * SettingsContext. Memoized per settings text.
 */
export function readPersistedTextColourContrast(): number {
  const text = readPersistedSettingsText();
  if (text === cachedText) return cachedValue;
  cachedText = text;
  try {
    cachedValue = normalizeTextColourContrast(text ? (JSON.parse(text) as { textColourContrast?: unknown } | null)?.textColourContrast : undefined);
  } catch {
    cachedValue = DEFAULT_TEXT_COLOUR_CONTRAST;
  }
  return cachedValue;
}
