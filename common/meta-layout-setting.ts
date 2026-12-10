/**
 * How a read-only song view arranges the metadata under the title, as the
 * settings store it. The renderer's own names (`MetaLayoutMode`) and the mapping
 * live in `src/shared/metaLayoutSetting.ts`.
 */
export type SongMetaLayout = "STACKED" | "SIDES" | "GRID" | "FLOW" | "JUSTIFY" | "SINGLE";

export const SONG_META_LAYOUTS: readonly SongMetaLayout[] = ["STACKED", "SIDES", "GRID", "FLOW", "JUSTIFY", "SINGLE"];
