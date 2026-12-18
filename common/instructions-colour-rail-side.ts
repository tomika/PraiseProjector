import { readPersistedSettingsText } from "./persisted-settings";

/** Which edge of the instructions editor's Preview carries the colour rail; "none": no rail. */
export type InstructionsColourRailSide = "none" | "left" | "right";

export const DEFAULT_INSTRUCTIONS_COLOUR_RAIL_SIDE: InstructionsColourRailSide = "none";

export const normalizeInstructionsColourRailSide = (value: unknown): InstructionsColourRailSide =>
  value === "left" || value === "right" ? value : DEFAULT_INSTRUCTIONS_COLOUR_RAIL_SIDE;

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
