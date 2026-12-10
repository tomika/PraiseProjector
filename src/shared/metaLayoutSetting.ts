/**
 * The metadata layout as the settings store it (client view: `SongViewOptions`;
 * full view: the reading view's `metaLayoutInReadonlyEditor`), and its mapping to
 * the renderer's `MetaLayoutOptions` (`chordpro/layout/meta-layout.ts`).
 */
import type { MetaLayoutMode, MetaLayoutOptions } from "../../chordpro/layout/meta-layout";
import { SONG_META_LAYOUTS, type SongMetaLayout } from "../../common/meta-layout-setting";

export { SONG_META_LAYOUTS, type SongMetaLayout };

const MODES: Record<SongMetaLayout, MetaLayoutMode> = {
  STACKED: "stacked",
  SIDES: "sides",
  GRID: "grid",
  FLOW: "flow",
  JUSTIFY: "justify",
  SINGLE: "single",
};

/** A stored value checked against the known layouts. */
export function normalizeSongMetaLayout(value: unknown, fallback: SongMetaLayout): SongMetaLayout {
  return SONG_META_LAYOUTS.includes(value as SongMetaLayout) ? (value as SongMetaLayout) : fallback;
}

export function metaLayoutOptions(layout: SongMetaLayout, musicBesideTitle: boolean, hideLabels: boolean): MetaLayoutOptions {
  return { mode: MODES[layout], musicBesideTitle, hideLabels };
}

/** The tile/option label and glyph of each layout. */
export const SONG_META_LAYOUT_CHOICES: ReadonlyArray<{
  readonly value: SongMetaLayout;
  readonly label: "MetaLayoutStacked" | "MetaLayoutSides" | "MetaLayoutGrid" | "MetaLayoutFlow" | "MetaLayoutJustify" | "MetaLayoutSingle";
  readonly icon: string;
}> = [
  { value: "STACKED", label: "MetaLayoutStacked", icon: "meta-layout-stacked.svg" },
  { value: "SIDES", label: "MetaLayoutSides", icon: "meta-layout-sides.svg" },
  { value: "GRID", label: "MetaLayoutGrid", icon: "meta-layout-grid.svg" },
  { value: "FLOW", label: "MetaLayoutFlow", icon: "meta-layout-flow.svg" },
  { value: "JUSTIFY", label: "MetaLayoutJustify", icon: "meta-layout-justify.svg" },
  { value: "SINGLE", label: "MetaLayoutSingle", icon: "meta-layout-single.svg" },
];
