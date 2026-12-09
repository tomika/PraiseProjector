import { readPersistedSettings, writePersistedSettings } from "../services/settingsStore";

/** Client view song list row font size (`pp-settings.clientViewListRowFontSize`, px). */
export const CLIENT_VIEW_LIST_ROW_FONT_SIZE_DEFAULT = 17;
export const CLIENT_VIEW_LIST_ROW_FONT_SIZE_MIN = 12;
export const CLIENT_VIEW_LIST_ROW_FONT_SIZE_MAX = 30;

export function clampClientViewListRowFontSize(value: number): number {
  return Math.min(CLIENT_VIEW_LIST_ROW_FONT_SIZE_MAX, Math.max(CLIENT_VIEW_LIST_ROW_FONT_SIZE_MIN, value));
}

/** A stored value made valid; anything but a finite number gives the default. */
export function normalizeClientViewListRowFontSize(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? clampClientViewListRowFontSize(value) : CLIENT_VIEW_LIST_ROW_FONT_SIZE_DEFAULT;
}

export function readClientViewListRowFontSize(): number {
  return normalizeClientViewListRowFontSize(readPersistedSettings().clientViewListRowFontSize);
}

/** Persists the size (clamped); skips the write when it is unchanged. */
export function writeClientViewListRowFontSize(value: number): void {
  const next = clampClientViewListRowFontSize(value);
  if (next !== readClientViewListRowFontSize()) writePersistedSettings({ clientViewListRowFontSize: next });
}
