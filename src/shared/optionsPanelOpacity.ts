/** Opacity (%) settings of the client view's options panel: the background of its
 *  button rows and of the rest where it covers the song (`pp-settings.
 *  clientViewOptionsBarOpacity` / `clientViewOptionsPanelOpacity`) and its pull-down
 *  grip (`clientViewOptionsGripOpacity` idle, `clientViewOptionsGripActiveOpacity`
 *  under the mouse or dragged), in whole percents. The panel's minimum keeps its text
 *  readable over the song, the grip's keeps it easy to find. */
export const OPTIONS_PANEL_OPACITY_DEFAULT = 100;
export const OPTIONS_PANEL_OPACITY_MIN = 70;
export const OPTIONS_PANEL_OPACITY_MAX = 100;

export const OPTIONS_GRIP_OPACITY_MIN = 50;
export const OPTIONS_GRIP_OPACITY_DEFAULT = 80;
export const OPTIONS_GRIP_ACTIVE_OPACITY_DEFAULT = 100;

/** A stored value made valid; anything but a finite number gives the default. */
export function normalizeOptionsPanelOpacity(value: unknown, fallback = OPTIONS_PANEL_OPACITY_DEFAULT, min = OPTIONS_PANEL_OPACITY_MIN): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(OPTIONS_PANEL_OPACITY_MAX, Math.max(min, value)));
}

export const normalizeOptionsGripOpacity = (value: unknown) =>
  normalizeOptionsPanelOpacity(value, OPTIONS_GRIP_OPACITY_DEFAULT, OPTIONS_GRIP_OPACITY_MIN);

export const normalizeOptionsGripActiveOpacity = (value: unknown) =>
  normalizeOptionsPanelOpacity(value, OPTIONS_GRIP_ACTIVE_OPACITY_DEFAULT, OPTIONS_GRIP_OPACITY_MIN);
