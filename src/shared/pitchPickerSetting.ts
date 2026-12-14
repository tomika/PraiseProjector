/** How the client view picks the Transpose and Capo values (`pp-settings.clientViewPitchPicker`):
 *  the turning wheel (default) or a plain drop-down list. */
export const CLIENT_VIEW_PITCH_PICKERS = ["wheel", "list"] as const;
export type ClientViewPitchPicker = (typeof CLIENT_VIEW_PITCH_PICKERS)[number];
export const CLIENT_VIEW_PITCH_PICKER_DEFAULT: ClientViewPitchPicker = "wheel";

/** A stored value made valid; anything unknown gives the wheel. */
export function normalizeClientViewPitchPicker(value: unknown): ClientViewPitchPicker {
  return value === "list" ? "list" : CLIENT_VIEW_PITCH_PICKER_DEFAULT;
}
