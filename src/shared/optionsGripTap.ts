/** What a tap on the client view's rolled-up options grip opens (`pp-settings.clientViewOptionsGripTap`):
 *  only the button rows, the whole panel in the landscape (side-by-side) layout (default), or the whole panel always. */
export const OPTIONS_GRIP_TAP_MODES = ["strip", "full-landscape", "full"] as const;
export type OptionsGripTapMode = (typeof OPTIONS_GRIP_TAP_MODES)[number];
export const OPTIONS_GRIP_TAP_DEFAULT: OptionsGripTapMode = "full-landscape";

/** The pull-down blind's stages: rolled up, only the button rows down, the whole panel. */
export type BlindStage = "closed" | "strip" | "full";

/** A stored value made valid; anything unknown gives the default. */
export function normalizeOptionsGripTap(value: unknown): OptionsGripTapMode {
  return (OPTIONS_GRIP_TAP_MODES as readonly unknown[]).includes(value) ? (value as OptionsGripTapMode) : OPTIONS_GRIP_TAP_DEFAULT;
}

/** The stage a tap on the grip moves the blind to. Rolled up it opens the button rows
 *  or, by the setting, the whole panel; the button rows go on to the whole panel, the
 *  whole panel rolls up. `wide` is the landscape (side-by-side) layout. */
export function optionsGripTapTarget(stage: BlindStage, mode: OptionsGripTapMode, wide: boolean): BlindStage {
  if (stage === "full") return "closed";
  if (stage === "strip") return "full";
  return mode === "full" || (mode === "full-landscape" && wide) ? "full" : "strip";
}
