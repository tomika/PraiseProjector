/** Where the song goes while only the button rows of the client view's options blind are down
 *  (`pp-settings.clientViewOptionsStripPlacement`):
 *  - `cover`: the rows cover the top of the song;
 *  - `shift`: the song slides down under them as it is, its bottom leaving the screen (no re-layout, fast; default);
 *  - `reflow`: the song area shrinks below them and the song is laid out again for it. */
export const OPTIONS_STRIP_PLACEMENTS = ["cover", "shift", "reflow"] as const;
export type OptionsStripPlacement = (typeof OPTIONS_STRIP_PLACEMENTS)[number];
export const OPTIONS_STRIP_PLACEMENT_DEFAULT: OptionsStripPlacement = "shift";

/** The boolean setting this one replaced: `true` covered the song, `false` pushed it down, re-laid out. */
export const LEGACY_STRIP_COVERS_SONG_KEY = "clientViewOptionsStripCoversSong";

/** A stored value made valid. Without one, the replaced boolean's choice (`legacyCoversSong`) carries over. */
export function normalizeOptionsStripPlacement(value: unknown, legacyCoversSong?: unknown): OptionsStripPlacement {
  if ((OPTIONS_STRIP_PLACEMENTS as readonly unknown[]).includes(value)) return value as OptionsStripPlacement;
  if (legacyCoversSong === false) return "reflow";
  if (legacyCoversSong === true) return "cover";
  return OPTIONS_STRIP_PLACEMENT_DEFAULT;
}
