import { readPersistedSettingsText } from "./persisted-settings";

/** Which edge of the instructions editor's Preview carries the colour rail. */
export type InstructionsColourRailSide = "left" | "right";

export const DEFAULT_INSTRUCTIONS_COLOUR_RAIL_SIDE: InstructionsColourRailSide = "left";

export const normalizeInstructionsColourRailSide = (value: unknown): InstructionsColourRailSide =>
  value === "right" ? "right" : DEFAULT_INSTRUCTIONS_COLOUR_RAIL_SIDE;

/**
 * The saved rail side, read from `pp-settings` itself: the editor (`chordpro/`)
 * also runs in the standalone client view, which has no SettingsContext.
 */
export function readPersistedInstructionsColourRailSide(): InstructionsColourRailSide {
  const text = readPersistedSettingsText();
  try {
    return normalizeInstructionsColourRailSide(
      text ? (JSON.parse(text) as { instructionsColourRailSide?: unknown } | null)?.instructionsColourRailSide : undefined
    );
  } catch {
    return DEFAULT_INSTRUCTIONS_COLOUR_RAIL_SIDE;
  }
}
