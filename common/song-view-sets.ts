/**
 * Which song view set the client view uses. It always keeps two sets: the plain
 * one (zoom off) and the zoom one. Two settings split them further: one set per
 * zoom sizing mode, and one set per screen orientation, up to eight in effect.
 * The finer sets live in a map beside the two; a set not stored yet falls back to
 * the next coarser one, so turning a split on changes nothing until a set is edited,
 * and turning it off brings back the two sets (the finer ones are kept).
 *
 * Pure and generic over the set's type, so the print window can resolve the same
 * set without depending on the client view.
 */

/** The zoom state as the view sets see it: off, or one of the sizing modes. */
export type SongViewMode = "OFF" | "FIT_PAGE" | "FIT_WIDTH" | "MANUAL";
export type SongViewOrientation = "PORTRAIT" | "LANDSCAPE";

/** How finely the view sets are split (Settings → Client view). */
export interface SongViewSplit {
  perMode: boolean;
  perOrientation: boolean;
}

/** Where a view set applies: the split, the zoom state and the screen's orientation. */
export interface SongViewContext extends SongViewSplit {
  landscape: boolean;
}

export const NO_SONG_VIEW_SPLIT: SongViewSplit = { perMode: false, perOrientation: false };

const ZOOM_MODES = ["FIT_PAGE", "FIT_WIDTH", "MANUAL"] as const;
const ORIENTATIONS: readonly SongViewOrientation[] = ["PORTRAIT", "LANDSCAPE"];

/**
 * Every key of the finer sets: a sizing mode alone (per mode), `OFF`/`ZOOM` with an
 * orientation (per orientation), and a sizing mode with an orientation (both).
 * The zoom-off set split by orientation is the same in both orientation splits.
 */
export const SONG_VIEW_SLOT_KEYS: readonly string[] = [
  ...ZOOM_MODES,
  ...["OFF", "ZOOM"].flatMap((mode) => ORIENTATIONS.map((o) => `${mode}:${o}`)),
  ...ZOOM_MODES.flatMap((mode) => ORIENTATIONS.map((o) => `${mode}:${o}`)),
];

/** The sets of one client view state: the two coarse ones and the finer ones stored so far. */
export interface SongViewSets<V> {
  plainView: V;
  zoomView: V;
  songViews?: Partial<Record<string, V>>;
}

/** The zoom state of display settings. */
export function songViewMode(settings: { maxText: boolean; zoomSizingMode: string }): SongViewMode {
  if (!settings.maxText) return "OFF";
  return (ZOOM_MODES as readonly string[]).includes(settings.zoomSizingMode) ? (settings.zoomSizingMode as SongViewMode) : "FIT_PAGE";
}

/**
 * The key of the set in effect, most specific first, then the keys it falls back
 * to; null stands for the coarse set (plain or zoom).
 */
export function songViewSlotChain(mode: SongViewMode, context: SongViewContext): (string | null)[] {
  const orientation: SongViewOrientation = context.landscape ? "LANDSCAPE" : "PORTRAIT";
  const coarse = mode === "OFF" ? "OFF" : "ZOOM";
  const chain: (string | null)[] = [];
  if (context.perOrientation) {
    // The zoom-off set has no sizing mode: per orientation it is OFF:<orientation> either way.
    if (context.perMode && mode !== "OFF") chain.push(`${mode}:${orientation}`, mode);
    chain.push(`${coarse}:${orientation}`);
  } else if (context.perMode && mode !== "OFF") {
    chain.push(mode);
  }
  chain.push(null);
  return chain;
}

/** The key the set in effect is stored under; null: the coarse set. */
export function songViewSlotKey(mode: SongViewMode, context: SongViewContext): string | null {
  return songViewSlotChain(mode, context)[0];
}

/** The set in effect, falling back along {@link songViewSlotChain} to one that is stored. */
export function resolveSongView<V>(sets: SongViewSets<V>, mode: SongViewMode, context: SongViewContext): V {
  for (const key of songViewSlotChain(mode, context)) {
    if (key === null) break;
    const stored = sets.songViews?.[key];
    if (stored) return stored;
  }
  return mode === "OFF" ? sets.plainView : sets.zoomView;
}

/** Sets with the set in effect replaced by `view` (stored under its own key). */
export function withSongView<V, S extends SongViewSets<V>>(sets: S, mode: SongViewMode, context: SongViewContext, view: V): S {
  const key = songViewSlotKey(mode, context);
  if (key === null) return mode === "OFF" ? { ...sets, plainView: view } : { ...sets, zoomView: view };
  return { ...sets, songViews: { ...sets.songViews, [key]: view } };
}

/** The split as stored in the settings (absent means off). */
export function readSongViewSplit(
  settings: { clientViewSongViewPerMode?: unknown; clientViewSongViewPerOrientation?: unknown } | null | undefined
): SongViewSplit {
  return { perMode: settings?.clientViewSongViewPerMode === true, perOrientation: settings?.clientViewSongViewPerOrientation === true };
}

/** A slot key's parts, for its label; undefined for anything else. */
export function parseSongViewSlotKey(key: string): { mode: SongViewMode | "ZOOM"; orientation?: SongViewOrientation } | undefined {
  if (!SONG_VIEW_SLOT_KEYS.includes(key)) return undefined;
  const [mode, orientation] = key.split(":") as [SongViewMode | "ZOOM", SongViewOrientation | undefined];
  return orientation ? { mode, orientation } : { mode };
}
