import type { StringKey } from "../localization/LocalizationContext";
import { parseSongViewSlotKey } from "../../common/song-view-sets";

const MODE_LABELS: Readonly<Record<string, StringKey>> = {
  OFF: "CvZoomTabOff",
  ZOOM: "CvZoomTabOn",
  FIT_PAGE: "CvFitPage",
  FIT_WIDTH: "CvFitWidth",
  MANUAL: "CvManualFontSize",
};

/**
 * A finer view set's name: its zoom state or sizing mode and its orientation, as
 * "Fit page · landscape". Undefined for a key that names no view set.
 */
export function songViewSlotLabel(key: string, t: (key: StringKey) => string): string | undefined {
  const slot = parseSongViewSlotKey(key);
  if (!slot) return undefined;
  const mode = t(MODE_LABELS[slot.mode]);
  if (!slot.orientation) return mode;
  return `${mode} · ${t(slot.orientation === "LANDSCAPE" ? "SongViewSetLandscape" : "SongViewSetPortrait")}`;
}
