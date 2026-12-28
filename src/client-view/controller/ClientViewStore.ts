/**
 * ClientViewStore — the framework-agnostic controller (Layer 2).
 *
 * Replaces the legacy praiseprojector.ts `initFields()` web of imperative DOM
 * handlers with a single store that:
 *   - holds the view state (current display, song list, search, playlist,
 *     network/auth status, options-panel visibility, transpose/capo),
 *   - exposes actions that translate user intent into {@link ClientApi} calls,
 *   - subscribes to the API's change feeds and folds them into its snapshot.
 *
 * It knows nothing about React (bound to it via useSyncExternalStore in
 * ./ClientViewContext.tsx) and nothing about the backend (it depends only on the
 * injected ClientApi). The same store therefore drives every runtime context.
 */

import { normalizeSongMetaLayout, type SongMetaLayout } from "../../shared/metaLayoutSetting";
import { getEmptyDisplay } from "../../../common/pp-utils";
import {
  PERSONAL_LIST_ICON,
  personalLabel,
  hasPersonalLabel,
  isPersonalPlaylist,
  isPersonalScheduleDate,
  personalNameFromLabel,
  playlistDisplayLabel,
  withoutPersonalPlaylists,
} from "../../../common/personal-playlists";
import { validateCommand } from "../../../common/hardware-action-catalog";
import { UnicodeSymbol } from "../../../common/symbols";
import { staysPublicWhenSaved } from "../../services/publicListNotice";
import type { PreselectionCommand } from "../../../common/hardware-input";
import { CHORDFORMAT_ROMAN, CHORDFORMAT_ROMAN_MAJOR } from "../../../chordpro/render/chord-visual";
import { playlistEntryRevision, shownSongVersion, type PlaylistEntryRevision } from "../../../chordpro/playlist-entry-revision";
import { continuesPlaylist, planVersionRefresh, type PlaylistPlace, type PlaylistVersionRefresh } from "../../../chordpro/playlist-version-refresh";
import { listVersionMark, type ListVersionMark } from "../../../common/list-song-version-info";
import { chordSettings, directCommandChange, type DirectClientCommand } from "./hardwareCommandChanges";
import { cursorRowIndex, preselectionPlan, selectedLeaderEntriesOf, viewedRowIndex, visibleListRows, type ListRow } from "./preselectionCommands";
import { resolvePlaylistIndex } from "../../../common/playlist-position";
import { readPersistedSettings, readThemeSetting, writePersistedSettings, writeThemeSetting } from "../../services/settingsStore";
import {
  CLIENT_VIEW_PROFILE_PARTICIPANT,
  readActiveSettingsProfileExtra,
  readActiveSettingsProfileId,
  recordSettingsProfileExtra,
  registerSettingsProfileParticipant,
} from "../../services/settingsProfiles";
import { CHORD_TRANSITION_STYLES, normalizeChordTransitionSettings, type ChordTransitionStyle } from "../../../common/chord-transition-settings";
import {
  insertTransitionInstruction,
  matchesTransitionPair,
  shiftTransitionInstruction,
  type TransitionInstruction,
  type TransitionRecommendation,
  type TransitionSongPair,
} from "../../../chordpro/transition-instruction";
import { readSongLanguageSettings } from "../../../common/song-language-settings";
import {
  readSongViewSplit,
  resolveSongView,
  resolveZoomFontSize,
  SONG_VIEW_SLOT_KEYS,
  songViewMode,
  withSongView,
  withZoomFontSize,
  type SongViewContext,
  type SongViewOrientation,
} from "../../../common/song-view-sets";
import { EMPTY_SYNC_STATUS, todoBadgeKind, type SyncStatus, type TodoBadgeKind } from "../../state/syncStatusStore";
import type { StringKey } from "../../localization/LocalizationContext";
import { requestOwnClientViewOnHome } from "../../services/clientViewHandoff";
import { transitionInstructionsPatch } from "../../services/clientViewDisplayUpdate";
import { hasUnsavedChanges } from "../../services/unsavedChangesReport";
import type { LicenseSection } from "../../about-licenses";
import { nextOrientation, orientationOf, shouldUsePagingLayout, softKeyboardLikely } from "../../utils/viewLayout";
import { normalizeOptionsGripTap, optionsGripTapTarget } from "../../shared/optionsGripTap";
import { NO_CAPABILITIES, type PlaylistSaveTarget } from "../api/ClientApi";
import { formatLocalDateLabel, parseScheduleDate } from "../../../common/date-only";
import { autoScanExternalMode, readClientViewAutoScanSessions } from "../api/sessionFeatureSettings";
import { canRestoreLocalSong, hasPersistedViewMode, shouldAcceptDisplayUpdate, shouldUseClientPlaylistFallback } from "./clientViewRestore";
import { defaultTransitionInstructions, recommendSongTransition, type SongHighlight, type SongTransitionDialog } from "./songTransitions";
import type {
  ClientApi,
  ClientCapabilities,
  ClientConfig,
  ClientMode,
  ClientStorageScope,
  DeviceInfo,
  Display,
  ExternalSearchMode,
  LeaderDBProfile,
  LeaderIdentity,
  MessageApi,
  NetworkState,
  OnlineSessionEntry,
  PlaylistEntry,
  SessionFeatureKey,
  SongData,
  SongEntry,
  SongFound,
  StoredPlaylistChange,
  Unsubscribe,
} from "../api/ClientApi";

/** Chord-box mode: "" none, GUITAR/PIANO diagram, NO_CHORDS hides chords.
 *  Mirrors praiseprojector.ts `chordBoxType` (incl. the NO_CHORDS pseudo-type). */
export type ChordBoxKind = "" | "GUITAR" | "PIANO" | "NO_CHORDS";

/** Dark-mode preference, cycled auto → light → dark like the original
 *  switchDarkMode(): "auto" follows the OS, "light"/"dark" force it. */
export type DarkMode = "auto" | "light" | "dark";

/** maxText section-tag display: full word, abbreviation, or hidden. */
export type ZoomTagMode = "VISIBLE" | "ABBREV" | "HIDDEN";
/** Where an automatic column layout may break a song: only between sections, or at any line (still preferring sections). */
export type ZoomColumnBreak = "SECTION" | "LINE";
/** maxText ABC-block display: notation, or converted lyrics/instrumental grid. */
export type ZoomAbcMode = "NOTATION" | "CHORDS";
export type ZoomSizingMode = "FIT_PAGE" | "FIT_WIDTH" | "MANUAL";
/** Line handling: keep the song's lines, wrap over-wide ones, or join each
 *  section's lines into a paragraph re-wrapped to the page (which also wraps). */
export type SongWrapMode = "NONE" | "WRAP" | "REFLOW";
/** The most columns a full page may split a song into. */
export const MAX_SONG_COLUMNS = 4;

/** One set of song view options. The client view keeps one set for the plain
 *  view and one for zoom, optionally split per sizing mode and per orientation
 *  (see common/song-view-sets.ts); the zoom panel edits the set in effect. */
export interface SongViewOptions {
  hideTitle: boolean;
  /** The metadata other than key, time and tempo. */
  hideMeta: boolean;
  /** Key, time, tempo and capo; shown side by side in the top right corner under the title. */
  hideMusicMeta: boolean;
  /** How the metadata is arranged under the title. */
  metaLayout: SongMetaLayout;
  /** The key/time/tempo/capo block goes in the title's row when it fits beside the title. */
  musicBesideTitle: boolean;
  /** The descriptive metadata shows its bare values, without "Composer:" style labels. */
  hideMetaLabels: boolean;
  wrapMode: SongWrapMode;
  tagMode: ZoomTagMode;
  /** Section labels in a band above their rows instead of a column beside
   *  them, so the lyrics take the full width. Ignored while tags are hidden. */
  tagInline: boolean;
  /** A page-fitted song may be laid out in up to this many columns, whichever
   *  count gives the largest font (1 = one column). Only the full-page fit (the
   *  plain view, or zoom's FIT_PAGE) uses it, and a song showing a score keeps one column. */
  maxColumns: number;
  /** Lay the page-fitted song out in exactly `maxColumns` columns instead of choosing the count up to it. */
  exactColumns: boolean;
  columnBreak: ZoomColumnBreak;
  abcMode: ZoomAbcMode;
  /** With instructions on, a repeated section shows only its first line (FIT_PAGE:
   *  only when the whole song does not fit). Absent: the sizing mode's default,
   *  see {@link repeatsAsFirstLine}; set only in a set of its own sizing mode. */
  repeatFirstLine?: boolean;
}

/** Whether a repeated section may show only its first line in this sizing mode:
 *  the set's own switch, else on for FIT_PAGE only (MANUAL always shows it whole). */
export function repeatsAsFirstLine(view: Pick<SongViewOptions, "repeatFirstLine">, sizingMode: ZoomSizingMode): boolean {
  if (sizingMode === "MANUAL") return false;
  return view.repeatFirstLine ?? sizingMode === "FIT_PAGE";
}

const defaultPlainView: SongViewOptions = {
  hideTitle: false,
  hideMeta: false,
  hideMusicMeta: false,
  metaLayout: "GRID",
  musicBesideTitle: false,
  hideMetaLabels: false,
  wrapMode: "NONE",
  tagMode: "VISIBLE",
  tagInline: false,
  maxColumns: 1,
  exactColumns: false,
  columnBreak: "SECTION",
  abcMode: "NOTATION",
};

const defaultZoomView: SongViewOptions = {
  hideTitle: true,
  hideMeta: true,
  hideMusicMeta: true,
  metaLayout: "GRID",
  musicBesideTitle: false,
  hideMetaLabels: false,
  wrapMode: "NONE",
  tagMode: "ABBREV",
  tagInline: false,
  maxColumns: 1,
  exactColumns: false,
  columnBreak: "SECTION",
  abcMode: "NOTATION",
};

/** The view options in effect: the set of the zoom state (and, when the sets are
 *  split, of the sizing mode and the screen's orientation). */
export function activeSongView(settings: DisplaySettings, context: SongViewContext): SongViewOptions {
  return resolveSongView(settings, songViewMode(settings), context);
}

/** The manual font size in effect (the orientation's own one while it is kept per orientation). */
export function activeZoomFontSize(settings: DisplaySettings, context: SongViewContext): number {
  return resolveZoomFontSize(settings, context);
}

/** A manual font size within the allowed range. */
export const clampZoomFontSize = (size: number): number => Math.max(10, Math.min(64, Math.round(size)));

/** The per-orientation manual font sizes of a snapshot, each checked. */
function normalizeZoomFontSizes(raw: unknown): Partial<Record<SongViewOrientation, number>> {
  const out: Partial<Record<SongViewOrientation, number>> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of ["PORTRAIT", "LANDSCAPE"] as const) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = clampZoomFontSize(value);
  }
  return out;
}

/** The screen as the view sets see its orientation (as the full view's layout does). */
const isLandscapeViewport = (): boolean => typeof window !== "undefined" && orientationOf(window.innerWidth, window.innerHeight) === "landscape";

/** The view sets' context from the settings and the current viewport. */
function readSongViewContext(landscape = isLandscapeViewport()): SongViewContext {
  return { ...readSongViewSplit(readPersistedSettings()), landscape };
}

/** The finer view sets of a snapshot, each checked; unknown keys are dropped. */
function normalizeSongViews(raw: unknown): Partial<Record<string, SongViewOptions>> {
  const out: Partial<Record<string, SongViewOptions>> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of SONG_VIEW_SLOT_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (value && typeof value === "object") out[key] = normalizeSongView(value, key.startsWith("OFF") ? defaultPlainView : defaultZoomView);
  }
  return out;
}

/** A persisted view set with every field checked, falling back to `defaults`. */
function normalizeSongView(raw: unknown, defaults: SongViewOptions): SongViewOptions {
  const v = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof SongViewOptions, unknown>>;
  const pick = <T>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  const columns = typeof v.maxColumns === "number" && Number.isFinite(v.maxColumns) ? Math.round(v.maxColumns) : defaults.maxColumns;
  return {
    hideTitle: typeof v.hideTitle === "boolean" ? v.hideTitle : defaults.hideTitle,
    hideMeta: typeof v.hideMeta === "boolean" ? v.hideMeta : defaults.hideMeta,
    // A set saved before the key/time/tempo switch showed them with the other metadata.
    hideMusicMeta: typeof v.hideMusicMeta === "boolean" ? v.hideMusicMeta : typeof v.hideMeta === "boolean" ? v.hideMeta : defaults.hideMusicMeta,
    metaLayout: normalizeSongMetaLayout(v.metaLayout, defaults.metaLayout),
    musicBesideTitle: typeof v.musicBesideTitle === "boolean" ? v.musicBesideTitle : defaults.musicBesideTitle,
    hideMetaLabels: typeof v.hideMetaLabels === "boolean" ? v.hideMetaLabels : defaults.hideMetaLabels,
    wrapMode: pick<SongWrapMode>(v.wrapMode, ["NONE", "WRAP", "REFLOW"], defaults.wrapMode),
    tagMode: pick<ZoomTagMode>(v.tagMode, ["VISIBLE", "ABBREV", "HIDDEN"], defaults.tagMode),
    tagInline: typeof v.tagInline === "boolean" ? v.tagInline : defaults.tagInline,
    maxColumns: Math.max(1, Math.min(MAX_SONG_COLUMNS, columns)),
    exactColumns: typeof v.exactColumns === "boolean" ? v.exactColumns : defaults.exactColumns,
    columnBreak: pick<ZoomColumnBreak>(v.columnBreak, ["SECTION", "LINE"], defaults.columnBreak),
    abcMode: pick<ZoomAbcMode>(v.abcMode, ["NOTATION", "CHORDS"], defaults.abcMode),
    ...(typeof v.repeatFirstLine === "boolean" ? { repeatFirstLine: v.repeatFirstLine } : {}),
  };
}

/** The flat zoom fields an older snapshot stored before the two view sets. */
interface LegacyZoomFields {
  zoomHideTitle?: boolean;
  zoomHideMeta?: boolean;
  zoomAbcMode?: ZoomAbcMode | "HIDDEN";
  zoomHideAbc?: boolean;
  zoomTagMode?: ZoomTagMode;
  zoomTagInline?: boolean;
  zoomAutoWrap?: boolean;
  zoomReflow?: boolean;
  zoomColumns?: boolean;
  zoomColumnBreak?: ZoomColumnBreak;
  zoomScrollable?: boolean;
  zoomSizingMode?: ZoomSizingMode | "AUTO_HEIGHT";
}

const LEGACY_ZOOM_KEYS: readonly (keyof LegacyZoomFields)[] = [
  "zoomHideTitle",
  "zoomHideMeta",
  "zoomAbcMode",
  "zoomHideAbc",
  "zoomTagMode",
  "zoomTagInline",
  "zoomAutoWrap",
  "zoomReflow",
  "zoomColumns",
  "zoomColumnBreak",
  "zoomScrollable",
];

/** The zoom view set an older snapshot's flat zoom fields describe. */
function legacyZoomView(legacy: LegacyZoomFields): SongViewOptions {
  const autoWrap =
    typeof legacy.zoomAutoWrap === "boolean" ? legacy.zoomAutoWrap : legacy.zoomSizingMode === "AUTO_HEIGHT" || legacy.zoomSizingMode === "MANUAL";
  return normalizeSongView(
    {
      hideTitle: legacy.zoomHideTitle,
      hideMeta: legacy.zoomHideMeta,
      wrapMode: legacy.zoomReflow ? "REFLOW" : autoWrap ? "WRAP" : "NONE",
      tagMode: legacy.zoomTagMode,
      tagInline: legacy.zoomTagInline,
      // The retired automatic column switch tried up to three columns.
      maxColumns: legacy.zoomColumns ? 3 : 1,
      columnBreak: legacy.zoomColumnBreak,
      // The retired "hidden" choice asked for text instead of notation: the
      // converted lyrics/grid mode is its closest remaining equivalent.
      abcMode: legacy.zoomAbcMode === "HIDDEN" || legacy.zoomHideAbc ? "CHORDS" : legacy.zoomAbcMode,
    },
    defaultZoomView
  );
}

/** Which collection the options-panel song list shows: the full database
 *  (searchable), the editable working playlist, or the leader-playlists picker
 *  (load a dated playlist from a leader's cloud profile). Mirrors the legacy
 *  iconDatabase ↔ iconPlaylist switch plus the leader-playlist droplist; only
 *  meaningful where the working playlist is editable
 *  (capabilities.canEditWorkingPlaylist). */
export type ListMode = "database" | "playlist" | "leaderlists";

/** Stages of the options panel as a pull-down blind (see {@link ClientViewState.optionsStrip}). */
export type OptionsStage = "closed" | "strip" | "full";

/** The cycle order the list-mode toggle walks (database → playlist →
 *  leaderlists → database), shared by the toggle button and persistence. */
export const LIST_MODES: readonly ListMode[] = ["database", "playlist", "leaderlists"];

/** Which collection the main song view's prev/next navigation walks. This is
 *  intentionally separate from {@link ListMode}, which only controls what the
 *  options panel is showing. */
export type NavigationMode = "database" | "playlist" | "filter" | "archive";

/** Semantic focus used by configurable keyboard/MIDI controls. Unlike the legacy
 * DOM reference, this survives React renders and only names real client actions. */
export type ClientViewHotkeyControl =
  | "chord-box"
  | "chord-mode"
  | "no-sec-chord-dup"
  | "subscript"
  | "auto-tone"
  | "bb"
  | "simplified"
  | "max-text"
  | "theme"
  | "highlight"
  | "instructions"
  | "capo"
  | "transpose"
  | "network"
  | "fullscreen";

/** Minimal projection of a navigable song row (a {@link PlaylistEntry} or a
 *  database {@link SongEntry}). The page-turn neighbour preloader needs only the
 *  id plus the per-song transpose/capo to render the reveal faithfully. */
export interface NavEntry {
  songId: string;
  transpose?: number;
  capo?: number;
  /** Per-entry display instructions (playlist entries carry these). Carried into
   *  prev/next projection so the optimistic render matches the backend echo. */
  instructions?: string;
  /** The version of the song the playlist row was made with (PlaylistEntry.rev). */
  rev?: string;
}

/** The rows of a list settle before their versions are asked for. */
const LIST_VERSIONS_REFRESH_DELAY_MS = 400;

const systemPrefersDark = (): boolean => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
const isWidePaneViewport = (): boolean => typeof window !== "undefined" && !shouldUsePagingLayout(window.innerWidth, window.innerHeight);

/** Effective dark flag for a theme preference: "auto" follows the OS. The light/
 *  dark preference itself is the SHARED `pp-settings.theme` key, read/written via
 *  {@link readThemeSetting}/{@link writeThemeSetting} (the same store the full
 *  view's ThemeContext uses), so the two views never diverge. */
const computeIsDark = (theme: DarkMode): boolean => theme === "dark" || (theme === "auto" && systemPrefersDark());

/** Project a database/search row down to the wire {@link PlaylistEntry} shape,
 *  dropping search-only (`found`) and bulk (`songdata`) fields — mirrors the
 *  legacy `strip()` before pushing a playlist update. */
function toPlaylistEntry(song: SongEntry | SongFound | PlaylistEntry): PlaylistEntry {
  const rev = "rev" in song ? song.rev : undefined;
  return {
    songId: song.songId,
    title: song.title,
    transpose: song.transpose,
    capo: song.capo,
    instructions: song.instructions,
    ...(rev ? { rev } : {}),
  };
}

/** Case- and accent-insensitive folding for the local leader-playlist filter
 *  (á→a etc. via NFD decomposition, so "elje" matches "Élje"). */
function foldSearchText(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export const CHORD_MODES = [
  { value: 0, label: "Am" },
  { value: 1, label: "am" },
  { value: 3, label: "a" },
  { value: CHORDFORMAT_ROMAN, label: "VI" },
  { value: CHORDFORMAT_ROMAN_MAJOR, label: `${UnicodeSymbol.flat}VI` },
] as const;

/**
 * How the current song is rendered. These map 1:1 onto the inputs the legacy
 * `displayChanged()` reads to build the ChordPro `chordFormatFlags` bitmask and
 * call `editor.setDisplayMode(...)`. See SongView for the flag assembly.
 */
export interface DisplaySettings {
  /** Chord naming notation, stored as the base renderer flag. */
  chordMode: (typeof CHORD_MODES)[number]["value"];
  /** Render chord modifiers as small superscripts (A^m7). */
  subscript: boolean;
  /** Use B / B♭ notation. */
  bb: boolean;
  /** Simplify complex chords. */
  simplified: boolean;
  /** Suppress duplicated section chords (V1 Am, V2 —). Default on, like legacy. */
  noSecChordDup: boolean;
  /** Auto-transpose chords into the song key (CHORDFORMAT_INKEY). */
  autoTone: boolean;
  /** Chord-box diagram mode. */
  chordBoxType: ChordBoxKind;
  /** Separate memories: hiding chords must not forget the last visible/diagram mode. */
  lastVisibleChordMode?: Exclude<ChordBoxKind, "NO_CHORDS">;
  lastDiagramType?: "GUITAR" | "PIANO";
  /** Enable capo handling (legacy chkUseCapo). The toolbar control remains
   *  visible; when off, capo value selection is disabled. */
  useCapo: boolean;
  /** Zoom: the song is sized by `zoomSizingMode` and shown with `zoomView`;
   *  off, it fits the page and is shown with `plainView`. */
  maxText: boolean;
  /** View options used while zoom is off. */
  plainView: SongViewOptions;
  /** View options used while zoom is on. */
  zoomView: SongViewOptions;
  /** The finer sets (per sizing mode and/or orientation) stored so far, by slot key;
   *  a missing one falls back to a coarser set. Kept while the split is off. */
  songViews: Partial<Record<string, SongViewOptions>>;
  /** Zoom's sizing mode, remembered while zoom is off. Automatic modes may only
   *  grow the fitted font after wrapping; MANUAL always preserves zoomFontSize. */
  zoomSizingMode: ZoomSizingMode;
  /** User-selected lyrics size for MANUAL mode, in CSS pixels. */
  zoomFontSize: number;
  /** The MANUAL size per orientation, used while it is kept per orientation
   *  (`clientViewZoomFontSizePerOrientation`); a missing one falls back to `zoomFontSize`. */
  zoomFontSizes: Partial<Record<SongViewOrientation, number>>;
}

const defaultDisplaySettings: DisplaySettings = {
  chordMode: 0,
  subscript: true,
  bb: false,
  simplified: false,
  noSecChordDup: true,
  autoTone: false,
  chordBoxType: "",
  useCapo: true,
  maxText: false,
  plainView: defaultPlainView,
  zoomView: defaultZoomView,
  songViews: {},
  zoomSizingMode: "FIT_PAGE",
  zoomFontSize: 20,
  zoomFontSizes: {},
};

/**
 * The persisted slice of {@link ClientViewState} — the UI/preference state that
 * survives a reload. It is written (debounced) through the device-preference
 * port and restored in {@link ClientViewStore.init}. Backend-derived collections
 * (songs, search results, sessions, playlist) and volatile flags (dialog
 * visibility, network/auth status, capabilities) are intentionally excluded:
 * they are re-seeded from the backend on every init. Bump {@link PERSIST_VERSION}
 * if the shape changes incompatibly — older snapshots are then dropped, not
 * mis-restored.
 */
interface PersistedClientViewState {
  version: number;
  displaySettings: DisplaySettings;
  optionsOpen: boolean;
  listMode: ListMode;
  navigationMode: NavigationMode;
  showInstructions: boolean;
  showSongComments?: boolean;
  highlightOn: boolean;
  highlightControl: boolean;
  highlightOpacity: number;
  searchText: string;
  /** Local filter used while the working-playlist list is visible. */
  playlistFilterText?: string;
  /** Leader/date picker state, including its cross-playlist title filter. */
  selectedLeaderId?: string | null;
  selectedPlaylistLabel?: string | null;
  leaderFilterText?: string;
  transpose: number;
  capo: number;
  /** The leader-mode toggle choice, re-applied (where still permitted) on init. */
  leaderMode: boolean;
  /** The projected song to restore when nothing else dictates one (see init). */
  songId: string;
  /** The settings profile active when the snapshot was written (see settingsProfiles). */
  settingsProfileId?: string;
}

/** Participant id of the client view in the settings profiles. */
const SETTINGS_PROFILE_PARTICIPANT = CLIENT_VIEW_PROFILE_PARTICIPANT;

/** The client view's per-profile state (stored in the profile's extras). */
interface ClientViewProfileState {
  displaySettings: DisplaySettings;
  showInstructions: boolean;
  showSongComments: boolean;
  highlightOpacity: number;
  /** The leader-mode switch (only acted on where the right exists). */
  leaderMode: boolean;
  /** The lamp: off / on / control (control is re-verified where it needs a grant). */
  highlightOn: boolean;
  highlightControl: boolean;
}

/** Display settings from a stored snapshot, merged over the defaults so a snapshot
 *  missing newer keys still validates (older flat zoom fields are converted). */
export function restoreDisplaySettings(stored: object): DisplaySettings {
  const legacy = stored as Omit<Partial<DisplaySettings>, "zoomSizingMode"> & LegacyZoomFields;
  const sizingMode: ZoomSizingMode =
    legacy.zoomSizingMode === "FIT_PAGE" || legacy.zoomSizingMode === "FIT_WIDTH" || legacy.zoomSizingMode === "MANUAL"
      ? legacy.zoomSizingMode
      : legacy.zoomSizingMode === "AUTO_HEIGHT" || legacy.zoomScrollable
        ? "FIT_WIDTH"
        : "FIT_PAGE";
  const restored: DisplaySettings & LegacyZoomFields = {
    ...defaultDisplaySettings,
    ...legacy,
    zoomSizingMode: sizingMode,
    plainView: normalizeSongView(legacy.plainView, defaultPlainView),
    // A snapshot from before the view sets keeps its zoom choices.
    zoomView: legacy.zoomView ? normalizeSongView(legacy.zoomView, defaultZoomView) : legacyZoomView(legacy),
    songViews: normalizeSongViews(legacy.songViews),
    zoomFontSizes: normalizeZoomFontSizes(legacy.zoomFontSizes),
  };
  for (const key of LEGACY_ZOOM_KEYS) delete restored[key];
  if (!["", "GUITAR", "PIANO"].includes(restored.lastVisibleChordMode ?? "missing"))
    restored.lastVisibleChordMode = restored.chordBoxType === "NO_CHORDS" ? "" : restored.chordBoxType;
  if (restored.lastDiagramType !== "GUITAR" && restored.lastDiagramType !== "PIANO")
    restored.lastDiagramType = restored.chordBoxType === "PIANO" ? "PIANO" : "GUITAR";
  return restored;
}

/** device-preference key (the port namespaces it, e.g. "pp-pref-client-view-state").
 *  The local scope keeps the original key, so an existing embedded-client snapshot
 *  survives the split; remote worlds get their own — see {@link persistKeyForScope}. */
export const PERSIST_KEY = "client-view-state";
export const PERSIST_VERSION = 3;
/** Coalesce rapid state changes into one write (localStorage is synchronous). */
const PERSIST_DEBOUNCE_MS = 400;

/** One snapshot key per data world. Without this, the embedded Direct client
 *  (local database) and the standalone Rest entry (cloud catalogue) — two
 *  documents on the same origin — restore each other's song and leader ids, and
 *  a song the other world does not have resolves to empty text: a blank song view
 *  with no error. See {@link ClientStorageScope}. */
function persistKeyForScope(scope: ClientStorageScope): string {
  return scope === "local" ? PERSIST_KEY : `${PERSIST_KEY}-${scope}`;
}

export interface ClientViewState {
  mode: ClientMode;
  /** True once {@link ClientViewStore.init} has finished wiring the backend. */
  ready: boolean;
  display: Display;
  transitionDialog: SongTransitionDialog | null;
  /** The transition dialog shows as a small button in the song view's corner:
   *  it neither blocks the song view nor takes hardware input. */
  transitionMinimized: boolean;
  /** Opacity of the minimized corner button (0–1), from the transition settings. */
  transitionMiniOpacity: number;
  incomingTransition: (TransitionSongPair & { list: string }) | null;
  songs: SongEntry[];
  searchText: string;
  playlistFilterText: string;
  searchResults: SongFound[];
  searching: boolean;
  playlistSearchResults: SongFound[];
  playlistSearching: boolean;
  playlist: PlaylistEntry[];
  network: NetworkState;
  /** Whether this application currently has a PPD or projecting web client. */
  hasConnectedClients: boolean;
  authed: boolean;
  leader: LeaderIdentity | null;
  /** What the active backend + context permit; gates UI affordances. */
  capabilities: ClientCapabilities;
  /** The user's leader-mode choice (legacy chkAdmin): when on, a privileged
   *  client controls/edits; when off it is a plain follower. Persisted and
   *  pushed to the API on init. Only meaningful — and only shown as a switch —
   *  where capabilities.leaderModeAvailable is true; the backend may still revoke
   *  the right, which drops the effective control flags regardless of this value. */
  leaderMode: boolean;
  sessions: OnlineSessionEntry[];
  optionsOpen: boolean;
  /** The options panel's pull-down blind with only its button rows down; never true while {@link optionsOpen}. Not persisted. */
  optionsStrip: boolean;
  /** Which view set applies: the split chosen in the settings and the screen's orientation. Not persisted. */
  songViewContext: SongViewContext;
  /** Pending song row selected by a hotkey while the options list is open. */
  hotkeySongId: string | null;
  /** That row's index in the visible list: one song may be listed more than once. */
  hotkeyRowIndex: number | null;
  /** The row of the selected leader list the viewed song was picked from
   *  (navigationMode "archive"; one song may be listed more than once). */
  archiveIndex: number | null;
  /** Current semantic control selected by a hotkey/MIDI pedal. */
  hotkeyActiveControl: ClientViewHotkeyControl | null;
  /** Whether the song list shows the database, the working-playlist editor, or
   *  the leader-playlists picker. Only acted on when
   *  capabilities.canEditWorkingPlaylist is true. */
  listMode: ListMode;
  /** Explicit source for the main ChordPro view's prev/next navigation. */
  navigationMode: NavigationMode;
  /** Leader profiles backing the leader-playlists picker (each carries that
   *  leader's dated playlists). Fetched lazily when leaderlists mode opens. */
  leaderProfiles: LeaderDBProfile[];
  /** Whether a leader-profiles fetch is in flight (drives the picker spinner). */
  leaderProfilesLoading: boolean;
  /** Whether the adapter's leader mirror is being refreshed. The stored profiles
   *  show meanwhile; an empty list only means "none" once this ends. */
  leaderProfilesRefreshing: boolean;
  /** Render-only epoch of the list song versions and of the rows chosen to show
   *  them (SongApi.listVersions). */
  listVersionsRevision: number;
  /** The leader currently chosen in the leader-playlists picker, or null. */
  selectedLeaderId: string | null;
  /** The dated playlist label chosen in the picker (the date select), or null. */
  selectedPlaylistLabel: string | null;
  /** Local filter over the selected leader's ALL dated playlists (leaderlists
   *  mode). While non-empty the picker shows matches with their date instead of
   *  the single selected playlist. */
  leaderFilterText: string;
  /** The maxText (zoom) settings dialog visibility. */
  zoomDialogOpen: boolean;
  /** The sign-in dialog visibility (cloud context only — capabilities.canLogin). */
  loginDialogOpen: boolean;
  /** The sessions hub (discover/attach + host) visibility — App mode only. */
  sessionsDialogOpen: boolean;
  /** True while the sessions hub is mounted only to run startup auto-discovery. */
  sessionsDialogStartupHidden: boolean;
  /** Transient page-load session scan status, shown as a small lower-left box. */
  startupSessionScan: { address?: string } | null;
  /** Which external sources the startup auto-scan probes while the hidden sessions
   *  dialog runs, derived from the `clientViewAutoScanSessions` preference; `null`
   *  once the dialog is a normal (manual) hub, which always scans BOTH. */
  startupScanMode: ExternalSearchMode | null;
  /** Set when the startup auto-scan found session(s) whose type is NOT in the
   *  `clientViewSessionsFoundPopup` mask: instead of auto-opening we badge the
   *  Sessions button so the user can open the hub themselves. Cleared when the
   *  Sessions dialog becomes visible (manual open or auto-reveal). */
  sessionsFoundBadge: boolean;
  /** Whether the song's display instructions are overlaid on the song view
   *  (legacy chkInstructions wand toggle). */
  showInstructions: boolean;
  /** With instructions off: show the song's comments (its default instructions)
   *  as the full editor does, instead of none. The wand cycles
   *  off → comments → instructions → off (see {@link ClientViewStore.cycleInstructions}). */
  showSongComments: boolean;
  /** Whether highlight is shown in the song view (legacy chkHighlight.checked).
   *  States: off (false/false) → on (true/false) → control (true/true) → off. */
  highlightOn: boolean;
  /** Whether leader highlight control is active — tapping a song section pushes a
   *  highlight to the display/followers. Only true when highlightOn is also true.
   *  In App mode controlled locally; in Client mode requires server permission. */
  highlightControl: boolean;
  /** Whether a highlight-control permission request is in flight (Client mode).
   *  While true the lamp button shows a spinning gear, mirroring the legacy
   *  #highlight_loader shown during queryHighlightPermission. */
  highlightPending: boolean;
  /** Opacity (0..1) applied to the highlighted-line background. Adjustable via
   *  the highlight opacity dialog (long-press on the lamp). Default 1.0. */
  highlightOpacity: number;
  /** Whether the highlight opacity slider dialog is open. */
  highlightOpacityDialogOpen: boolean;
  /** Whether the instructions text editor dialog is open. */
  instructionsEditorOpen: boolean;
  /** Working text inside the open instructions editor. */
  instructionsEditorText: string;
  /** Whether the About dialog is open. */
  aboutOpen: boolean;
  /** The settings profiles dialog (More menu). */
  settingsProfilesOpen: boolean;
  /** The window that chooses a message or a Bible passage to project is shown. */
  messageDialogOpen: boolean;
  /** `Display.messageState` of the controlled projection; "" without message control. */
  messageState: string;
  /** The part of the message on show (`Display.messageView`), unless it is too long. */
  messageView: Display["messageView"];
  /** The save dialog of the working playlist (More → Save list), null while closed. */
  saveDialog: ClientViewSaveDialog | null;
  /** The animated-SVG name (images/<name>.svg) of the open confirmation dialog,
   *  or null when none is showing. Mirrors the legacy `confirm(anim)` popup whose
   *  body IS the animated SVG (e.g. "erase", "overwrite"). */
  confirmAnim: string | null;
  /** The open text confirmation (localization keys for its title and question),
   *  or null when none is showing. Separate from {@link confirmAnim}, whose body
   *  IS a legacy animated SVG and therefore cannot carry an arbitrary question. */
  confirmText: { titleKey: StringKey; messageKey: StringKey; confirmKey?: StringKey; danger?: boolean; values?: string[]; note?: string } | null;
  displaySettings: DisplaySettings;
  /** The shared light/dark preference (auto/light/dark), mirrored from the
   *  `pp-settings.theme` key the full view also owns. Not persisted in the
   *  client-view snapshot — it is re-read from the shared store on every init. */
  themeSetting: DarkMode;
  /** Effective dark flag derived from {@link themeSetting} + the OS pref. */
  isDark: boolean;
  /** Whether the app is currently in fullscreen (drives the toolbar icon swap). */
  isFullScreen: boolean;
  /** Whether the host can terminate the app (native shells only); gates the
   *  more-menu Exit item. */
  canExit: boolean;
  transpose: number;
  capo: number;
  /** Full-view "todo" status mirrored from the host (Direct embed only; empty on Rest). */
  syncStatus: SyncStatus;
  /** True when this entry is bound to one concrete projection session. */
  lockedToSession: boolean;
}

/**
 * The follower face (legacy `setLeader(false)`): a Client-mode view with no
 * effective display control. The song list / search / transpose / prev-next are
 * hidden and a single netdisplay button is shown instead. App mode is never a
 * follower; in Client mode this tracks the leader switch — off (or no granted
 * right) ⇒ follower, on ⇒ leader.
 */
export function isFollowerView(state: ClientViewState): boolean {
  return state.mode === "Client" && !state.capabilities.canControlDisplay;
}

/** The save dialog of the working playlist: where it saves and what is there. */
export interface ClientViewSaveDialog {
  target: PlaylistSaveTarget;
  /** The target's stored lists are still being read. */
  loading: boolean;
  /** Days that already have a list. */
  dates: Date[];
  /** Those of them whose list is public (it stays so when saved over). */
  publicDates: Date[];
  /** The personal lists; `name` is empty when an older client replaced it. */
  personal: { date: Date; name: string }[];
  /** The songs with a newer version than the list was made with (null while loading). */
  versions: PlaylistVersionRefresh | null;
  /** The stored list the working playlist came from. */
  source: PlaylistPlace | null;
}

export function clientModalOpen(state: ClientViewState): boolean {
  return (
    !!state.confirmText ||
    state.loginDialogOpen ||
    (state.sessionsDialogOpen && !state.sessionsDialogStartupHidden) ||
    state.instructionsEditorOpen ||
    state.aboutOpen ||
    state.settingsProfilesOpen ||
    state.messageDialogOpen ||
    !!state.saveDialog ||
    !!state.confirmAnim
  );
}

/** Every chord display is off (the NO_CHORDS chord-box mode), so chord transitions are not offered. */
export function chordsHidden(state: ClientViewState): boolean {
  return state.displaySettings.chordBoxType === "NO_CHORDS";
}

// ── mode-derived UI selectors ────────────────────────────────────────────────
// The UI layers gate affordances off these named intents rather than branching on
// `state.mode` directly, so the mode → intent mapping lives in exactly one place
// (mirroring the ClientApi contract note: "the UI branches on capabilities, not on
// mode"). Pure functions of the snapshot, like {@link isFollowerView}.

/** App mode is the only context with a sessions hub (discover / attach / host); a
 *  Client is a fixed-source follower, so the hub is never offered there. */
export function canUseSessions(state: ClientViewState): boolean {
  return state.mode === "App" && !state.lockedToSession;
}

/** An App that is currently following a remote cloud or local PPD session —
 *  temporarily a follower (legacy ppdWatchMode), unlike the permanent Client. */
export function isAppWatching(state: ClientViewState): boolean {
  return state.mode === "App" && state.network.status === "watching";
}

/** An App with an active follow target, including connecting/error/offline states
 *  where it is not currently receiving display frames. */
function isAppFollowingSession(state: ClientViewState): boolean {
  // Fixed-source Client mode is deliberately excluded: it begins following at
  // boot and has no independent pre-follow local playlist to restore.
  return state.mode === "App" && state.network.transport != null && state.network.status !== "leading";
}

/** The view is mirroring someone else's display — a Client follower/locked
 *  session without control, OR an App that chose to watch a session. Drives the
 *  view-only toolbar / song view (no navigation, transpose or song browser).
 *  A host-served Client may still be locked to one session while leader mode
 *  grants display control; in that case the session stays fixed, but display and
 *  playlist handling are enabled through the capability model. */
export function isViewingRemoteDisplay(state: ClientViewState): boolean {
  const appIsReadOnlyWatcher = isAppWatching(state) && !(state.capabilities.leaderModeAvailable && state.capabilities.canControlDisplay);
  return isFollowerView(state) || appIsReadOnlyWatcher || (state.lockedToSession && !state.capabilities.canControlDisplay);
}

/** The toolbar network indicator is meaningful for a host-served Client (a
 *  persistent server link to report), an App following a session, or an App with
 *  downstream clients. A disconnected follower deliberately retains its target
 *  so the offline indicator remains available as an explicit reconnect action.
 *  Merely hosting PPD without a connected client is not a follow connection. */
export function showsNetworkIndicator(state: ClientViewState): boolean {
  return state.lockedToSession || state.mode !== "App" || isAppFollowingSession(state) || state.hasConnectedClients;
}

/** Offer the highlight lamp to anyone who can control the display, plus a Client
 *  follower (who can REQUEST highlight permission from the leader). */
export function canUseHighlightLamp(state: ClientViewState): boolean {
  return state.capabilities.canControlDisplay || state.mode === "Client" || isAppWatching(state);
}

/** True when the startup auto-scan found a background session that did not match
 *  the `clientViewSessionsFoundPopup` mask, so the Sessions button (and the
 *  options / more buttons it lives behind) carry an attention dot. */
export function hasBackgroundSessionsFound(state: ClientViewState): boolean {
  return state.sessionsFoundBadge;
}

/** The single colour for the aggregate attention dot on the buttons the todos hide
 *  behind (options / more / the blind's grip): a found background session (the
 *  Sessions item) and, when this view can switch to the full view (`fullView`),
 *  everything the user can only finish there (sync, song review, app update). A
 *  found session is not a sync state at all, so it takes the catch-all red like
 *  every other non-sync todo. Nothing behind the buttons to act on: no dot. */
export function clientViewTodoBadge(state: ClientViewState, fullView: boolean): TodoBadgeKind | null {
  if (canUseSessions(state) && hasBackgroundSessionsFound(state)) return "other";
  return fullView ? todoBadgeKind(state.syncStatus) : null;
}

const SEARCH_DEBOUNCE_MS = 250;

function initialState(): ClientViewState {
  const initialTheme = readThemeSetting();
  return {
    mode: "App",
    ready: false,
    display: getEmptyDisplay(),
    transitionDialog: null,
    transitionMinimized: false,
    transitionMiniOpacity: normalizeChordTransitionSettings(readPersistedSettings().clientViewChordTransitions).miniOpacity / 100,
    incomingTransition: null,
    songs: [],
    searchText: "",
    playlistFilterText: "",
    searchResults: [],
    searching: false,
    playlistSearchResults: [],
    playlistSearching: false,
    playlist: [],
    network: { status: "startup" },
    hasConnectedClients: false,
    authed: false,
    leader: null,
    capabilities: { ...NO_CAPABILITIES },
    leaderMode: false,
    sessions: [],
    optionsOpen: false,
    optionsStrip: false,
    songViewContext: readSongViewContext(),
    hotkeySongId: null,
    hotkeyRowIndex: null,
    archiveIndex: null,
    hotkeyActiveControl: null,
    listMode: "database",
    navigationMode: "database",
    leaderProfiles: [],
    leaderProfilesLoading: false,
    leaderProfilesRefreshing: false,
    listVersionsRevision: 0,
    selectedLeaderId: null,
    selectedPlaylistLabel: null,
    leaderFilterText: "",
    zoomDialogOpen: false,
    loginDialogOpen: false,
    sessionsDialogOpen: false,
    sessionsDialogStartupHidden: false,
    startupSessionScan: null,
    startupScanMode: null,
    sessionsFoundBadge: false,
    showInstructions: false,
    showSongComments: false,
    highlightOn: false,
    highlightControl: false,
    highlightPending: false,
    highlightOpacity: 1.0,
    highlightOpacityDialogOpen: false,
    instructionsEditorOpen: false,
    instructionsEditorText: "",
    aboutOpen: false,
    settingsProfilesOpen: false,
    messageDialogOpen: false,
    messageState: "",
    messageView: undefined,
    saveDialog: null,
    confirmAnim: null,
    confirmText: null,
    displaySettings: { ...defaultDisplaySettings },
    themeSetting: initialTheme,
    isDark: computeIsDark(initialTheme),
    isFullScreen: false,
    canExit: false,
    transpose: 0,
    capo: 0,
    syncStatus: EMPTY_SYNC_STATUS,
    lockedToSession: false,
  };
}

export class ClientViewStore {
  private state: ClientViewState = initialState();
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribes: Unsubscribe[] = [];
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private searchSeq = 0;
  private playlistSearchTimer: ReturnType<typeof setTimeout> | undefined;
  private playlistSearchSeq = 0;
  private leaderSelectionRevision = 0;
  /** Leader-profile loads can overlap (pull-to-refresh, a stored-list change):
   *  an older answer arriving late must not replace a newer applied one. */
  private leaderProfilesRequestSeq = 0;
  private leaderProfilesAppliedSeq = 0;
  /** Mirror refreshes in flight (pull-to-refresh may overlap the mode switch). */
  private leaderRefreshesInFlight = 0;
  private disposed = false;
  private lifecycleToken = 0;
  private profileStateRevision = 0;
  /** Bumped by every song selection; see {@link loadLocalEntry}. */
  private songSelectionRevision = 0;
  private lastSongHighlight: SongHighlight | undefined;
  private transitionRevision = 0;
  private transitionPending = false;
  private transitionSaving = false;
  private awaitingFollowDisplay = false;
  private transitionSource: Display | undefined;
  /** Where "open full editor" navigates; captured from init config. */
  private fullEditorUrl = "index.html";
  /** Whether the viewport uses the wide two-pane client layout. In that layout
   *  the options panel is a side-by-side split (not an overlay covering the
   *  song), so song picks keep it open. */
  private widePane = isWidePaneViewport();
  /** Debounce timer + dedupe cache + gate for UI-state persistence. Saving stays
   *  OFF until init's restore/seed completes (persistenceReady), so none of the
   *  startup `set()` churn overwrites the snapshot being restored. */
  private persistTimer: ReturnType<typeof setTimeout> | undefined;
  private listVersionsTimer: ReturnType<typeof setTimeout> | undefined;
  /** The rows the last list version refresh asked about, per leader. */
  private listVersionsAsked = "";
  private lastPersistedJson = "";
  private persistenceReady = false;
  /** False until init has applied its startup selection (saved or explicit).
   *  Only then may a playlist notification fall back to projecting the first
   *  row of a list with nothing displayed. */
  private startupSelectionSettled = false;
  /** The startup fallback loaded the first database song because the playlist
   *  looked empty. While no other selection was made since `revision`, a
   *  playlist the host publishes a moment later replaces it with its first row,
   *  and a song the host restores onto its display is followed again (in the
   *  navigation mode the view had before). */
  private provisionalStartupSong: { revision: number; navigationMode: NavigationMode } | null = null;
  /** Saved local song waiting for the served-client capability response. */
  private pendingLocalRestore: NavEntry | null = null;
  private restoringPendingLocalSong: NavEntry | null = null;
  /** Resolver for the in-flight {@link confirm} promise (legacy `confirm()`); the
   *  dialog state lives in `confirmAnim`, the resolver is kept off-snapshot. */
  private confirmResolver: ((ok: boolean) => void) | null = null;

  /** Resolver for the in-flight {@link confirmMessage} promise; see above. */
  private confirmTextResolver: ((ok: boolean) => void) | null = null;

  /** Snapshot key of the adapter's data world (see {@link persistKeyForScope}). */
  private readonly persistKey: string;

  constructor(private readonly api: ClientApi) {
    this.persistKey = persistKeyForScope(api.storageScope);
  }

  // ── useSyncExternalStore bindings (stable identities) ────────────────────────

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ClientViewState => this.state;

  private set(patch: Partial<ClientViewState>): void {
    const previous = this.state;
    this.state = { ...this.state, ...patch };
    if (patch.display) this.trackSongTransition(previous);
    if (
      previous.selectedLeaderId !== this.state.selectedLeaderId ||
      previous.selectedPlaylistLabel !== this.state.selectedPlaylistLabel ||
      previous.leaderProfiles !== this.state.leaderProfiles ||
      previous.playlist !== this.state.playlist ||
      previous.leader !== this.state.leader ||
      previous.capabilities !== this.state.capabilities
    ) {
      this.scheduleListVersionsRefresh();
    }
    const dialog = this.state.transitionDialog;
    if (dialog && (clientModalOpen(this.state) || chordsHidden(this.state) || (dialog.saved && this.state.showInstructions))) {
      this.state = { ...this.state, transitionDialog: null };
    }
    for (const listener of [...this.listeners]) listener();
    this.schedulePersist();
  }

  // ── lifecycle ────────────────────────────────────────────────────────────────

  async init(config: ClientConfig): Promise<void> {
    const token = ++this.lifecycleToken;
    this.disposed = false;
    this.persistenceReady = false;
    this.startupSelectionSettled = false;
    this.lastSongHighlight = undefined;
    this.transitionSource = undefined;
    this.transitionPending = false;
    this.awaitingFollowDisplay = false;
    this.transitionRevision++;
    this.set({ transitionDialog: null, incomingTransition: null });
    this.provisionalStartupSong = null;
    this.lastPersistedJson = "";
    this.pendingLocalRestore = null;
    if (config.fullEditorUrl) this.fullEditorUrl = config.fullEditorUrl;
    this.wire();
    await this.api.init(config);
    if (!this.isLifecycleActive(token)) return;
    // The host owns authentication for the embedded view and keeps it current
    // through subscribeAuth. Restoring again on a UI switch can clear a live
    // session when verification fails (for example, while offline).
    if (config.entryMode !== "embedded") {
      await this.api.auth.restoreSession().catch(() => undefined);
      if (!this.isLifecycleActive(token)) return;
    }
    // Read any persisted UI snapshot up front so both applyPersisted (below) and
    // the wide-pane auto-open (further down) can branch on it.
    const persisted = this.loadPersisted();
    // Seed from the backend's current state so an already-projected song and the
    // working playlist show immediately (subscribeDisplay only fires on changes).
    const display = this.api.display.getCurrent();
    this.set({
      mode: this.api.mode,
      ready: true,
      authed: this.api.auth.isAuthed(),
      leader: this.api.auth.currentLeader(),
      capabilities: this.api.getCapabilities(),
      messageState: this.api.message.getState(),
      messageView: this.api.message.getView(),
      display,
      transpose: display.transpose,
      capo: display.capo ?? 0,
      playlist: this.api.playlist.getPlaylist(),
      isFullScreen: this.api.device.isFullScreen(),
      canExit: typeof this.api.device.exit === "function",
      lockedToSession: !!config.lockedToSession,
    });
    // Overlay the persisted UI snapshot on top of the backend seed. Explicit
    // entry targets (URL song/list, embedded playlist mode) are applied below so
    // they win over whatever the previous client-view session persisted.
    this.applyPersisted(persisted, config);
    // The profile can be switched or synchronized while this view is closed.
    // Unstamped snapshots are the fallback for installations predating profiles.
    const profileState = readActiveSettingsProfileExtra(SETTINGS_PROFILE_PARTICIPANT);
    if (profileState !== undefined || persisted?.settingsProfileId) this.applyProfileState(profileState);
    this.unsubscribes.push(
      registerSettingsProfileParticipant(SETTINGS_PROFILE_PARTICIPANT, {
        capture: () => this.captureProfileState(),
        apply: (value) => this.applyProfileState(value, true),
      })
    );
    // App mode (desktop embed): bind the database filter box to the host's
    // LeftPanel filter. The playlist filter stays local and starts empty.
    const hostFilter = this.api.song.hostFilter;
    if (hostFilter) {
      const seed = hostFilter.get();
      if (seed !== this.state.searchText) this.setSearchText(seed);
      this.unsubscribes.push(
        hostFilter.subscribe((text) => {
          if (text !== this.state.searchText) this.setSearchText(text);
        })
      );
    }

    // Re-apply the restored leader-mode choice before deciding whether a locally
    // viewed song may be restored. Served clients start with leader mode off, so
    // their initial capability snapshot cannot yet tell us that local database /
    // filter navigation is permitted.
    this.api.setLeaderMode(this.state.leaderMode);
    this.adoptHighlightControl();

    const hasInitialTarget = !!config.initialPlaylistId || !!config.initialSongId;
    try {
      let restoredSelection = false;
      if (config.entryMode === "embedded" && !config.restorePersistedViewOnEntry && !hasInitialTarget) {
        restoredSelection = await this.applyEmbeddedHostSelection();
        if (!restoredSelection) this.setListMode("playlist");
      } else if (!hasInitialTarget) {
        restoredSelection = await this.restorePersistedLocalSong(persisted, config);
        // Preserve the established fresh-Client startup fallback without
        // overwriting a mode that was actually saved before a page reload.
        if (
          shouldUseClientPlaylistFallback({
            apiMode: this.api.mode,
            hasInitialTarget,
            embedded: config.entryMode === "embedded" && !config.restorePersistedViewOnEntry,
            hasPersistedNavigation: hasPersistedViewMode(persisted?.navigationMode, persisted?.listMode),
          })
        ) {
          this.setNavigationMode("playlist");
        }
      }

      // A superseded init (disposed or re-initialized meanwhile) selects nothing.
      if (!this.isLifecycleActive(token)) return;
      if (config.initialPlaylistId) {
        await this.openInitialPlaylist(config).catch(() => undefined);
      } else if (config.initialSongId) {
        await this.selectDatabaseSong(config.initialSongId).catch(() => undefined);
      }
      if (!this.isLifecycleActive(token)) return;
      if (!hasInitialTarget && !config.follow && !restoredSelection) await this.selectStartupFallback();
    } finally {
      // Also after a failed startup selection: later playlists still get their fallback.
      if (this.isLifecycleActive(token)) this.startupSelectionSettled = true;
    }
    // Everything below registers listeners: a store disposed meanwhile must not.
    if (!this.isLifecycleActive(token)) return;

    void this.loadSongs();
    // A restored leaderlists mode needs its profiles fetched (applyPersisted sets
    // the mode directly, bypassing setListMode's lazy load).
    if (this.state.listMode === "leaderlists") void this.loadLeaderPlaylists();

    // Highlight defaults OFF and is only ever turned on by the user (or by a
    // restored snapshot above) — never auto-enabled from a server grant. When a
    // restored snapshot DID hold highlight control, Client mode requires the
    // leader switch to be on: with it off the restored control drops to a plain
    // visible highlight; with it on, re-confirm the leader still grants control
    // (verifyOnly → no prompt) and relinquish it if not. A follower that may
    // control the display holds control by right (as a lamp click would give it).
    if (this.api.mode === "Client" && this.state.highlightControl && !this.state.capabilities.canControlDisplay) {
      if (!this.state.leaderMode) {
        this.set({ highlightControl: false });
      } else {
        const isCurrent = this.highlightProfileGuard();
        const dropUnlessByRight = () => {
          if (isCurrent() && !this.state.capabilities.canControlDisplay) this.set({ highlightControl: false });
        };
        void this.api.auth
          .requestHighlightPermission(true)
          .then((granted) => {
            if (!granted) dropUnlessByRight();
          })
          .catch(dropUnlessByRight);
      }
    }

    // "auto" theme follows the OS preference; recompute when it flips.
    const mql = typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined;
    if (mql) {
      const onChange = () => this.syncTheme();
      mql.addEventListener("change", onChange);
      this.unsubscribes.push(() => mql.removeEventListener("change", onChange));
    }
    // The light/dark preference is SHARED with the full view via the
    // `pp-settings.theme` key: re-read it when the full view changes the theme
    // (same tab → `pp-settings-changed` / `pp-theme-changed`) or another tab does
    // (`storage`), so the two views never diverge.
    if (typeof window !== "undefined") {
      const onThemeChange = () => this.syncTheme();
      const onSongViewSplitChanged = () => this.syncSongViewContext();
      const onTransitionSettingsChanged = () => {
        const settings = normalizeChordTransitionSettings(readPersistedSettings().clientViewChordTransitions);
        if (!settings.enabled) this.dismissChordTransition();
        const transitionMiniOpacity = settings.miniOpacity / 100;
        if (transitionMiniOpacity !== this.state.transitionMiniOpacity) this.set({ transitionMiniOpacity });
      };
      let languageFilter = JSON.stringify(readSongLanguageSettings().songLanguageFilter);
      const onSongLanguagesChanged = () => {
        if (this.api.storageScope !== "local") return;
        const next = JSON.stringify(readSongLanguageSettings().songLanguageFilter);
        if (next === languageFilter) return;
        languageFilter = next;
        void this.loadSongs();
        void this.runSearch(this.state.searchText);
      };
      window.addEventListener("pp-settings-changed", onThemeChange);
      window.addEventListener("pp-settings-changed", onSongViewSplitChanged);
      window.addEventListener("storage", onSongViewSplitChanged);
      window.addEventListener("pp-settings-changed", onTransitionSettingsChanged);
      window.addEventListener("storage", onTransitionSettingsChanged);
      window.addEventListener("pp-settings-changed", onSongLanguagesChanged);
      window.addEventListener("storage", onSongLanguagesChanged);
      window.addEventListener("pp-theme-changed", onThemeChange);
      window.addEventListener("storage", onThemeChange);
      this.unsubscribes.push(() => {
        window.removeEventListener("pp-settings-changed", onThemeChange);
        window.removeEventListener("pp-settings-changed", onSongViewSplitChanged);
        window.removeEventListener("storage", onSongViewSplitChanged);
        window.removeEventListener("pp-settings-changed", onTransitionSettingsChanged);
        window.removeEventListener("storage", onTransitionSettingsChanged);
        window.removeEventListener("pp-settings-changed", onSongLanguagesChanged);
        window.removeEventListener("storage", onSongLanguagesChanged);
        window.removeEventListener("pp-theme-changed", onThemeChange);
        window.removeEventListener("storage", onThemeChange);
      });
    }
    // Track the shared paging/pane breakpoint so selection closes only the
    // overlay layout and first load can auto-open the split panel.
    if (typeof window !== "undefined") {
      this.widePane = isWidePaneViewport();
      let lastWidth = window.innerWidth;
      const onViewportChange = () => {
        const wasWide = this.widePane;
        const previousWidth = lastWidth;
        const widthChanged = window.innerWidth !== lastWidth;
        lastWidth = window.innerWidth;
        this.widePane = isWidePaneViewport();
        // The view sets follow the orientation, but not a soft keyboard (it shrinks only the height).
        const orientation = nextOrientation(
          this.state.songViewContext.landscape ? "landscape" : "portrait",
          previousWidth,
          window.innerWidth,
          window.innerHeight,
          softKeyboardLikely()
        );
        const landscape = orientation === "landscape";
        if (landscape !== this.state.songViewContext.landscape) this.set({ songViewContext: { ...this.state.songViewContext, landscape } });
        // Turning from the side-by-side layout to portrait would leave the panel
        // covering the whole song: close it unless the user wants it kept. Only a
        // rotation or a narrower window counts: a soft keyboard changes the height
        // alone (a portrait tablet typing in the search looks wide until it closes).
        if (
          wasWide &&
          !this.widePane &&
          widthChanged &&
          this.state.optionsOpen &&
          readPersistedSettings().clientViewCloseOptionsOnPortrait !== false
        ) {
          this.toggleOptions(false);
        }
      };
      window.addEventListener("resize", onViewportChange);
      window.addEventListener("orientationchange", onViewportChange);
      this.unsubscribes.push(() => {
        window.removeEventListener("resize", onViewportChange);
        window.removeEventListener("orientationchange", onViewportChange);
      });
    }
    // On first load in wide-pane layout the options panel is a side-by-side split that
    // doesn't cover the song, so open it automatically (it stays closed in
    // paging layout, where it would overlay the song). Once the user has a persisted
    // optionsOpen preference, that wins — we don't force it back open.
    const openOptionsForEmbeddedEntry = config.entryMode === "embedded" && config.openOptionsOnWideEmbeddedEntry;
    if (config.entryMode === "embedded" && !config.restorePersistedViewOnEntry && !this.widePane) {
      this.set({ optionsOpen: false });
    } else if (this.widePane && (openOptionsForEmbeddedEntry || persisted?.optionsOpen === undefined)) {
      this.set({ optionsOpen: true });
    }
    // Keep the fullscreen flag in sync when the user exits via Esc / the browser
    // chrome (no event fires on native hosts; toggleFullScreen updates it there).
    if (typeof document !== "undefined") {
      const onFsChange = () => this.set({ isFullScreen: this.api.device.isFullScreen() });
      document.addEventListener("fullscreenchange", onFsChange);
      this.unsubscribes.push(() => document.removeEventListener("fullscreenchange", onFsChange));
    }
    this.syncTheme();

    // The restore/seed is complete: start persisting from here so no startup
    // `set()` writes over the restored snapshot. Seed lastPersistedJson with the
    // current snapshot so only genuine post-init changes trigger the first write.
    this.lastPersistedJson = JSON.stringify(this.snapshotForPersist());
    this.persistenceReady = true;
    // A reload (F5 / Ctrl+R) can skip React unmount → dispose, so flush the latest
    // snapshot synchronously on unload too (pagehide covers mobile/bfcache).
    if (typeof window !== "undefined") {
      const onUnload = () => this.persistNow();
      window.addEventListener("beforeunload", onUnload);
      window.addEventListener("pagehide", onUnload);
      this.unsubscribes.push(() => {
        window.removeEventListener("beforeunload", onUnload);
        window.removeEventListener("pagehide", onUnload);
      });
    }
    this.openStartupSessionsDialog(token);
  }

  dispose(): void {
    // Idempotent: the embedded ClientViewApp and the provider may both clean up.
    if (this.disposed) return;
    this.lifecycleToken++;
    this.transitionRevision++;
    // Reject any in-flight confirmation so its awaiter doesn't hang on teardown.
    this.confirmResolver?.(false);
    this.confirmResolver = null;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    if (this.listVersionsTimer) clearTimeout(this.listVersionsTimer);
    this.persistNow(); // flush any pending change before tearing down
    this.pendingLocalRestore = null;
    this.disposed = true;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (this.playlistSearchTimer) clearTimeout(this.playlistSearchTimer);
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes.length = 0;
    this.api.dispose();
  }

  private isLifecycleActive(token: number): boolean {
    return !this.disposed && token === this.lifecycleToken;
  }

  // ── UI-state persistence ───────────────────────────────────────────────────────

  /** The persistable projection of the current state (see {@link PersistedClientViewState}). */
  private snapshotForPersist(): PersistedClientViewState {
    const s = this.state;
    return {
      version: PERSIST_VERSION,
      displaySettings: s.displaySettings,
      optionsOpen: s.optionsOpen,
      listMode: s.listMode,
      navigationMode: s.navigationMode,
      showInstructions: s.showInstructions,
      showSongComments: s.showSongComments,
      highlightOn: s.highlightOn,
      highlightControl: s.highlightControl,
      highlightOpacity: s.highlightOpacity,
      searchText: s.searchText,
      playlistFilterText: s.playlistFilterText,
      selectedLeaderId: s.selectedLeaderId,
      selectedPlaylistLabel: s.selectedPlaylistLabel,
      leaderFilterText: s.leaderFilterText,
      transpose: this.pendingLocalRestore?.transpose ?? s.transpose,
      capo: this.pendingLocalRestore?.capo ?? s.capo,
      leaderMode: s.leaderMode,
      songId: this.pendingLocalRestore?.songId ?? s.display.songId ?? "",
      settingsProfileId: readActiveSettingsProfileId(),
    };
  }

  // ── settings profiles ─────────────────────────────────────────────────────────

  private captureProfileState(): ClientViewProfileState {
    const s = this.state;
    return {
      displaySettings: s.displaySettings,
      showInstructions: s.showInstructions,
      showSongComments: s.showSongComments,
      highlightOpacity: s.highlightOpacity,
      leaderMode: s.leaderMode,
      highlightOn: s.highlightOn,
      highlightControl: s.highlightControl,
    };
  }

  /**
   * Applies a settings profile's client view state; anything missing gets its default.
   * `live`: a profile switch while the client view runs (init re-applies the leader
   * mode and re-verifies a restored highlight control itself).
   */
  private applyProfileState(value: unknown, live = false): void {
    this.profileStateRevision++;
    const stored = (value && typeof value === "object" ? value : {}) as Partial<ClientViewProfileState>;
    const leaderMode = typeof stored.leaderMode === "boolean" ? stored.leaderMode : false;
    const highlightOn = typeof stored.highlightOn === "boolean" ? stored.highlightOn : false;
    // Control implies a visible highlight.
    const wantsControl = highlightOn && stored.highlightControl === true;
    // In Client mode control needs the leader switch and the leader's grant: keep it
    // only when a silent verify (never a prompt) confirms the grant, as at startup.
    const verifyControl = live && wantsControl && this.api.mode === "Client";
    this.set({
      leaderMode,
      highlightOn,
      highlightControl: wantsControl && !verifyControl,
      highlightPending: false,
      displaySettings:
        stored.displaySettings && typeof stored.displaySettings === "object"
          ? restoreDisplaySettings(stored.displaySettings)
          : { ...defaultDisplaySettings },
      showInstructions: typeof stored.showInstructions === "boolean" ? stored.showInstructions : false,
      showSongComments: typeof stored.showSongComments === "boolean" ? stored.showSongComments : false,
      highlightOpacity: typeof stored.highlightOpacity === "number" ? Math.max(0, Math.min(1, stored.highlightOpacity)) : 1,
    });
    if (!live) return;
    this.api.setLeaderMode(leaderMode);
    this.adoptHighlightControl();
    if (verifyControl && leaderMode && !this.state.highlightControl) {
      const isCurrent = this.highlightProfileGuard();
      void this.api.auth
        .requestHighlightPermission(true)
        .then((granted) => {
          if (isCurrent() && granted && this.state.highlightOn && this.state.leaderMode) this.set({ highlightControl: true });
        })
        .catch(() => undefined);
    }
  }

  /** Read the persisted snapshot, dropping anything from an incompatible version. */
  private loadPersisted(): PersistedClientViewState | undefined {
    try {
      const raw = this.api.device.getPreference(this.persistKey);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as Partial<PersistedClientViewState> | null;
      if (!parsed || typeof parsed !== "object" || parsed.version !== PERSIST_VERSION) return undefined;
      return parsed as PersistedClientViewState;
    } catch {
      return undefined;
    }
  }

  /** Overlay a restored snapshot onto the freshly-seeded state. Pure UI/display
   *  preferences are always applied; permission-sensitive (highlight control) and
   *  backend-owned (current song) fields are applied only where it is safe. */
  private applyPersisted(persisted: PersistedClientViewState | undefined, config: ClientConfig): void {
    if (!persisted) return;
    const patch: Partial<ClientViewState> = {};
    if (persisted.displaySettings && typeof persisted.displaySettings === "object") {
      patch.displaySettings = restoreDisplaySettings(persisted.displaySettings);
    }
    if (typeof persisted.optionsOpen === "boolean") patch.optionsOpen = persisted.optionsOpen;
    if (typeof persisted.leaderMode === "boolean") patch.leaderMode = persisted.leaderMode;
    if (persisted.listMode && LIST_MODES.includes(persisted.listMode)) patch.listMode = persisted.listMode;
    if (
      persisted.navigationMode === "database" ||
      persisted.navigationMode === "playlist" ||
      persisted.navigationMode === "filter" ||
      persisted.navigationMode === "archive"
    ) {
      patch.navigationMode = persisted.navigationMode;
    }
    if (typeof persisted.showInstructions === "boolean") patch.showInstructions = persisted.showInstructions;
    if (typeof persisted.showSongComments === "boolean") patch.showSongComments = persisted.showSongComments;
    if (typeof persisted.highlightOpacity === "number") patch.highlightOpacity = persisted.highlightOpacity;
    // Highlight visibility is a pure local display preference — restore it in
    // every mode. Control implies a visible highlight (keep the invariant). In
    // Client mode control is permission-sensitive, so a restored `highlightControl`
    // is re-verified against the leader's grant by init's probe below.
    if (typeof persisted.highlightOn === "boolean") patch.highlightOn = persisted.highlightOn;
    if (typeof persisted.highlightControl === "boolean") {
      patch.highlightControl = persisted.highlightControl && (patch.highlightOn ?? this.state.highlightOn);
    }
    // A fresh embedded entry is a full-view → client-view switch, so the host
    // owns startup. When the renderer reloads with client-view already active,
    // the persisted client snapshot owns startup just like standalone mode.
    const restoreClientSnapshot = config.entryMode !== "embedded" || !!config.restorePersistedViewOnEntry;
    if (restoreClientSnapshot) {
      if (typeof persisted.playlistFilterText === "string") patch.playlistFilterText = persisted.playlistFilterText;
      if (typeof persisted.selectedLeaderId === "string" || persisted.selectedLeaderId === null) {
        patch.selectedLeaderId = persisted.selectedLeaderId;
      }
      if (typeof persisted.selectedPlaylistLabel === "string" || persisted.selectedPlaylistLabel === null) {
        patch.selectedPlaylistLabel = persisted.selectedPlaylistLabel;
      }
      if (typeof persisted.leaderFilterText === "string") patch.leaderFilterText = persisted.leaderFilterText;
    }
    this.set(patch);

    // Restore the search box and re-run the search so results reappear. Skipped
    // when the adapter binds the filter to a host LeftPanel (desktop embed): there
    // the host filter is the source of truth and is seeded separately in init.
    if (restoreClientSnapshot && typeof persisted.searchText === "string" && persisted.searchText.trim()) {
      this.setSearchText(persisted.searchText);
    }
    if (restoreClientSnapshot && persisted.playlistFilterText?.trim()) {
      this.schedulePlaylistSearch(persisted.playlistFilterText);
    }
  }

  /** Restore a locally browsed song after capabilities have absorbed the saved
   *  leader-mode choice. Playlist navigation remains backend-owned, explicit URL
   *  targets win, and embedded mode restores from its live host UI instead. */
  private async restorePersistedLocalSong(persisted: PersistedClientViewState | undefined, config: ClientConfig): Promise<boolean> {
    const restoreContext = {
      songId: persisted?.songId,
      navigationMode: persisted?.navigationMode,
      hasInitialTarget: !!config.initialSongId || !!config.initialPlaylistId,
      embedded: config.entryMode === "embedded" && !config.restorePersistedViewOnEntry,
      // Validate the snapshot independently of capability timing. The actual
      // restore below waits until canControlDisplay becomes true.
      canControlDisplay: true,
    };
    if (!canRestoreLocalSong(restoreContext)) return false;
    this.pendingLocalRestore = {
      songId: restoreContext.songId,
      transpose: persisted?.transpose ?? 0,
      capo: persisted?.capo,
    };
    return this.tryRestorePendingLocalSong();
  }

  private async tryRestorePendingLocalSong(): Promise<boolean> {
    const entry = this.pendingLocalRestore;
    if (!entry || this.restoringPendingLocalSong === entry || !this.state.capabilities.canControlDisplay) return false;
    this.restoringPendingLocalSong = entry;
    try {
      const data = await this.api.song.getSongData(entry.songId);
      if (
        this.disposed ||
        this.pendingLocalRestore !== entry ||
        !this.state.capabilities.canControlDisplay ||
        this.state.navigationMode === "playlist"
      ) {
        return false;
      }
      this.applyLoadedLocalEntry(entry, data, false);
      this.pendingLocalRestore = null;
      return true;
    } catch {
      return false;
    } finally {
      if (this.restoringPendingLocalSong === entry) this.restoringPendingLocalSong = null;
    }
  }

  /** Debounced persist (no-op until init has finished restoring/seeding). */
  private schedulePersist(): void {
    if (!this.persistenceReady || this.disposed) return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this.persistNow(), PERSIST_DEBOUNCE_MS);
  }

  /** Write the snapshot now, skipping the write when nothing persistable changed. */
  private persistNow(): void {
    if (!this.persistenceReady) return;
    try {
      const json = JSON.stringify(this.snapshotForPersist());
      if (json === this.lastPersistedJson) return;
      this.lastPersistedJson = json;
      this.api.device.setPreference(this.persistKey, json);
      recordSettingsProfileExtra(SETTINGS_PROFILE_PARTICIPANT, this.captureProfileState());
    } catch {
      /* storage may be unavailable (private mode / quota) — non-fatal */
    }
  }

  private wire(): void {
    this.unsubscribes.push(
      this.api.display.subscribeDisplay((display) => {
        const provisional = this.provisionalStartupSong;
        if (display.songId && provisional && this.isProvisionalStartupSong()) {
          // The host restored its own song after the startup fallback: follow it.
          this.provisionalStartupSong = null;
          this.setNavigationMode(provisional.navigationMode);
        }
        if (!this.shouldAcceptDisplayUpdate(display)) return;
        // Capo is a per-client local preference: keep the user's chosen capo
        // across leader / display_query updates so a follower can hold its own
        // capo. A different song or playlist row carries its own capo.
        // Transpose still follows the incoming value — it is a
        // leader-shared setting and the transpose control is hidden for followers.
        const previous = this.state.display;
        const entryChanged =
          display.songId !== previous.songId || (display.playlistIndex != null && display.playlistIndex !== previous.playlistIndex);
        const capo = entryChanged ? (display.capo ?? 0) : this.state.capo;
        const viewed = entryChanged ? display : { ...display, capo };
        const localInstructions = this.localTransitionInstructions(display.songId);
        this.set({
          display: localInstructions == null ? viewed : { ...viewed, instructions: localInstructions },
          transpose: display.transpose ?? 0,
          capo,
        });
      }),
      this.api.session.subscribeNetworkState((network) => {
        if (network.status === "startup" && network.transport) {
          this.awaitingFollowDisplay = true;
          this.lastSongHighlight = undefined;
          this.dismissChordTransition();
        } else if (!network.transport) this.awaitingFollowDisplay = false;
        this.set({ network });
      }),
      this.api.session.subscribeConnectedClients((hasConnectedClients) => this.set({ hasConnectedClients })),
      // This port is the LOCAL discovery channel; replacing the whole list here would
      // drop the cloud rows, which refresh on their own (slower) schedule.
      this.api.session.subscribeSessions((sessions) => this.setSessionGroup(sessions, "local")),
      this.api.auth.subscribeAuth((authed) => this.set({ authed, leader: this.api.auth.currentLeader() })),
      this.api.subscribeCapabilities((capabilities) => {
        const couldControl = this.state.capabilities.canControlDisplay;
        this.set({ capabilities });
        if (capabilities.canControlDisplay) {
          // Gaining the right (leader mode switched on, or granted by the backend)
          // must not leave a visible highlight without control.
          if (!couldControl) this.adoptHighlightControl();
          void this.tryRestorePendingLocalSong();
        } else if (couldControl) {
          this.recheckHighlightControlAfterLosingRight();
        }
      }),
      this.api.playlist.subscribePlaylist((playlist) => {
        if (!continuesPlaylist(this.state.playlist, playlist)) this.workingListSource = null;
        this.set({ playlist });
        if (this.state.playlistFilterText.trim()) this.schedulePlaylistSearch(this.state.playlistFilterText, playlist);
        // Init chooses a fallback only after applying the saved selection. A
        // startup playlist notification must not project its first row earlier.
        if (!this.startupSelectionSettled) return;
        if (this.state.navigationMode === "playlist") void this.selectFirstPlaylistEntryIfNothingDisplayed(playlist);
        else if (playlist.length && this.isProvisionalStartupSong()) void this.replaceProvisionalStartupSong(playlist);
      }),
      this.api.song.subscribeSongList((songs) => this.set({ songs })),
      this.api.message.subscribeState((messageState) => this.set({ messageState, messageView: this.api.message.getView() })),
      this.api.song.listVersions?.subscribe(() => this.set({ listVersionsRevision: this.state.listVersionsRevision + 1 })) ?? (() => undefined)
    );

    // Mirror the host's full-view todo status (Direct embed only; Rest leaves the
    // optional port methods undefined, so this simply never subscribes there).
    if (this.api.subscribeSyncStatus) {
      this.unsubscribes.push(this.api.subscribeSyncStatus((syncStatus) => this.set({ syncStatus })));
    }
  }

  private shouldAcceptDisplayUpdate(display: Display): boolean {
    // A follower/watch-mode view always mirrors the remote display. A controller
    // browsing a database/filter/archive song locally must keep that song even
    // when a REST follow loop echoes the currently projected playlist song.
    return shouldAcceptDisplayUpdate({
      viewingRemoteDisplay: isViewingRemoteDisplay(this.state),
      navigationMode: this.state.navigationMode,
      viewedSongId: this.state.display.songId,
      incomingSongId: display.songId,
    });
  }

  private async loadSongs(): Promise<void> {
    try {
      const songs = await this.api.song.listAllSongs();
      this.set({ songs });
    } catch {
      /* a missing database is non-fatal (e.g. not yet synced) */
    }
  }

  async syncNow(): Promise<void> {
    await Promise.allSettled([
      this.loadSongs(),
      this.loadLeaderPlaylists(),
      this.state.network.status === "watching" ? this.api.session.reconnect() : Promise.resolve(),
    ]);
  }

  /** The pull-to-refresh gesture is reload-only now, in every mode: a released
   *  pull just reloads the page (re-reading the local Database / re-fetching from
   *  the server). Database synchronization is a full-view-only concern — the client
   *  view merely informs the user that a sync is available. So a single level. */
  maxPullLevel(): number {
    return 1;
  }

  /** Reload the page on any released pull. */
  pullRefresh(level: number): void {
    if (level <= 0) return;
    this.reloadPage();
  }

  private reloadPage(): void {
    if (typeof window !== "undefined") window.location.reload();
  }

  // ── search ───────────────────────────────────────────────────────────────────

  setSearchText(text: string): void {
    const patch: Partial<ClientViewState> = { searchText: text };
    if (!text.trim() && this.state.navigationMode === "filter") patch.navigationMode = "database";
    this.set(patch);
    // Keep the host app's LeftPanel filter in lockstep (desktop embed / App mode
    // only; a no-op on adapters without a host filter binding).
    this.api.song.hostFilter?.set(text);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.runSearch(text), SEARCH_DEBOUNCE_MS);
  }

  setPlaylistFilterText(text: string): void {
    this.set({ playlistFilterText: text });
    this.schedulePlaylistSearch(text);
  }

  private schedulePlaylistSearch(text: string, playlist = this.state.playlist): void {
    if (this.playlistSearchTimer) clearTimeout(this.playlistSearchTimer);
    if (!text.trim()) {
      this.playlistSearchSeq++;
      this.set({ playlistSearchResults: [], playlistSearching: false });
      return;
    }
    this.set({ playlistSearching: true });
    this.playlistSearchTimer = setTimeout(() => void this.runPlaylistSearch(text, playlist), SEARCH_DEBOUNCE_MS);
  }

  async runPlaylistSearch(text: string, playlist = this.state.playlist): Promise<void> {
    const query = text.trim();
    const songIds = Array.from(new Set(playlist.map((entry) => entry.songId).filter(Boolean)));
    const seq = ++this.playlistSearchSeq;
    if (!query || songIds.length === 0) {
      this.set({ playlistSearchResults: [], playlistSearching: false });
      return;
    }
    this.set({ playlistSearching: true });
    try {
      const results = await this.api.song.searchSongs(query, { songIds });
      if (seq === this.playlistSearchSeq) this.set({ playlistSearchResults: results, playlistSearching: false });
    } catch {
      if (seq === this.playlistSearchSeq) this.set({ playlistSearchResults: [], playlistSearching: false });
    }
  }

  submitSearch(text = this.state.searchText): void {
    if (this.playlistSearchTimer) clearTimeout(this.playlistSearchTimer);
    this.playlistSearchSeq++;
    const patch: Partial<ClientViewState> = {
      searchText: text,
      playlistFilterText: "",
      playlistSearchResults: [],
      playlistSearching: false,
      listMode: "database",
    };
    if (!text.trim() && this.state.navigationMode === "filter") patch.navigationMode = "database";
    this.set(patch);
    this.api.song.hostFilter?.set(text);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    void this.runSearch(text);
  }

  async runSearch(text: string): Promise<void> {
    const query = text.trim();
    const seq = ++this.searchSeq;
    if (!query) {
      this.set({ searchResults: [], searching: false });
      return;
    }
    this.set({ searching: true });
    try {
      const results = await this.api.song.searchSongs(query);
      if (seq === this.searchSeq) this.set({ searchResults: results, searching: false });
    } catch {
      if (seq === this.searchSeq) this.set({ searchResults: [], searching: false });
    }
  }

  // ── projection / navigation ──────────────────────────────────────────────────

  private setNavigationMode(mode: NavigationMode): void {
    const patch: Partial<ClientViewState> = { navigationMode: mode };
    if (mode === "playlist") {
      this.pendingLocalRestore = null;
      patch.listMode = "playlist";
    }
    this.set(patch);
  }

  private closePortraitOptions(): void {
    if (!this.widePane) this.set({ optionsOpen: false, optionsStrip: false, hotkeySongId: null, hotkeyActiveControl: null });
  }

  async selectSong(songId: string): Promise<void> {
    await this.selectDatabaseSong(songId);
  }

  private async applyEmbeddedHostSelection(): Promise<boolean> {
    const hostView = this.api.hostView;
    if (!hostView) return false;

    const projectedSongId = this.api.display.getCurrent().songId || null;
    const loadedSongId = hostView.getLoadedSongId();

    if (loadedSongId && loadedSongId !== projectedSongId) {
      this.setListMode("database");
      await this.loadLocalEntry({ songId: loadedSongId });
      return true;
    }

    if (projectedSongId) {
      this.setListMode("playlist");
      return true;
    }

    if (loadedSongId) {
      this.setListMode("database");
      await this.loadLocalEntry({ songId: loadedSongId });
      return true;
    }

    return false;
  }

  syncHostSelectionToFullView(): void {
    this.api.hostView?.syncLoadedSong(this.state.display.songId || null);
  }

  /** `shouldApply`: the caller's own condition for the selection to still land
   *  (e.g. a hardware command's isCurrent); the result says whether it landed. */
  async selectDatabaseSong(songId: string, shouldApply?: () => boolean): Promise<boolean> {
    this.pendingLocalRestore = null;
    this.set({ hotkeySongId: null });
    this.setNavigationMode("database");
    return this.loadLocalEntry({ songId }, true, shouldApply);
  }

  async selectFilteredSong(songId: string, shouldApply?: () => boolean): Promise<boolean> {
    this.pendingLocalRestore = null;
    this.set({ hotkeySongId: null });
    this.setNavigationMode("filter");
    return this.loadLocalEntry({ songId }, true, shouldApply);
  }

  /** Project a specific working-playlist entry, preserving its per-item
   *  transpose/capo/instructions values (legacy updateTableFromEntries row pick).
   *  `row`: its index; by default the entry's own row (one song may be listed more than once). */
  async selectPlaylistEntry(entry: PlaylistEntry, shouldApply?: () => boolean, row = this.state.playlist.indexOf(entry)): Promise<boolean> {
    this.set({ hotkeySongId: null });
    this.setNavigationMode("playlist");
    return this.projectEntry(entry, shouldApply, true, row);
  }

  /** Project a row from a selected archived/leader playlist without adding it to
   *  the working playlist. Prev/next then walks that selected archive list. */
  async selectArchiveEntry(entry: PlaylistEntry, shouldApply?: () => boolean, row = this.selectedLeaderEntries().indexOf(entry)): Promise<boolean> {
    this.pendingLocalRestore = null;
    this.set({ hotkeySongId: null });
    this.setNavigationMode("archive");
    return this.loadLocalEntry(entry, true, shouldApply, row);
  }

  /** Whether the selection started as `revision` is still the latest one and its caller still wants it. */
  private selectionLands(revision: number, shouldApply: () => boolean): boolean {
    return !this.disposed && revision === this.songSelectionRevision && shouldApply();
  }

  /** A slow load never lands over a newer selection (a click, a page turn, a hardware command).
   *  `archiveRow`: the entry's row of the selected leader list, when it comes from there. */
  private async loadLocalEntry(entry: NavEntry, closeOptions = true, shouldApply: () => boolean = () => true, archiveRow = -1): Promise<boolean> {
    const revision = ++this.songSelectionRevision;
    const versions = this.api.song.listVersions;
    const listVersion = versions?.shown(entry) ? versions.get(entry) : undefined;
    let data = listVersion ?? (await this.api.song.getSongData(entry.songId));
    // A song this view cannot see: the row's own version, when held.
    if (!data.text && versions?.shown(entry)) data = versions.get(entry) ?? data;
    if (!this.selectionLands(revision, shouldApply)) return false;
    this.applyLoadedLocalEntry(entry, data, closeOptions, archiveRow);
    return true;
  }

  private applyLoadedLocalEntry(entry: NavEntry, data: SongData, closeOptions: boolean, archiveRow = -1): void {
    const transpose = entry.transpose ?? 0;
    const capo = entry.capo;
    this.set({
      archiveIndex: archiveRow >= 0 ? archiveRow : null,
      display: {
        ...this.state.display,
        songId: entry.songId,
        playlistIndex: undefined,
        song: data.text,
        system: data.system,
        language: data.language,
        from: 0,
        to: 0,
        section: -1,
        abcRange: undefined,
        transpose,
        capo,
        instructions: this.localTransitionInstructions(entry.songId) ?? entry.instructions,
      },
      transpose,
      capo: capo ?? 0,
    });
    if (closeOptions) this.closePortraitOptions();
  }

  /** The adapter checks the selection right before the display changes, so a slow
   *  projection never lands over a newer selection (see {@link loadLocalEntry}).
   *  `playlistRow`: the entry's working-playlist row (one song may be listed more than once). */
  private async projectEntry(
    entry: NavEntry,
    shouldApply: () => boolean = () => true,
    publish = true,
    playlistRow = -1,
    closeOptions = true
  ): Promise<boolean> {
    const revision = ++this.songSelectionRevision;
    const lands = () => this.selectionLands(revision, shouldApply);
    const versions = this.api.song.listVersions;
    const listVersion = versions?.shown(entry) ? versions.get(entry) : undefined;
    await this.api.display.project(
      {
        songId: entry.songId,
        ...(playlistRow >= 0 ? { playlistIndex: playlistRow } : {}),
        transpose: entry.transpose ?? 0,
        capo: entry.capo,
        instructions: entry.instructions,
        ...(entry.rev ? { rev: entry.rev } : {}),
        ...(listVersion ? { song: listVersion } : {}),
      },
      { isCurrent: lands, ...(publish ? {} : { publish: false }) }
    );
    // A newer selection owns the options panel by now.
    if (!lands()) return false;
    if (closeOptions) this.closePortraitOptions();
    return true;
  }

  /** The legacy "▶" quick-load: add the row to the working playlist when it is
   *  editable and not already present, then project it (which returns to the
   *  song view). Since it projects from the playlist affordance, prev/next then
   *  walks the working playlist. */
  async playSong(song: SongEntry | SongFound | PlaylistEntry): Promise<void> {
    const entry = toPlaylistEntry(song);
    if (this.state.capabilities.canEditWorkingPlaylist && !this.state.playlist.some((item) => item.songId === entry.songId)) {
      await this.setPlaylist([...this.state.playlist, entry]);
    }
    await this.selectPlaylistEntry(entry);
  }

  // ── instructions (legacy wand) ─────────────────────────────────────────────────

  /** Show/hide the current song's display instructions overlaid on the song
   *  (legacy chkInstructions). SongView toggles the editor's instruction render
   *  mode accordingly. */
  currentSongIsInPlaylist(): boolean {
    const songId = this.state.display.songId;
    return !!songId && this.state.playlist.some((entry) => entry.songId === songId);
  }

  canUsePlaylistNavigation(): boolean {
    return this.state.capabilities.canControlDisplay && this.state.playlist.length > 0;
  }

  currentSongCanBeAddedToPlaylist(): boolean {
    const songId = this.state.display.songId;
    return this.state.capabilities.canEditWorkingPlaylist && !!songId && !this.currentSongIsInPlaylist();
  }

  /** Return prev/next to the working playlist without re-projecting the current
   *  song. Re-projecting would clear the currently selected section/highlight. */
  async returnCurrentSongToPlaylistNavigation(): Promise<void> {
    if (!this.state.playlist.length || !this.state.capabilities.canControlDisplay) return;
    const projected = this.api.display.getCurrent();
    if (!this.playlistEntryFor(projected.songId)) {
      await this.selectFirstPlaylistEntryIfNothingDisplayed(this.state.playlist, true);
      return;
    }
    this.setNavigationMode("playlist");
    this.set({
      display: projected,
      transpose: projected.transpose,
      capo: projected.capo ?? 0,
    });
    this.closePortraitOptions();
  }

  private playlistEntryFor(songId: string | undefined | null, playlist = this.state.playlist): PlaylistEntry | undefined {
    return songId ? playlist.find((entry) => entry.songId === songId) : undefined;
  }

  /** Nothing was restored or chosen at startup: never leave the view empty. The
   *  first row of the working playlist, or, when it is empty and the view is not
   *  connected to a session, the first song of the database (loaded locally, as
   *  database browsing is). Only while the host still shows nothing: after a
   *  reload the host restores its own selection, and that always wins, also
   *  when it lands after this projection was sent (the host drops it then). */
  private async selectStartupFallback(): Promise<boolean> {
    if (this.state.display.songId || !this.state.capabilities.canControlDisplay || isAppFollowingSession(this.state)) return false;
    const hostShowsNothing = () => !this.api.display.getCurrent().songId && !this.state.display.songId;
    if (!hostShowsNothing()) return false;
    if (this.state.playlist.length) return this.selectPlaylistEntry(this.state.playlist[0], hostShowsNothing);
    // A host-served Client is connected to its host: only an App can be offline.
    if (this.api.mode !== "App") return false;
    const [first] = await this.api.song.listAllSongs().catch((): SongEntry[] => []);
    if (!first || !hostShowsNothing() || this.state.playlist.length) return false;
    const navigationMode = this.state.navigationMode;
    const loaded = await this.selectDatabaseSong(first.songId, hostShowsNothing);
    if (loaded) {
      this.provisionalStartupSong = { revision: this.songSelectionRevision, navigationMode };
    } else {
      // Dropped because the host showed a song meanwhile: follow it in the
      // previous navigation mode (unless the user picked a song of their own).
      const hostDisplay = this.api.display.getCurrent();
      const viewed = this.state.display.songId;
      if (this.state.navigationMode === "database" && (!viewed || viewed === hostDisplay.songId)) {
        this.setNavigationMode(navigationMode);
        if (hostDisplay.songId) this.set({ display: hostDisplay, transpose: hostDisplay.transpose ?? 0, capo: hostDisplay.capo ?? 0 });
      }
    }
    return loaded;
  }

  private isProvisionalStartupSong(): boolean {
    return this.provisionalStartupSong?.revision === this.songSelectionRevision;
  }

  /** The host published its playlist after the startup fallback had to load a
   *  database song: the playlist's first row is the startup song after all. */
  private async replaceProvisionalStartupSong(playlist: PlaylistEntry[]): Promise<boolean> {
    this.provisionalStartupSong = null;
    if (this.state.navigationMode !== "database" || this.api.display.getCurrent().songId) return false;
    return this.selectPlaylistEntry(playlist[0], () => !this.api.display.getCurrent().songId);
  }

  private async selectFirstPlaylistEntryIfNothingDisplayed(playlist = this.state.playlist, force = false): Promise<boolean> {
    if (!playlist.length || !this.state.capabilities.canControlDisplay) return false;
    if (!force && this.state.display.songId) return false;
    await this.selectPlaylistEntry(playlist[0]);
    return true;
  }

  /** Add the currently displayed song to the working playlist, project that new
   *  row, then make the playlist the active navigation source and options list. */
  async addCurrentSongToPlaylistAndProject(): Promise<void> {
    const songId = this.state.display.songId;
    if (!songId || !this.state.capabilities.canEditWorkingPlaylist) return;
    const existing = this.state.playlist.find((entry) => entry.songId === songId);
    const entry = existing ?? this.currentDisplayPlaylistEntry();
    if (!existing) await this.setPlaylist([...this.state.playlist, entry]);
    await this.selectPlaylistEntry(entry);
  }

  private currentDisplayPlaylistEntry(): PlaylistEntry {
    const { display } = this.state;
    const songId = display.songId;
    const known =
      this.state.songs.find((entry) => entry.songId === songId) ??
      this.state.searchResults.find((entry) => entry.songId === songId) ??
      this.selectedLeaderEntries().find((entry) => entry.songId === songId);
    return {
      songId,
      title: known?.title ?? songId,
      transpose: display.transpose,
      capo: display.capo,
      instructions: display.instructions,
    };
  }

  /** Instructions on/off (hardware commands); off returns to the last comments choice. */
  toggleInstructions(on?: boolean): void {
    this.set({ showInstructions: on ?? !this.state.showInstructions });
  }

  /** The wand's three states, forward: off → comments → instructions → off.
   *  Instructions keep the comments choice they were reached from, so turning
   *  them off with a hotkey lands where the wand came from. */
  cycleInstructions(direction: -1 | 1 = 1): void {
    const order = ["off", "comments", "instructions"] as const;
    const { showInstructions, showSongComments } = this.state;
    const current = showInstructions ? 2 : showSongComments ? 1 : 0;
    const next = order[(current + direction + order.length) % order.length];
    if (next === "instructions") this.set({ showInstructions: true });
    else this.set({ showInstructions: false, showSongComments: next === "comments" });
  }

  // ── highlight control (legacy chkHighlight) ──────────────────────────────────────

  /**
   * Toggle highlight on/off (the lamp's SHORT click — legacy chkHighlight).
   * Turning it off also releases control, since line-selection control without a
   * visible highlight is meaningless.
   *
   * In App mode the user always owns the display, so there is no intermediate
   * "highlight visible but no control" state worth toggling through — a single
   * click goes straight to highlight CONTROL (off ↔ control directly), no
   * permission round-trip needed.
   *
   * In Client mode the display belongs to the host's session, so turning highlight
   * ON only enters control when the LEADER SWITCH is on: it then silently VERIFIES
   * an existing permission grant (verifyOnly → no leader prompt) and, if already
   * granted, auto-enters control — so a leader-mode follower who was previously
   * approved gets control back on a single click. With leader mode off the click
   * just makes the highlight visible locally and never controls the display.
   * Requesting a NEW grant (which prompts the leader) remains the separate
   * toggleHighlightControl gesture.
   */
  toggleHighlight(): void {
    if (this.state.highlightOn) {
      this.set({ highlightOn: false, highlightControl: false });
      return;
    }
    if (this.state.capabilities.canControlDisplay) {
      this.set({ highlightOn: true, highlightControl: true });
      return;
    }
    this.set({ highlightOn: true });
    // Auto-reclaiming control on a single click is gated on the leader switch: a
    // follower who hasn't turned leader mode on just shows the highlight locally
    // and never enters control, even if a prior server grant still stands. Taking
    // control deliberately remains the long-press toggleHighlightControl gesture.
    if (this.state.mode === "Client" && this.state.leaderMode) {
      const isCurrent = this.highlightProfileGuard();
      void this.api.auth
        .requestHighlightPermission(true)
        .then((granted) => {
          // Only adopt control if highlight is still on (user may have toggled off
          // again while the verify was in flight).
          if (isCurrent() && granted && this.state.highlightOn && this.state.leaderMode) this.set({ highlightControl: true });
        })
        .catch(() => undefined);
    }
  }

  /**
   * Toggle highlight CONTROL — the lamp's LONG-press / right-click. Entering
   * control also turns the highlight on (control implies a visible highlight).
   *
   * Anyone who can control the display takes highlight control LOCALLY, with no
   * permission round-trip: App mode (own session) and an admin-served Client (a
   * leader-mode follower whose IP/MAC is allowlisted — canControlDisplay is true)
   * both control by right, and the host auto-grants their /highlight pushes.
   * Only a non-controlling Client follower (canControlDisplay false) must ask the
   * leader: that goes through the server permission flow (verify → request), which
   * the host approves via a confirm dialog. Highlight is ORTHOGONAL to leading —
   * granted via the separate /highlight flow — so a plain follower can hold it too.
   * Leaving control keeps the highlight on (only a short click turns it off).
   */
  toggleHighlightControl(): void {
    const { highlightControl, mode, capabilities } = this.state;
    if (highlightControl) {
      this.set({ highlightControl: false });
      return;
    }
    if (capabilities.canControlDisplay) {
      this.set({ highlightOn: true, highlightControl: true });
    } else if (mode === "Client" || isAppWatching(this.state)) {
      void this.requestHighlightPermission();
    }
  }

  /**
   * Where the display may be controlled the lamp toggles off ↔ control, so a visible
   * highlight without control is a state the user cannot get out of by clicking (the
   * clear button shows, but taps push nothing). Called whenever that right arrives
   * after the highlight was turned on (leader mode switched on, backend grant) and
   * after a restore (snapshot, settings profile).
   */
  private adoptHighlightControl(): void {
    const { highlightOn, highlightControl } = this.state;
    if (highlightOn && !highlightControl && this.api.getCapabilities().canControlDisplay) this.set({ highlightControl: true });
  }

  /**
   * A follower that took highlight control by right (leader mode) lost that right:
   * keep control only if the leader still grants it (silent verify, never a prompt).
   */
  private recheckHighlightControlAfterLosingRight(): void {
    if (this.api.mode !== "Client" || !this.state.highlightControl) return;
    const isCurrent = this.highlightProfileGuard();
    const dropUnlessByRight = () => {
      if (isCurrent() && this.state.highlightControl && !this.state.capabilities.canControlDisplay) this.set({ highlightControl: false });
    };
    void this.api.auth
      .requestHighlightPermission(true)
      .then((granted) => {
        if (!granted) dropUnlessByRight();
      })
      .catch(dropUnlessByRight);
  }

  /** A delayed permission response belongs to the profile that requested it. */
  private highlightProfileGuard(): () => boolean {
    const revision = this.profileStateRevision;
    const lifecycle = this.lifecycleToken;
    return () => revision === this.profileStateRevision && this.isLifecycleActive(lifecycle);
  }

  /** Push a highlight range to the display/followers (the tapped lyrics section). */
  async pushHighlight(from: number, to: number, section?: number, abcRange?: Display["abcRange"]): Promise<void> {
    await this.api.display.highlight(from, to, section, abcRange);
  }

  /** Clear the current highlight. */
  async unhighlight(): Promise<void> {
    await this.api.display.highlight(0, 0);
  }

  openHighlightOpacityDialog(): void {
    this.set({ highlightOpacityDialogOpen: true });
  }

  closeHighlightOpacityDialog(): void {
    this.set({ highlightOpacityDialogOpen: false });
  }

  setHighlightOpacity(value: number): void {
    this.set({ highlightOpacity: Math.max(0, Math.min(1, value)) });
  }

  /** Acquire highlight control from the server (Client mode). First VERIFIES an
   *  existing grant silently; only if not already granted does it send an actual
   *  REQUEST (which prompts the leader). Control is entered ONLY when the server
   *  returns GRANTED — a DENIED/pending response leaves the state at "on" (mirrors
   *  legacy queryHighlightPermission, where applyLineSelectionControl(false) keeps
   *  line selection off until a grant arrives). */
  async requestHighlightPermission(): Promise<void> {
    // The request leg prompts the leader on the other device, so it can take a
    // few seconds — show the spinning gear meanwhile (legacy #highlight_loader).
    if (this.state.highlightPending) return;
    const isCurrent = this.highlightProfileGuard();
    this.set({ highlightPending: true });
    try {
      let granted = await this.api.auth.requestHighlightPermission(true);
      if (!isCurrent()) return;
      if (!granted) granted = await this.api.auth.requestHighlightPermission(false);
      if (isCurrent() && granted) this.set({ highlightOn: true, highlightControl: true });
    } catch {
      /* permission request failures are non-fatal — stay at "on" */
    } finally {
      if (isCurrent()) this.set({ highlightPending: false });
    }
  }

  openInstructionsEditor(): void {
    this.set({ instructionsEditorOpen: true, instructionsEditorText: this.state.display.instructions ?? "" });
  }

  closeInstructionsEditor(): void {
    this.set({ instructionsEditorOpen: false });
  }

  setInstructionsEditorText(text: string): void {
    this.set({ instructionsEditorText: text });
  }

  async saveInstructions(text: string): Promise<void> {
    const lifecycle = this.lifecycleToken;
    const songId = this.state.display.songId;
    const selectionRevision = this.songSelectionRevision;
    // Display writes always target the projected song. A song opened locally
    // from the database/archive must keep its changes in this view instead.
    // Send an empty string explicitly: undefined means "no change" to the host.
    if (this.localTransitionInstructions(songId) != null) this.writeLocalTransitionInstructions(songId, text);
    else if (this.viewingProjectedSong()) await this.api.display.setInstructions(text);
    if (!this.isLifecycleActive(lifecycle) || selectionRevision !== this.songSelectionRevision || this.state.display.songId !== songId) return;
    // DirectClientApi dispatches asynchronously; applying locally must not
    // depend on the timing (or presence) of the backend's display echo.
    this.set({ display: { ...this.state.display, instructions: text }, instructionsEditorText: text, instructionsEditorOpen: false });
  }

  /** The ordered collection prev/next navigation walks. It is explicit so a song
   *  that exists in several lists does not silently switch navigation source. */
  private navList(): NavEntry[] {
    switch (this.state.navigationMode) {
      case "playlist":
        return this.state.playlist;
      case "filter":
        return this.state.searchResults;
      case "archive":
        return this.selectedLeaderEntries();
      case "database":
      default:
        return this.state.songs;
    }
  }

  private transitionListKey(state = this.state): string {
    if (state.mode === "Client" || isAppFollowingSession(state) || state.navigationMode === "playlist") return "playlist";
    if (state.navigationMode === "archive") return JSON.stringify(["archive", state.selectedLeaderId, state.selectedPlaylistLabel]);
    return state.navigationMode;
  }

  private transitionPreferenceKey(songId: string): string {
    return `${this.persistKey}-transition-instructions-${JSON.stringify([this.transitionListKey(), songId])}`;
  }

  private localTransitionInstructions(songId: string): string | null {
    if (!songId || this.transitionListKey() === "playlist") return null;
    return this.api.device.getPreference(this.transitionPreferenceKey(songId)) ?? null;
  }

  private writeLocalTransitionInstructions(songId: string, text: string): void {
    const key = this.transitionPreferenceKey(songId);
    this.api.device.setPreference(key, text);
    if (this.api.device.getPreference(key) !== text) throw new Error("Local transition instructions were not saved");
  }

  private transitionList(): readonly NavEntry[] {
    if (this.transitionListKey() !== "playlist") return this.navList();
    if (this.state.mode === "Client" || isAppFollowingSession(this.state)) return this.state.display.playlist ?? this.state.playlist;
    return this.state.playlist;
  }

  private isForwardTransition(pair: TransitionSongPair): boolean {
    const list = this.transitionList();
    const from = list.findIndex((entry) => entry.songId === pair.from);
    return (
      from >= 0 &&
      list[from + 1]?.songId === pair.to &&
      !list.slice(from + 2).some(({ songId }) => songId === pair.from || songId === pair.to) &&
      !list.slice(0, from).some(({ songId }) => songId === pair.to)
    );
  }

  private trackSongTransition(previous: ClientViewState): void {
    const { display } = this.state;
    const startsFollowing = this.awaitingFollowDisplay && !!display.songId && !!display.song;
    if (startsFollowing) {
      this.awaitingFollowDisplay = false;
      this.lastSongHighlight = undefined;
      this.state = { ...this.state, incomingTransition: null };
    }
    const lastHighlight = this.lastSongHighlight;
    if (previous.display.songId !== display.songId || previous.display.song !== display.song) this.lastSongHighlight = undefined;
    if (display.songId && display.song && (display.to > display.from || display.abcRange)) this.lastSongHighlight = display;
    if (previous.display.songId === display.songId) return;

    const revision = ++this.transitionRevision;
    const pair = { from: previous.display.songId, to: display.songId };
    const list = this.transitionListKey();
    const adjacent = !startsFollowing && !!pair.from && !!pair.to && this.isForwardTransition(pair);
    this.state = { ...this.state, incomingTransition: adjacent ? { ...pair, list } : null, transitionDialog: null };
    this.transitionSource = previous.display;
    this.transitionPending = false;
    const settings = normalizeChordTransitionSettings(readPersistedSettings().clientViewChordTransitions);
    if (
      startsFollowing ||
      !this.startupSelectionSettled ||
      clientModalOpen(this.state) ||
      chordsHidden(this.state) ||
      !settings.enabled ||
      !pair.from ||
      !pair.to ||
      !previous.display.song ||
      !display.song
    )
      return;

    const withListedInstructions = (song: Display) => ({
      ...song,
      instructions: song.instructions ?? this.transitionList().find((entry) => entry.songId === song.songId)?.instructions,
    });
    this.transitionPending = true;
    const { useCapo } = this.state.displaySettings;
    void recommendSongTransition(
      withListedInstructions(previous.display),
      withListedInstructions(display),
      lastHighlight,
      settings,
      adjacent,
      useCapo
    )
      .then((dialog) => {
        if (revision !== this.transitionRevision || this.disposed) return;
        this.transitionPending = false;
        if (dialog && (!dialog.saved || (!this.state.showInstructions && this.isForwardTransition(pair))))
          this.set({ transitionDialog: dialog, transitionMinimized: settings.minimized });
      })
      .catch((error: unknown) => {
        if (revision !== this.transitionRevision || this.disposed) return;
        this.transitionPending = false;
        console.warn("ClientView", "Could not calculate chord transitions", error);
      });
  }

  dismissChordTransition(): boolean {
    if (!this.state.transitionDialog && !this.transitionPending) return false;
    this.transitionRevision++;
    this.transitionPending = false;
    this.set({ transitionDialog: null });
    return true;
  }

  /** Shrink the dialog to its corner button; later dialogs open that way too. */
  minimizeChordTransition(): void {
    if (!this.state.transitionDialog) return;
    this.set({ transitionMinimized: true });
    this.saveTransitionMinimized(true);
  }

  /** Open the minimized dialog again; later dialogs open in full too. */
  restoreChordTransition(): void {
    if (!this.state.transitionDialog) return;
    this.set({ transitionMinimized: false });
    this.saveTransitionMinimized(false);
  }

  private saveTransitionMinimized(minimized: boolean): void {
    const settings = normalizeChordTransitionSettings(readPersistedSettings().clientViewChordTransitions);
    if (settings.minimized !== minimized) writePersistedSettings({ clientViewChordTransitions: { ...settings, minimized } });
  }

  toggleChordTransitionStyle(style: ChordTransitionStyle): void {
    const dialog = this.state.transitionDialog;
    if (!dialog || dialog.saved || this.transitionSaving) return;
    const active = dialog.styles.includes(style);
    if (active && dialog.styles.length === 1) return;
    const styles = CHORD_TRANSITION_STYLES.filter((candidate) => (candidate === style ? !active : dialog.styles.includes(candidate)));
    this.set({ transitionDialog: { ...dialog, styles, recommendations: dialog.recommendForStyles(styles) } });
  }

  /** Display a prepended bridge only after this exact forward turn. An appended
   *  bridge belongs at the end of the outgoing song when its neighbour matches. */
  transitionInstructionVisible(instruction: TransitionInstruction): boolean {
    const { display, incomingTransition } = this.state;
    if (!this.isForwardTransition(instruction)) return false;
    if (instruction.placement === "previous") return display.songId === instruction.from;
    return (
      display.songId === instruction.to &&
      incomingTransition?.list === this.transitionListKey() &&
      matchesTransitionPair(instruction, incomingTransition)
    );
  }

  /** {@link transitionInstructionVisible} for a neighbour page: as it will be once a
   *  turn from the current song has shown that neighbour. */
  neighbourTransitionVisible(entry: NavEntry, instruction: TransitionInstruction): boolean {
    if (!this.isForwardTransition(instruction)) return false;
    if (instruction.placement === "previous") return entry.songId === instruction.from;
    const incoming = { from: this.state.display.songId, to: entry.songId };
    return entry.songId === instruction.to && this.isForwardTransition(incoming) && matchesTransitionPair(instruction, incoming);
  }

  /** The instructions a neighbour page shows: those its display carries once a turn selects it. */
  neighbourInstructions(entry: NavEntry): string | undefined {
    return this.localTransitionInstructions(entry.songId) ?? entry.instructions;
  }

  canSaveChordTransition(dialog: SongTransitionDialog): boolean {
    const { display, incomingTransition, mode, capabilities } = this.state;
    return (
      !dialog.saved &&
      mode === "App" &&
      !isAppFollowingSession(this.state) &&
      !this.state.lockedToSession &&
      display.songId === dialog.pair.to &&
      incomingTransition?.list === this.transitionListKey() &&
      matchesTransitionPair(dialog.pair, incomingTransition) &&
      this.isForwardTransition(dialog.pair) &&
      (this.transitionListKey() !== "playlist" || capabilities.canEditWorkingPlaylist)
    );
  }

  async saveChordTransition(dialog: SongTransitionDialog, recommendation: TransitionRecommendation): Promise<void> {
    const previous = this.transitionSource;
    if (
      !previous ||
      this.transitionSaving ||
      this.state.transitionDialog !== dialog ||
      !dialog.recommendations.includes(recommendation) ||
      !this.canSaveChordTransition(dialog)
    )
      return;
    const { placement } = normalizeChordTransitionSettings(readPersistedSettings().clientViewChordTransitions);
    const current = this.state.display;
    const owner = placement === "previous" ? previous : current;
    // Saved in the owner's written key: neither its transpose nor a capo the view
    // adds is part of it, only the capo its own metadata names.
    const instruction = shiftTransitionInstruction(
      { ...recommendation, ...dialog.pair, sourceKey: dialog.sourceKey, targetKey: dialog.targetKey, placement },
      -dialog.soundingShifts[placement]
    );
    const list = this.transitionListKey();
    const entry = this.transitionList().find((item) => item.songId === owner.songId);
    const base = placement === "previous" && list === "playlist" ? (entry?.instructions ?? owner.instructions) : owner.instructions;
    const text = insertTransitionInstruction(base?.trim() ? base : defaultTransitionInstructions(owner), instruction);
    const incoming = this.state.incomingTransition;
    const isCurrent = () => {
      if (this.disposed || this.state.incomingTransition !== incoming || !this.canSaveChordTransition(dialog)) return false;
      if (list !== "playlist") return true;
      const currentEntry = this.transitionList().find((item) => item.songId === owner.songId);
      return !!currentEntry && (currentEntry.instructions === entry?.instructions || currentEntry.instructions === text);
    };
    this.transitionSaving = true;
    try {
      if (list === "playlist") await this.api.playlist.setEntryInstructions(owner.songId, text, isCurrent);
      else this.writeLocalTransitionInstructions(owner.songId, text);
      if (!isCurrent()) return;
      if (owner.songId === current.songId) this.set({ display: { ...this.state.display, ...transitionInstructionsPatch(text) } });
      if (this.state.transitionDialog === dialog) this.dismissChordTransition();
    } finally {
      this.transitionSaving = false;
    }
  }

  /** The neighbouring song in the active navigation list (see {@link navList}) in
   *  the given direction, or undefined at the ends / when the current song is not
   *  found. Public so the song view can pre-render the neighbour for the page-turn
   *  animation, and so the toolbar can know whether a turn is possible. */
  neighbourEntry(next: boolean): NavEntry | undefined {
    const list = this.navList();
    const index = this.navIndex(list);
    if (index < 0) return undefined;
    return list[next ? index + 1 : index - 1];
  }

  /** The viewed song's row in the active navigation list: one song may be listed
   *  more than once, so the row it was picked from when that is known. */
  private navIndex(list = this.navList()): number {
    const { display, navigationMode, archiveIndex } = this.state;
    const hint = navigationMode === "playlist" ? display.playlistIndex : navigationMode === "archive" ? archiveIndex : undefined;
    return resolvePlaylistIndex(list, display.songId, hint);
  }

  /** Full ChordPro text + chord system for a song, via the active backend.
   *  Used by the song view to pre-render the page-turn neighbours. */
  getSongData(songId: string): Promise<SongData> {
    return this.api.song.getSongData(songId);
  }

  async nextSong(): Promise<void> {
    await this.stepSong(1);
  }

  async prevSong(): Promise<void> {
    await this.stepSong(-1);
  }

  private async stepSong(delta: 1 | -1): Promise<void> {
    const list = this.navList();
    const index = this.navIndex(list);
    const entry = index < 0 ? undefined : list[index + delta];
    if (entry) await this.selectNeighbour(entry, index + delta);
  }

  /** Project a prev/next neighbour carrying its per-entry transpose/capo/instructions.
   *  Unlike a bare selectSong({ songId }), this makes the OPTIMISTIC local render
   *  already match the state the backend echoes back via display_query — otherwise
   *  the song flashes at its default (transpose 0) until the long-poll correction
   *  lands. This is why playlist selection (which carries these) never flashed but
   *  prev/next did. Mirrors selectPlaylistEntry. */
  private async selectNeighbour(entry: NavEntry, row: number): Promise<void> {
    if (this.state.navigationMode === "playlist") await this.projectEntry(entry, undefined, true, row);
    else await this.loadLocalEntry(entry, true, undefined, this.state.navigationMode === "archive" ? row : -1);
  }

  /** True when the locally VIEWED song is the one the backend has projected.
   *  Only then may transpose/capo changes flow through the display api — the api
   *  layer always targets the PROJECTED song (Direct dispatches song_update with
   *  getCurrentDisplay().songId, Rest patches the core display), so pushing while
   *  viewing a locally-loaded song (database/filter/archive modes) would silently
   *  retune a different song — or do nothing visible at all, since the resulting
   *  display echo is dropped for a non-matching song. */
  private viewingProjectedSong(): boolean {
    const projectedId = this.api.display.getCurrent().songId;
    return !!projectedId && projectedId === this.state.display.songId;
  }

  /** Live-preview a transpose value while the WheelPicker is open: update the
   *  toolbar label and re-render the song locally, but do NOT push to the
   *  backend. The finalized value is sent once by {@link commitTranspose} when
   *  the picker closes (mirrors the legacy select firing onchange only on the
   *  final choice, not per intermediate value). The viewed display is patched
   *  directly so the wheel works in every navigation mode; the api call (which
   *  drives the projected song and, on a playlist entry, its per-item
   *  preference) only fires when the viewed song IS the projected one. */
  async previewTranspose(value: number): Promise<void> {
    this.set({ transpose: value, display: { ...this.state.display, transpose: value } });
    if (this.viewingProjectedSong()) await this.api.display.setTranspose(value, false);
  }

  /** Finalize the transpose (picker close): push the current value to the
   *  backend. Reads live store state so it is immune to a stale closure from the
   *  picker's last onChange. On a projected playlist entry this is what persists
   *  the value into the playlist item (Direct: updatePlaylistItemPreferences,
   *  Rest: pushPreference); a locally-viewed song stays view-local. */
  async commitTranspose(): Promise<void> {
    if (this.viewingProjectedSong()) await this.api.display.setTranspose(this.state.transpose, true);
  }

  /** Live-preview a capo value locally (label + song render) without pushing.
   *  Capo is a per-client preference, so this is all a follower ever does. */
  async previewCapo(value: number): Promise<void> {
    this.set({ capo: value, display: { ...this.state.display, capo: value } });
    if (this.viewingProjectedSong()) await this.api.display.setCapo(value, false);
  }

  /** Finalize the capo (picker close). The push is a no-op for non-controllers
   *  (restPorts pushPreference gates on canControlDisplay), so a follower keeps
   *  its capo purely local; a leader propagates it to the playlist server-side. */
  async commitCapo(): Promise<void> {
    if (this.viewingProjectedSong()) await this.api.display.setCapo(this.state.capo, true);
  }

  // ── playlist ─────────────────────────────────────────────────────────────────

  async setPlaylist(entries: PlaylistEntry[]): Promise<void> {
    await this.api.playlist.setPlaylist(entries);
  }

  async clearPlaylist(): Promise<void> {
    // Legacy iconClearList → confirm("erase") before emptying the working list.
    if (!(await this.confirm("erase"))) return;
    await this.api.playlist.clear();
  }

  /** Switch the song list between the database, the working-playlist editor and
   *  the leader-playlists picker. Caller gates the affordance on
   *  capabilities.canEditWorkingPlaylist. Entering leaderlists lazily loads the
   *  leader profiles (refreshing them, like the legacy updatePlaylistDroplist). */
  setListMode(mode: ListMode): void {
    const patch: Partial<ClientViewState> = { listMode: mode, leaderFilterText: "" };
    if (mode === "database" || mode === "playlist") patch.navigationMode = mode;
    this.set(patch);
    if (mode === "leaderlists") void this.refreshLeaderPlaylists();
  }

  /** Restore the options-panel collection state after a temporary guided view.
   *  This deliberately bypasses list loading and navigation side effects. */
  restoreListViewState(
    snapshot: Pick<ClientViewState, "listMode" | "navigationMode" | "leaderFilterText" | "selectedLeaderId" | "selectedPlaylistLabel">
  ): void {
    // A leader-profile request started by the guided view may still be in flight.
    // Its data may be cached, but it must not reconcile over this exact snapshot.
    this.leaderSelectionRevision += 1;
    this.set(snapshot);
  }

  // ── leader playlists picker (legacy selPlaylists droplist) ───────────────────────

  /** Fetch the leader profiles backing the picker. While leader-list mode remains
   *  active and no guided-view restore superseded this request, reconcile the
   *  selection (most recent leader + newest dated playlist), preserving a valid
   *  current choice. Mirrors legacy updatePlaylistDroplist / updateLeaderPlaylist.
   *  Non-fatal on failure (offline / not authed). */
  async loadLeaderPlaylists(options: { provisional?: boolean } = {}): Promise<void> {
    const selectionRevision = this.leaderSelectionRevision;
    const sequence = ++this.leaderProfilesRequestSeq;
    this.set({ leaderProfilesLoading: true });
    // Loading ends with the latest request; an older one finishing earlier or
    // later does not end it.
    const loading = () => sequence !== this.leaderProfilesRequestSeq && this.state.leaderProfilesLoading;
    try {
      // Only leaders that actually have dated playlists are worth listing — a
      // leader with an empty schedule would give an empty date select.
      // Other people's personal lists are never listed, even when an older
      // backend still sends them.
      const profiles = (await this.api.playlist.getLeaderPlaylists())
        .map((profile) => (profile.visibility || profile.access === "public" ? withoutPersonalPlaylists(profile) : profile))
        .filter((profile) => profile.playlists.length > 0);
      // A merely started newer request does not suppress this answer: it may
      // still fail. One that already applied does.
      if (sequence < this.leaderProfilesAppliedSeq) {
        this.set({ leaderProfilesLoading: loading() });
        return;
      }
      this.leaderProfilesAppliedSeq = sequence;
      this.set({ leaderProfiles: profiles, leaderProfilesLoading: loading() });
      if (this.state.listMode === "leaderlists" && selectionRevision === this.leaderSelectionRevision) {
        this.reconcileLeaderSelection(profiles, options.provisional === true);
      }
    } catch {
      this.set({ leaderProfilesLoading: loading() });
    }
  }

  /** Entering leaderlists mode and pull-to-refresh (the full-view 🔄 equivalent):
   *  refresh the public-leader mirror behind the picker where the adapter
   *  supports it, then reload the profiles. The stored profiles load at once, so
   *  the user's own leaders do not wait for the network, and while the refresh
   *  runs an empty list reads as loading, not as "no leaders". Non-fatal on
   *  failure (offline). */
  async refreshLeaderPlaylists(): Promise<void> {
    const playlistPort = this.api.playlist;
    if (!playlistPort.refreshLeaderPlaylists) {
      await this.loadLeaderPlaylists();
      return;
    }
    this.leaderRefreshesInFlight += 1;
    this.set({ leaderProfilesRefreshing: true });
    const stored = this.loadLeaderPlaylists({ provisional: true });
    try {
      await playlistPort.refreshLeaderPlaylists();
    } catch {
      // Offline / backend without a mirror — the reload below still re-reads.
    }
    await stored;
    try {
      await this.loadLeaderPlaylists();
    } finally {
      this.leaderRefreshesInFlight -= 1;
      if (this.leaderRefreshesInFlight === 0 && !this.disposed) this.set({ leaderProfilesRefreshing: false });
    }
  }

  /** Keep the chosen leader/date valid against a fresh profile set: keep the
   *  current pick when it still exists, otherwise fall back to the first leader
   *  and that leader's newest playlist label. A provisional set (the stored
   *  profiles before a mirror refresh) never drops a pick it lacks: the refreshed
   *  set may still bring it. */
  private reconcileLeaderSelection(profiles: LeaderDBProfile[], provisional = false): void {
    if (provisional && this.state.selectedLeaderId !== null) {
      const current = profiles.find((p) => p.leaderId === this.state.selectedLeaderId);
      const label = this.state.selectedPlaylistLabel;
      if (!current || (label !== null && !current.playlists.some((pl) => pl.label === label))) return;
    }
    const leaderId = profiles.some((p) => p.leaderId === this.state.selectedLeaderId) ? this.state.selectedLeaderId : (profiles[0]?.leaderId ?? null);
    const labels = profiles.find((p) => p.leaderId === leaderId)?.playlists.map((pl) => pl.label) ?? [];
    const label =
      this.state.selectedPlaylistLabel && labels.includes(this.state.selectedPlaylistLabel) ? this.state.selectedPlaylistLabel : (labels[0] ?? null);
    this.set({ selectedLeaderId: leaderId, selectedPlaylistLabel: label });
  }

  /** The playlists offered by the currently selected leader: the dated ones
   *  newest first (labels are `YYYY.MM.DD` date strings, so a reverse string sort
   *  is by date), then the named personal lists (see common/personal-playlists) by
   *  name. `text` is what the option shows. */
  leaderPlaylistOptions(): { label: string; text: string; personal: boolean }[] {
    const playlists = this.state.leaderProfiles.find((p) => p.leaderId === this.state.selectedLeaderId)?.playlists ?? [];
    const dated = playlists.filter((pl) => !isPersonalPlaylist(pl)).sort((a, b) => -a.label.localeCompare(b.label));
    const personalLists = playlists
      .filter((pl) => isPersonalPlaylist(pl))
      .map((pl) => ({ label: pl.label, text: hasPersonalLabel(pl.label) ? playlistDisplayLabel(pl.label) : `${PERSONAL_LIST_ICON} ${pl.label}` }))
      .sort((a, b) => a.text.localeCompare(b.text, undefined, { sensitivity: "base" }));
    return [...dated.map((pl) => ({ label: pl.label, text: pl.label, personal: false })), ...personalLists.map((pl) => ({ ...pl, personal: true }))];
  }

  /** The song of a playlist row is shown in another version than the row was
   *  made with (see PlaylistEntry.rev). The displayed song is compared as shown
   *  (a followed host's text); the others as this view knows them: the
   *  database, or the songs loaded so far. Unknown songs get no mark. */
  playlistEntryRevision(entry: PlaylistEntry): PlaylistEntryRevision | null {
    if (!entry.rev) return null;
    const data = this.shownSongData(entry);
    return data?.text ? playlistEntryRevision(entry, shownSongVersion(data.text, data.system)) : null;
  }

  /** The text of the row's song this view shows: the displayed one, or the one it has. */
  private shownSongData(entry: PlaylistEntry): { text?: string; system: SongData["system"] } | undefined {
    const display = this.state.display;
    return display.songId === entry.songId && display.song
      ? { text: display.song, system: display.system }
      : this.api.song.knownSongData?.(entry.songId);
  }

  /** Whether the row shows the version of its song the list was made with
   *  ("shown"), or this view holds it and shows another ("held"). */
  listSongVersionState(entry: PlaylistEntry): "shown" | "held" | null {
    const versions = this.api.song.listVersions;
    if (!versions || !entry.rev) return null;
    if (versions.shown(entry)) return "shown";
    return versions.get(entry) ? "held" : null;
  }

  /** The row's mark of the version it was made with (common/list-song-version-info.ts).
   *  `listVersions`: whether the row may show the list's version (not in a
   *  followed list, where the host chooses). */
  listVersionMark(entry: PlaylistEntry, listVersions = true): ListVersionMark | null {
    if (!entry.rev) return null;
    const state = (listVersions ? this.listSongVersionState(entry) : null) ?? "none";
    const knowsSong = !!this.shownSongData(entry)?.text;
    const revision = state === "shown" ? null : this.playlistEntryRevision(entry);
    return listVersionMark(revision, this.api.song.listVersions?.info(entry), state, knowsSong);
  }

  canSwitchListSongVersion(entry: PlaylistEntry): boolean {
    return !!this.api.song.listVersions?.canSwitch(entry);
  }

  /** Switches the row between its list version and the current one; a row on
   *  show shows the other version at once. */
  async toggleListSongVersion(entry: PlaylistEntry): Promise<void> {
    const versions = this.api.song.listVersions;
    if (!versions?.canSwitch(entry)) return;
    versions.setShown(entry, !versions.shown(entry));
    const display = this.state.display;
    if (display.songId !== entry.songId) return;
    if (this.state.navigationMode === "playlist") {
      const row = resolvePlaylistIndex(this.state.playlist, display.songId, display.playlistIndex);
      const shown = this.state.playlist[row];
      if (shown?.rev === entry.rev) await this.projectEntry(shown, undefined, true, row, false);
    } else if (this.state.navigationMode === "archive" && this.state.archiveIndex !== null) {
      const row = this.state.archiveIndex;
      const shown = this.selectedLeaderEntries()[row];
      if (shown?.songId === entry.songId && shown.rev === entry.rev) await this.loadLocalEntry(shown, false, undefined, row);
    }
  }

  /** The list versions of the leader list in view and of the working list (the
   *  user's own leader), once the rows settle. */
  private scheduleListVersionsRefresh(): void {
    if (!this.api.song.listVersions || this.disposed) return;
    if (this.listVersionsTimer) clearTimeout(this.listVersionsTimer);
    this.listVersionsTimer = setTimeout(() => {
      this.listVersionsTimer = undefined;
      const versions = this.api.song.listVersions;
      if (!versions || this.disposed) return;
      const asks: { leaderId: string; entries: PlaylistEntry[]; workingList?: boolean }[] = [];
      if (this.state.selectedLeaderId) asks.push({ leaderId: this.state.selectedLeaderId, entries: this.selectedLeaderEntries() });
      // The working list: a followed host's while following one (the adapter asks that host).
      asks.push({ leaderId: this.state.leader?.id ?? "", entries: this.state.playlist, workingList: true });
      const { canControlDisplay, leaderModeAvailable } = this.state.capabilities;
      const key = asks
        .map(({ leaderId, entries }) => `${leaderId}=${entries.map((entry) => `${entry.songId}:${entry.rev ?? ""}`).join(",")}`)
        .join(";");
      // A right granted later (leading a followed host) asks again.
      const askedKey = `${canControlDisplay}/${leaderModeAvailable}|${key}`;
      if (askedKey === this.listVersionsAsked) return;
      this.listVersionsAsked = askedKey;
      for (const { leaderId, entries, workingList } of asks) {
        if (entries.some((entry) => entry.rev))
          void versions.refresh(leaderId, entries, workingList ? { workingList } : undefined).catch(() => undefined);
      }
    }, LIST_VERSIONS_REFRESH_DELAY_MS);
  }

  /** The songs of the currently selected leader + dated playlist (the rows the
   *  picker shows for "pick items"). Empty when nothing is selected. */
  selectedLeaderEntries(): PlaylistEntry[] {
    return selectedLeaderEntriesOf(this.state);
  }

  /** Choose a leader in the picker; resets the date to that leader's newest. */
  selectLeader(leaderId: string): void {
    const labels = this.leaderProfilesFor(leaderId);
    this.set({ selectedLeaderId: leaderId, selectedPlaylistLabel: labels[0] ?? null, leaderFilterText: "" });
  }

  /** Choose a dated playlist (the date select). */
  selectLeaderDate(label: string): void {
    this.set({ selectedPlaylistLabel: label });
  }

  canManageStoredPlaylists(profile: LeaderDBProfile): boolean {
    return profile.access === "own" && profile.updateable !== false && !!this.api.playlist.changeStoredPlaylist;
  }

  async changeStoredPlaylist(leaderId: string, label: string, expectedVersion: number, change: StoredPlaylistChange): Promise<string> {
    const api = this.api.playlist;
    const profile = this.state.leaderProfiles.find((candidate) => candidate.leaderId === leaderId);
    if (!profile || !this.canManageStoredPlaylists(profile) || !api.changeStoredPlaylist) return "NOT_FOUND";
    if (profile.version !== expectedVersion) return "CONFLICT";
    const playlist = profile.playlists.find((candidate) => candidate.label === label);
    if (!playlist) return "NOT_FOUND";
    const result = await api.changeStoredPlaylist(profile, playlist, change);
    if (result === "OK" && change.kind === "rename" && this.state.selectedLeaderId === leaderId && this.state.selectedPlaylistLabel === label) {
      this.selectLeaderDate(personalLabel(change.name));
    }
    if (result === "OK" || result === "CONFLICT") await this.loadLeaderPlaylists();
    return result;
  }

  /** Set the local filter over the selected leader's playlists (leaderlists mode). */
  setLeaderFilterText(text: string): void {
    this.set({ leaderFilterText: text });
  }

  /** The picker's leader options grouped for the select: the user's own synced
   *  leaders first, then the leaders of the user's group circle (every list,
   *  read-only), then the other leaders' public lists; the last two sorted by
   *  name. The cloud tags the latter two with `visibility`; an untagged
   *  profile that is not `access: "own"` counts as public. */
  groupedLeaderProfiles(): { own: LeaderDBProfile[]; group: LeaderDBProfile[]; public: LeaderDBProfile[] } {
    const byName = (a: LeaderDBProfile, b: LeaderDBProfile) => a.leaderName.localeCompare(b.leaderName);
    const others = this.state.leaderProfiles.filter((p) => p.access !== "own");
    return {
      own: this.state.leaderProfiles.filter((p) => p.access === "own"),
      group: others.filter((p) => p.visibility === "group").sort(byName),
      public: others.filter((p) => p.visibility !== "group").sort(byName),
    };
  }

  /** Title matches for the leader filter across the selected leader's ALL dated
   *  playlists, newest playlist first (accent- and case-insensitive). Each match
   *  carries its playlist label so the row can show WHERE the song was found. */
  leaderSearchResults(): { label: string; entry: PlaylistEntry }[] {
    const query = foldSearchText(this.state.leaderFilterText.trim());
    if (!query) return [];
    const profile = this.state.leaderProfiles.find((p) => p.leaderId === this.state.selectedLeaderId);
    const playlists = [...(profile?.playlists ?? [])].sort((a, b) => -a.label.localeCompare(b.label));
    const results: { label: string; entry: PlaylistEntry }[] = [];
    for (const playlist of playlists) {
      for (const entry of playlist.songs) {
        if (foldSearchText(entry.title).includes(query)) results.push({ label: playlist.label, entry });
      }
    }
    return results;
  }

  private leaderProfilesFor(leaderId: string): string[] {
    const playlists = this.state.leaderProfiles.find((p) => p.leaderId === leaderId)?.playlists ?? [];
    return [...playlists].sort((a, b) => -a.label.localeCompare(b.label)).map((pl) => pl.label);
  }

  private findLeaderPlaylistRef(
    rawId: string,
    profiles = this.state.leaderProfiles
  ): { leaderId: string; label: string; entries: PlaylistEntry[] } | undefined {
    const id = rawId.trim();
    if (!id) return undefined;
    const decoded = (() => {
      try {
        return decodeURIComponent(id);
      } catch {
        return id;
      }
    })();
    const candidates = [decoded];
    if (decoded !== id) candidates.push(id);

    const matches = (profile: LeaderDBProfile, label: string, value: string) =>
      value === label ||
      value === `${profile.leaderId}/${label}` ||
      value === `${profile.leaderName}/${label}` ||
      value === `${profile.leaderId}:${label}`;

    for (const value of candidates) {
      for (const profile of profiles) {
        const playlist = profile.playlists.find((pl) => matches(profile, pl.label, value));
        if (playlist) return { leaderId: profile.leaderId, label: playlist.label, entries: playlist.songs };
      }
    }
    return undefined;
  }

  private async openInitialPlaylist(config: ClientConfig): Promise<void> {
    const listId = config.initialPlaylistId?.trim();
    if (!listId) return;
    await this.loadLeaderPlaylists();
    const ref = this.findLeaderPlaylistRef(listId);
    if (!ref) {
      if (config.initialSongId) await this.selectDatabaseSong(config.initialSongId);
      return;
    }

    const asWorkingList = this.opensInitialPlaylistAsWorkingList(config);
    const entries = asWorkingList ? ref.entries.map(toPlaylistEntry) : ref.entries;
    this.set({
      listMode: asWorkingList ? "playlist" : "leaderlists",
      navigationMode: asWorkingList ? "playlist" : "archive",
      // Also as the working list: the leader-lists picker then shows the source.
      selectedLeaderId: ref.leaderId,
      selectedPlaylistLabel: ref.label,
      optionsOpen: true,
    });

    const byIndex =
      typeof config.initialPlaylistIndex === "number" && config.initialPlaylistIndex >= 0 && config.initialPlaylistIndex < entries.length
        ? entries[config.initialPlaylistIndex]
        : undefined;
    const bySong = config.initialSongId ? entries.find((entry) => entry.songId === config.initialSongId) : undefined;
    // The linked row when it lists the linked song: one song may be listed more than once.
    const entry = (byIndex && byIndex.songId === config.initialSongId ? byIndex : undefined) ?? bySong ?? byIndex ?? entries[0];
    const row = entry ? entries.indexOf(entry) : -1;
    if (!asWorkingList) {
      if (entry) await this.selectArchiveEntry(entry, undefined, row);
      return;
    }
    // Opening a link must not take over a live session of the signed-in account
    // (Rest pushes working-list and song changes to it): the list and the linked
    // song stay on this client until the user's own next change publishes them.
    await this.api.playlist.setPlaylist(entries, { publish: false });
    this.setWorkingListSource(ref.leaderId, ref.label);
    if (!entry) return;
    this.set({ hotkeySongId: null });
    await this.projectEntry(entry, undefined, false, row);
  }

  /** A shared list link opens as the working list where that list is this
   *  client's own and still empty — a fresh standalone App document, whose
   *  working list starts empty every time. Never for a follower or a watching
   *  App (their list mirrors the leader's), never over an existing list, and
   *  never in-process: the Direct adapter's list and display are its host's, so
   *  it cannot keep the opened list off the live projection. */
  private opensInitialPlaylistAsWorkingList(config: ClientConfig): boolean {
    const { canControlDisplay, canEditWorkingPlaylist } = this.state.capabilities;
    return (
      this.api.mode === "App" &&
      this.api.storageScope === "remote" &&
      !config.follow &&
      !isAppFollowingSession(this.state) &&
      canControlDisplay &&
      canEditWorkingPlaylist &&
      this.state.playlist.length === 0
    );
  }

  /** Replace the working playlist wholesale with the selected leader playlist
   *  (legacy replaceCurrentPlaylistWithSelected) and return to the song view. */
  async replaceWithLeaderPlaylist(): Promise<void> {
    const entries = this.selectedLeaderEntries();
    if (!entries.length) return;
    // Legacy replacePlaylist → confirm("overwrite") before clobbering the working list.
    if (!(await this.confirm("overwrite"))) return;
    const next = entries.map(toPlaylistEntry);
    const { selectedLeaderId, selectedPlaylistLabel } = this.state;
    await this.setPlaylist(next);
    this.setWorkingListSource(selectedLeaderId, selectedPlaylistLabel);
    this.setNavigationMode("playlist");
    // If the projected song isn't part of the freshly loaded list, jump to its
    // first song (legacy replaceCurrentPlaylistWithSelected returned to the song
    // view on the new list). Only when this client may drive the display.
    const currentId = this.state.display.songId;
    if (this.state.capabilities.canControlDisplay && !next.some((entry) => entry.songId === currentId)) {
      await this.selectPlaylistEntry(next[0]);
    }
  }

  /** Add a database/search result to the end of the working playlist, or remove
   *  it if already present — the legacy add-checkbox toggle. */
  async togglePlaylistEntry(song: SongEntry | SongFound | PlaylistEntry): Promise<void> {
    const list = this.state.playlist;
    const index = list.findIndex((entry) => entry.songId === song.songId);
    const next = index >= 0 ? list.filter((_, i) => i !== index) : [...list, toPlaylistEntry(song)];
    await this.setPlaylist(next);
  }

  /** Patch one working-playlist row (title/transpose/capo/instructions). */
  async updatePlaylistEntry(index: number, patch: Partial<Pick<PlaylistEntry, "title" | "transpose" | "capo" | "instructions">>): Promise<void> {
    if (index < 0 || index >= this.state.playlist.length) return;
    const next = this.state.playlist.slice();
    next[index] = { ...next[index], ...patch };
    await this.setPlaylist(next);
  }

  /** Move a working-playlist row from one position to another (drag reorder).
   *  Indices are into the current snapshot; out-of-range moves are ignored. */
  async reorderPlaylist(from: number, to: number): Promise<void> {
    const list = this.state.playlist.slice();
    if (from < 0 || from >= list.length) return;
    const [item] = list.splice(from, 1);
    const target = Math.max(0, Math.min(to, list.length));
    list.splice(target, 0, item);
    await this.setPlaylist(list);
  }

  /** Remove the working-playlist row at the given index (trash drop). */
  async removeFromPlaylist(index: number): Promise<void> {
    if (index < 0 || index >= this.state.playlist.length) return;
    await this.setPlaylist(this.state.playlist.filter((_, i) => i !== index));
  }

  // ── options panel ────────────────────────────────────────────────────────────

  toggleOptions(open?: boolean): void {
    this.set({ optionsOpen: open ?? !this.state.optionsOpen, optionsStrip: false, hotkeySongId: null, hotkeyActiveControl: null });
  }

  /** The pull-down blind's stage: rolled up, only the button rows down, or the whole panel. */
  setOptionsStage(stage: OptionsStage): void {
    if (stage === "full") {
      if (!this.state.optionsOpen) this.toggleOptions(true);
      return;
    }
    this.set({ optionsOpen: false, optionsStrip: stage === "strip", hotkeySongId: null, hotkeyActiveControl: null });
  }

  /** A tap on the blind's grip: rolled up → button rows → whole panel → rolled up.
   *  Rolled up, `clientViewOptionsGripTap` may open the whole panel at once (by
   *  default in the landscape layout). */
  advanceOptionsStage(): void {
    const stage: OptionsStage = this.state.optionsOpen ? "full" : this.state.optionsStrip ? "strip" : "closed";
    const mode = normalizeOptionsGripTap(readPersistedSettings().clientViewOptionsGripTap);
    this.setOptionsStage(optionsGripTapTarget(stage, mode, isWidePaneViewport()));
  }

  /** Open/close options from the configurable input layer. Closing commits the
   * keyboard-selected song just like the legacy Home action did; on a wide pane the
   * panel stays open unless `clientViewKeepOptionsOpenInLandscape` is off. Pointer
   * clicks keep their immediate projection behaviour through {@link toggleOptions}. */
  async hotkeyToggleOptions(isCurrent: () => boolean = () => true): Promise<void> {
    if (!this.state.optionsOpen) {
      const songId = this.state.display.songId || null;
      const hotkeyRowIndex = songId ? viewedRowIndex(this.state, visibleListRows(this.state)) : -1;
      this.set({ optionsOpen: true, hotkeySongId: songId, hotkeyRowIndex: hotkeyRowIndex >= 0 ? hotkeyRowIndex : null, hotkeyActiveControl: null });
      return;
    }
    const songId = this.state.hotkeySongId;
    const rows = visibleListRows(this.state);
    const index = songId ? cursorRowIndex(this.state, rows) : -1;
    const row = index >= 0 ? rows[index] : undefined;
    // The viewed row itself (not merely its song: one song may be listed more than once).
    const viewed = index >= 0 && index === viewedRowIndex(this.state, rows);
    const listMode = this.state.listMode;
    const filteredDatabase = !!this.state.searchText.trim();
    // The side-by-side (wide) layout may keep the panel open: the user can switch it off in the client view settings.
    const keepOpen = isWidePaneViewport() && readPersistedSettings().clientViewKeepOptionsOpenInLandscape !== false;
    this.set({ optionsOpen: keepOpen, optionsStrip: false, hotkeyActiveControl: null, hotkeySongId: null });
    if (!songId || !row || viewed) return;
    const lifecycle = this.lifecycleToken;
    await this.showListRow(row, listMode, filteredDatabase, () => this.lifecycleToken === lifecycle && isCurrent());
  }

  /** Shows a row of the options-panel list exactly as clicking it would; true when it landed. */
  private showListRow(row: ListRow, listMode: ListMode, filteredDatabase: boolean, shouldApply: () => boolean): Promise<boolean> {
    if (listMode === "playlist") return this.selectPlaylistEntry(row as PlaylistEntry, shouldApply);
    if (listMode === "leaderlists") return this.selectArchiveEntry(row as PlaylistEntry, shouldApply);
    if (filteredDatabase) return this.selectFilteredSong(row.songId, shouldApply);
    return this.selectDatabaseSong(row.songId, shouldApply);
  }

  /**
   * Runs a hardware command on the preselected song of the options panel (see
   * {@link preselectionPlan}). Returns the value the hardware feedback shows, or
   * false when nothing happened.
   */
  async executePreselectionCommand(
    command: PreselectionCommand,
    isCurrent: () => boolean = () => true
  ): Promise<{ value: string | number | boolean } | false> {
    if (this.disposed || !isCurrent() || isFollowerView(this.state) || !validateCommand("client-view", command).ok) return false;
    const plan = preselectionPlan(this.state, command);
    if (!plan) return false;
    // The command may outlive its moment (a view or profile switch, a newer
    // selection, a moved cursor): nothing of it lands after that, nor its feedback.
    const lifecycle = this.lifecycleToken;
    const current = () => !this.disposed && this.lifecycleToken === lifecycle && isCurrent();
    const cursor = this.state.hotkeySongId;
    const cursorRow = this.state.hotkeyRowIndex;
    const cursorUnmoved = () => this.state.optionsOpen && this.state.hotkeySongId === cursor && this.state.hotkeyRowIndex === cursorRow;
    switch (plan.kind) {
      case "show": {
        const landed = await this.showListRow(plan.row, this.state.listMode, !!this.state.searchText.trim(), current);
        return landed ? { value: plan.row.title } : false;
      }
      case "add":
        await this.setPlaylist([...this.state.playlist, toPlaylistEntry(plan.row)]);
        return current() ? { value: true } : false;
      case "remove":
        await this.removeFromPlaylist(plan.index);
        if (!current()) return false;
        // Only a cursor nobody moved meanwhile follows to the removed row's neighbour.
        if (cursorUnmoved()) this.set({ hotkeySongId: plan.cursor?.songId ?? null, hotkeyRowIndex: plan.cursor?.row ?? null });
        return { value: false };
      case "move":
        await this.reorderPlaylist(plan.from, plan.to);
        if (!current()) return false;
        // The cursor goes with the moved row (in the unfiltered list its index is the playlist's).
        if (cursorUnmoved() && cursor) this.set({ hotkeyRowIndex: visibleListRows(this.state) === this.state.playlist ? plan.to : null });
        return { value: `${plan.to + 1}/${this.state.playlist.length}` };
      case "update":
        await this.updatePlaylistEntry(plan.index, plan.patch);
        return current() ? { value: "transpose" in plan.patch ? plan.patch.transpose : plan.patch.capo } : false;
    }
  }

  /** Move the preselected row in the list that is currently visible without
   * projecting it until the options panel is closed. */
  hotkeyMoveSongSelection(next: boolean): void {
    const rows = visibleListRows(this.state);
    if (!rows.length) return;
    const currentIndex = cursorRowIndex(this.state, rows);
    const index = currentIndex < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, currentIndex + (next ? 1 : -1)));
    this.set({ hotkeySongId: rows[index].songId, hotkeyRowIndex: index });
  }

  private hotkeyControls(): ClientViewHotkeyControl[] {
    if (this.state.optionsOpen) {
      const controls: ClientViewHotkeyControl[] = ["chord-box", "chord-mode", "no-sec-chord-dup", "subscript", "auto-tone"];
      if (canUseHighlightLamp(this.state)) controls.push("highlight");
      controls.push("bb", "simplified", "max-text", "theme");
      return controls;
    }
    const controls: ClientViewHotkeyControl[] = this.widePane ? ["fullscreen", "instructions", "capo"] : ["instructions", "capo"];
    if (!isFollowerView(this.state)) controls.push("transpose");
    if (showsNetworkIndicator(this.state)) controls.push("network");
    if (!this.widePane) controls.push("fullscreen");
    return controls;
  }

  hotkeySelectControl(next: boolean, wrap = false): void {
    const controls = this.hotkeyControls();
    if (!controls.length) return;
    const currentIndex = this.state.hotkeyActiveControl ? controls.indexOf(this.state.hotkeyActiveControl) : -1;
    let index = currentIndex + (next ? 1 : -1);
    if (currentIndex < 0) index = 0;
    if (wrap) index = (index + controls.length) % controls.length;
    else index = Math.max(0, Math.min(controls.length - 1, index));
    this.set({ hotkeyActiveControl: controls[index] });
  }

  /** NumLock-on legacy semantics: discard the old selection, then select the
   * first available control in whichever view is active. */
  hotkeySelectFirstControl(): void {
    this.set({ hotkeyActiveControl: this.hotkeyControls()[0] ?? null });
  }

  hotkeyClearControl(): void {
    this.set({ hotkeyActiveControl: null });
  }

  /** Toggle/cycle the selected control, or adjust a selectable numeric setting.
   * Direction 0 is the legacy "activate / cycle" operation. */
  hotkeyChangeControl(direction: -1 | 0 | 1): void {
    const control = this.state.hotkeyActiveControl;
    if (!control) return;
    const s = this.state.displaySettings;
    switch (control) {
      case "chord-box": {
        const order: ChordBoxKind[] = ["", "GUITAR", "PIANO", "NO_CHORDS"];
        const step = direction || 1;
        this.setDisplaySetting("chordBoxType", order[(order.indexOf(s.chordBoxType) + step + order.length) % order.length]);
        break;
      }
      case "chord-mode": {
        const step = direction || 1;
        const currentIndex = Math.max(
          0,
          CHORD_MODES.findIndex((mode) => mode.value === s.chordMode)
        );
        const lastIndex = CHORD_MODES.length - 1;
        const index = direction === 0 ? (currentIndex + 1) % CHORD_MODES.length : Math.max(0, Math.min(lastIndex, currentIndex + step));
        this.setDisplaySetting("chordMode", CHORD_MODES[index].value);
        break;
      }
      case "no-sec-chord-dup":
        this.setDisplaySetting("noSecChordDup", !s.noSecChordDup);
        break;
      case "subscript":
        this.setDisplaySetting("subscript", !s.subscript);
        break;
      case "auto-tone":
        this.setDisplaySetting("autoTone", !s.autoTone);
        break;
      case "bb":
        this.setDisplaySetting("bb", !s.bb);
        break;
      case "simplified":
        this.setDisplaySetting("simplified", !s.simplified);
        break;
      case "max-text":
        this.setDisplaySetting("maxText", !s.maxText);
        break;
      case "theme": {
        const order: DarkMode[] = ["auto", "light", "dark"];
        const step = direction || 1;
        const index = (order.indexOf(this.state.themeSetting) + step + order.length) % order.length;
        writeThemeSetting(order[index]);
        this.syncTheme();
        break;
      }
      case "highlight":
        this.toggleHighlight();
        break;
      case "instructions":
        // Hotkeys keep the legacy on/off; off returns to the wand's last comments choice.
        this.toggleInstructions();
        break;
      case "capo": {
        if (!s.useCapo) {
          if (direction >= 0) this.setDisplaySetting("useCapo", true);
          break;
        }
        if (direction < 0 && this.state.capo <= -1) {
          this.setDisplaySetting("useCapo", false);
          break;
        }
        const value = Math.max(-1, Math.min(11, this.state.capo + (direction || 1)));
        void this.previewCapo(value).then(() => this.commitCapo());
        break;
      }
      case "transpose": {
        const value = Math.max(-11, Math.min(11, this.state.transpose + (direction || 1)));
        void this.previewTranspose(value).then(() => this.commitTranspose());
        break;
      }
      case "network":
        void this.reconnect();
        break;
      case "fullscreen":
        void this.toggleFullScreen();
        break;
    }
  }

  /** Flip leader mode (legacy chkAdmin). Persisted via the snapshot; the API
   *  folds it into the effective control capabilities (where the right exists). */
  toggleLeaderMode(on?: boolean): void {
    const next = on ?? !this.state.leaderMode;
    this.set({ leaderMode: next });
    this.api.setLeaderMode(next);
  }

  /** Navigate to the serving host's net-display page — the follower's "open
   *  netdisplay" button (legacy btnNetDisplay → `${webRoot}/netdisplay?leader=…`).
   *  Only the host webservers expose this route, i.e. Client follower view. */
  openNetDisplay(): void {
    const url = this.api.session.netDisplayUrl();
    if (url && typeof window !== "undefined") window.location.assign(url);
  }

  openZoomDialog(): void {
    this.set({ zoomDialogOpen: true });
  }

  closeZoomDialog(): void {
    this.set({ zoomDialogOpen: false });
  }

  /** The `zoom-settings` hardware command. With the options panel open the zoom
   *  panel appears under its zoom button, otherwise floating over the song. */
  zoomSettingsCommand(op: "toggle" | "on" | "off"): void {
    const open = op === "toggle" ? !this.state.zoomDialogOpen : op === "on";
    if (open) this.openZoomDialog();
    else this.closeZoomDialog();
  }

  async toggleFullScreen(): Promise<void> {
    const isFullScreen = await this.api.device.toggleFullScreen();
    this.set({ isFullScreen });
  }

  // ── more-menu actions ──────────────────────────────────────────────────────────

  /** Show the About dialog (version + license references), mirroring the legacy
   *  client's in-app about box rather than navigating away to the website. */
  openAbout(): void {
    this.set({ aboutOpen: true });
  }

  closeAbout(): void {
    this.set({ aboutOpen: false });
  }

  /** Show the settings profiles dialog (switch / create / edit profiles). */
  openSettingsProfiles(): void {
    this.set({ settingsProfilesOpen: true });
  }

  closeSettingsProfiles(): void {
    this.set({ settingsProfilesOpen: false });
  }

  get message(): MessageApi {
    return this.api.message;
  }

  /** The app around a page served by a host has a window with its own Bibles and messages too. */
  openMessageDialog(): void {
    if (!this.api.message.openAppWindow()) this.set({ messageDialogOpen: true });
  }

  closeMessageDialog(): void {
    this.set({ messageDialogOpen: false });
  }

  // ── save the working playlist (More → Save list) ─────────────────────────────

  private saveDialogRequest = 0;
  /** Where the working playlist came from, unless the host app keeps it (PlaylistApi.playlistSource). */
  private workingListSource: PlaylistPlace | null = null;

  /** The working playlist was loaded from, or saved to, this stored list. */
  private setWorkingListSource(leaderId: string | null, label: string | null | undefined, savedOn?: Date): void {
    const stored = this.state.leaderProfiles.find((profile) => profile.leaderId === leaderId)?.playlists.find((list) => list.label === label);
    const date = savedOn ?? (stored?.scheduled != null ? new Date(stored.scheduled) : parseScheduleDate(label));
    if (!leaderId || !label || !date || Number.isNaN(date.getTime())) {
      this.workingListSource = null;
      return;
    }
    const source = { leaderId, scheduledAt: date.getTime(), label };
    this.workingListSource = source;
    this.api.playlist.setPlaylistSource?.(source);
  }

  /** What saving the working playlist with the songs' current versions changes. The
   *  songs this view has not seen yet are loaded first; one that cannot be keeps its version. */
  private async planSaveVersions(): Promise<PlaylistVersionRefresh> {
    const { song } = this.api;
    const entries = this.state.playlist;
    const texts = new Map<string, { text?: string; system: SongData["system"] } | undefined>();
    await Promise.all(
      [...new Set(entries.filter((entry) => entry.rev).map((entry) => entry.songId))].map(async (songId) => {
        texts.set(songId, song.knownSongData?.(songId) ?? (await song.getSongData(songId).catch(() => undefined)));
      })
    );
    return planVersionRefresh(
      entries,
      (entry) => {
        const data = texts.get(entry.songId);
        return data?.text ? shownSongVersion(data.text, data.system) : null;
      },
      (entry) => !!song.listVersions?.shown(entry)
    );
  }

  /** Opens the save dialog for the leader the adapter saves to and reads that
   *  leader's stored lists, so the dialog shows which days and names exist. */
  async openSaveDialog(): Promise<void> {
    const target = this.state.capabilities.canPersistPlaylist ? (this.api.playlist.saveTarget?.() ?? null) : null;
    if (!target) return;
    const request = ++this.saveDialogRequest;
    this.set({ saveDialog: { target, loading: true, dates: [], publicDates: [], personal: [], versions: null, source: null } });
    const { playlist } = this.api;
    const source = playlist.playlistSource ? playlist.playlistSource() : this.workingListSource;
    const planned = this.planSaveVersions();
    try {
      const profiles = await playlist.getLeaderPlaylists();
      const versions = await planned;
      if (request !== this.saveDialogRequest) return;
      const profile = profiles.find((candidate) => candidate.leaderId === target.leaderId && !candidate.visibility && candidate.access !== "public");
      const dates: Date[] = [];
      const publicDates: Date[] = [];
      const personal: ClientViewSaveDialog["personal"] = [];
      for (const playlist of profile?.playlists ?? []) {
        const date = playlist.scheduled != null ? new Date(playlist.scheduled) : parseScheduleDate(playlist.label);
        if (!date || Number.isNaN(date.getTime())) continue;
        if (isPersonalScheduleDate(date)) personal.push({ date, name: personalNameFromLabel(playlist.label) });
        else {
          dates.push(date);
          if (playlist.public && staysPublicWhenSaved(playlist.label, date)) publicDates.push(date);
        }
      }
      this.set({ saveDialog: { target, loading: false, dates, publicDates, personal, versions, source } });
    } catch (error) {
      console.warn("ClientViewStore", "Cannot read the stored lists for the save dialog", error);
      const versions = await planned;
      if (request === this.saveDialogRequest && this.state.saveDialog)
        this.set({ saveDialog: { ...this.state.saveDialog, loading: false, versions, source } });
    }
  }

  closeSaveDialog(): void {
    this.saveDialogRequest++;
    this.set({ saveDialog: null });
  }

  /** Saves the working playlist for `date`, as the personal list `personalName`
   *  when given. Answers the adapter's result: "OK" closes the dialog and
   *  reloads the leader lists; "OVERWRITE" means a list exists there (confirm,
   *  then save again with `forced`). `refreshVersions`: with the songs' current versions. */
  async saveWorkingPlaylist(date: Date, personalName: string | undefined, forced: boolean, refreshVersions = false): Promise<string> {
    const dialog = this.state.saveDialog;
    const versionRows = refreshVersions ? dialog?.versions?.rows : undefined;
    const label = personalName === undefined ? formatLocalDateLabel(date) : personalLabel(personalName);
    const result = await this.api.playlist.upload({
      ...(personalName === undefined ? { label } : { personalName }),
      scheduled: date,
      forced,
      ...(versionRows?.length ? { versionRows } : {}),
    });
    if (result === "OK") {
      if (dialog) this.setWorkingListSource(dialog.target.leaderId, label, date);
      this.closeSaveDialog();
      void this.loadLeaderPlaylists();
    }
    return result;
  }

  // ── confirmation dialog (legacy `confirm(anim)`) ─────────────────────────────────

  /** Show the animated-SVG confirmation popup and resolve true on OK, false on
   *  cancel/dismiss. `anim` is the legacy images/<anim>.svg message name (e.g.
   *  "erase", "overwrite"). Mirrors praiseprojector.ts `confirm()`. */
  confirm(anim: string): Promise<boolean> {
    // Defensive: if one is somehow already open, dismiss it as cancelled first.
    this.confirmResolver?.(false);
    return new Promise<boolean>((resolve) => {
      this.confirmResolver = resolve;
      this.set({ confirmAnim: anim });
    });
  }

  /** Resolve the open confirmation dialog (OK = true; Cancel / backdrop / Esc =
   *  false) and close it. */
  resolveConfirm(ok: boolean): void {
    const resolve = this.confirmResolver;
    this.confirmResolver = null;
    this.set({ confirmAnim: null });
    resolve?.(ok);
  }

  /** Ask a plain yes/no question (localized by the dialog) and resolve true on OK.
   *  The animated confirm above has no room for one-off wording. `confirmKey`
   *  labels the OK button (default "Continue"); `danger` paints it red; `note` is
   *  a localized paragraph after the question. */
  confirmMessage(
    titleKey: StringKey,
    messageKey: StringKey,
    options: { confirmKey?: StringKey; danger?: boolean; values?: string[]; note?: string } = {}
  ): Promise<boolean> {
    this.confirmTextResolver?.(false);
    return new Promise<boolean>((resolve) => {
      this.confirmTextResolver = resolve;
      this.set({ confirmText: { titleKey, messageKey, ...options } });
    });
  }

  /** Resolve the open text confirmation (OK = true; Cancel / backdrop / Esc =
   *  false) and close it. */
  resolveTextConfirm(ok: boolean): void {
    const resolve = this.confirmTextResolver;
    this.confirmTextResolver = null;
    this.set({ confirmText: null });
    resolve?.(ok);
  }

  /** Open an external URL through the host (external browser on native shells). */
  openExternalUrl(url: string): void {
    this.api.device.openExternal(url);
  }

  getThirdPartyLicenseSections(): Promise<LicenseSection[]> {
    return this.api.device.getThirdPartyLicenseSections();
  }

  getDeviceInfo(): Promise<DeviceInfo | null> {
    return this.api.device.getDeviceInfo();
  }

  /** Navigate from the focused client view to the full multi-panel editor. */
  openFullEditor(): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage?.setItem("pp-show-client-view", "0");
    } catch {
      /* storage may be unavailable — navigation still works */
    }
    window.location.assign(this.fullEditorUrl);
  }

  /** Leave a borrowed entry — a locked session, or a shared link opened natively —
   *  through the native host home when available, falling back to the web
   *  full-editor/start route for online sessions.
   *
   *  Both routes REPLACE this document, so a mounted editor's draft would go with
   *  it; the full view guards its own switch the same way (clientViewSwitchGuard).
   */
  async returnHome(): Promise<void> {
    if (hasUnsavedChanges() && !(await this.confirmMessage("UnsavedChanges", "AskLeaveViewWithUnsavedChanges"))) return;
    if (this.state.capabilities.hasHostHome) {
      // This entry was someone else's view, not a change of heart about which UI
      // the user prefers — so ask the arriving document for the app's own client
      // view instead of rewriting the stored preference here. That document also
      // owns the decision to fall back to the full view (an empty local database
      // has nothing for a client view to show).
      requestOwnClientViewOnHome();
      this.api.device.goHome();
      return;
    }
    if (this.state.capabilities.canReturnHome) this.openFullEditor();
  }

  /** Terminate the app on hosts that support it (gated by state.canExit). */
  async exitApp(): Promise<void> {
    try {
      await this.api.device.exit?.();
    } catch (error) {
      // Native exit normally destroys the runtime. If its bridge rejects instead,
      // keep the event-handler promise handled and leave a diagnostic behind.
      console.warn("ClientView", "Native app exit failed", error);
    }
  }

  setDisplaySetting<K extends keyof DisplaySettings>(key: K, value: DisplaySettings[K]): void {
    this.set({
      displaySettings:
        key === "chordBoxType" ? chordSettings(this.state.displaySettings, value as ChordBoxKind) : { ...this.state.displaySettings, [key]: value },
    });
  }

  /** Direct hardware actions have their own semantics; legacy focus-based hotkeys stay intact. */
  async executeDirectInputCommand(command: DirectClientCommand, isCurrent: () => boolean = () => true): Promise<boolean> {
    if (this.disposed || !isCurrent() || !validateCommand("client-view", command).ok) return false;
    if (command.action === "transpose" && isViewingRemoteDisplay(this.state)) return false;
    const change = directCommandChange(this.state, command);
    if (Object.keys(change).length === 0) return false;
    const lifecycle = this.lifecycleToken;
    const songId = this.state.display.songId;
    const projectedId = this.api.display.getCurrent().songId;
    // Adapters re-emit an equal network state on every poll; only a real
    // status/transport change ends the command's target.
    const networkKey = (state: ClientViewState) => `${state.network.status}|${state.network.transport ?? ""}`;
    const network = networkKey(this.state);
    const current = () =>
      !this.disposed &&
      this.lifecycleToken === lifecycle &&
      isCurrent() &&
      this.state.display.songId === songId &&
      this.api.display.getCurrent().songId === projectedId &&
      networkKey(this.state) === network &&
      (command.action !== "transpose" || !isViewingRemoteDisplay(this.state));
    const { transpose, capo, ...localChange } = change;
    if (Object.keys(localChange).length) this.set(localChange);
    if (transpose !== undefined) {
      await this.previewTranspose(transpose);
      if (current()) await this.commitTranspose();
    }
    if (capo !== undefined) {
      // A follower's capo is a local preference, even when a Direct/PPD adapter exists.
      if (isViewingRemoteDisplay(this.state)) this.set({ capo, display: { ...this.state.display, capo } });
      else {
        await this.previewCapo(capo);
        if (current() && !isViewingRemoteDisplay(this.state)) await this.commitCapo();
      }
    }
    return current();
  }

  /** Change one option of the view set in effect (see {@link activeSongView}). A
   *  finer set not stored yet starts as a copy of the set it fell back to. */
  setSongViewOption<K extends keyof SongViewOptions>(key: K, value: SongViewOptions[K]): void {
    const settings = this.state.displaySettings;
    const context = this.state.songViewContext;
    const mode = songViewMode(settings);
    const view = { ...resolveSongView(settings, mode, context), [key]: value };
    this.set({ displaySettings: withSongView(settings, mode, context, view) });
  }

  /** Re-read the view set split from the settings (the orientation follows the viewport's resize events). */
  private syncSongViewContext(): void {
    const next = readSongViewContext(this.state.songViewContext.landscape);
    const current = this.state.songViewContext;
    if (
      next.perMode !== current.perMode ||
      next.perOrientation !== current.perOrientation ||
      next.fontPerOrientation !== current.fontPerOrientation ||
      next.landscape !== current.landscape
    )
      this.set({ songViewContext: next });
  }

  /** Selecting a sizing mode also makes the zoomed song view active. */
  setZoomSizingMode(zoomSizingMode: ZoomSizingMode): void {
    this.setZoomMode(zoomSizingMode);
  }

  /** Atomically select a zoom sizing mode, or turn zoom sizing off. */
  setZoomMode(zoomSizingMode: ZoomSizingMode | null): void {
    this.set({
      displaySettings: {
        ...this.state.displaySettings,
        maxText: zoomSizingMode !== null,
        ...(zoomSizingMode === null ? {} : { zoomSizingMode }),
      },
    });
  }

  /** Gesture-only font adjustment: never activates or changes the sizing mode. */
  adjustManualZoomFontSize(delta: number): void {
    const settings = this.state.displaySettings;
    if (!settings.maxText || settings.zoomSizingMode !== "MANUAL") return;
    const context = this.state.songViewContext;
    this.set({ displaySettings: withZoomFontSize(settings, context, clampZoomFontSize(resolveZoomFontSize(settings, context) + delta)) });
  }

  /** Pinch/wheel zoom is an explicit user override of every automatic fit mode. */
  setManualZoomFontSize(fontSize: number): void {
    const settings: DisplaySettings = { ...this.state.displaySettings, maxText: true, zoomSizingMode: "MANUAL" };
    this.set({ displaySettings: withZoomFontSize(settings, this.state.songViewContext, clampZoomFontSize(fontSize)) });
  }

  /** Cycle the chord-box mode: none → guitar → piano → no-chords (legacy order). */
  cycleChordBox(): void {
    const order: ChordBoxKind[] = ["", "GUITAR", "PIANO", "NO_CHORDS"];
    const current = this.state.displaySettings.chordBoxType;
    this.setDisplaySetting("chordBoxType", order[(order.indexOf(current) + 1) % order.length]);
  }

  /** Cycle the SHARED light/dark preference auto → light → dark (the original's
   *  switchDarkMode order). Writes the `pp-settings.theme` key the full view also
   *  owns, so the choice stays in lockstep across both views. */
  cycleDarkMode(): void {
    const order: DarkMode[] = ["auto", "light", "dark"];
    const next = order[(order.indexOf(this.state.themeSetting) + 1) % order.length];
    writeThemeSetting(next);
    this.syncTheme();
  }

  /** Re-read the shared `pp-settings.theme` preference and recompute the effective
   *  dark flag. Called on init, on OS-preference flips, and whenever the full view
   *  (or another tab) changes the theme. */
  private syncTheme(): void {
    const themeSetting = readThemeSetting();
    const isDark = computeIsDark(themeSetting);
    if (themeSetting !== this.state.themeSetting || isDark !== this.state.isDark) {
      this.set({ themeSetting, isDark });
    }
  }

  // ── auth ─────────────────────────────────────────────────────────────────────

  openLoginDialog(): void {
    this.set({ loginDialogOpen: true });
  }

  closeLoginDialog(): void {
    this.set({ loginDialogOpen: false });
  }

  async login(user: string, password: string, keepLoggedIn: boolean): Promise<void> {
    await this.api.auth.login(user, password, keepLoggedIn);
    this.set({ authed: this.api.auth.isAuthed(), leader: this.api.auth.currentLeader() });
  }

  async logout(): Promise<void> {
    await this.api.auth.logout();
    this.set({ authed: false, leader: null });
  }

  // ── sessions ─────────────────────────────────────────────────────────────────

  async openSessionsDialog(): Promise<void> {
    // Match the full view's Sessions button: pressing it again while following a
    // session exits follow mode first. The adapter restores its local display and
    // playlist, and stopWatching() refreshes this store in place before the dialog
    // opens, so no page reload is needed.
    if (isAppFollowingSession(this.state)) {
      await this.stopWatching();
    }

    this.showSessionsDialog();
  }

  /** Open the dialog without changing the session currently being followed.
   *  Public for the tutorial / MCP spotlight, which only explain the dialog; user
   *  actions go through {@link openSessionsDialog}, which leaves follow mode first. */
  showSessionsDialog(): void {
    this.set({
      sessionsDialogOpen: true,
      sessionsDialogStartupHidden: false,
      startupSessionScan: null,
      startupScanMode: null,
      sessionsFoundBadge: false,
    });
  }

  closeSessionsDialog(): void {
    this.set({ sessionsDialogOpen: false, sessionsDialogStartupHidden: false, startupSessionScan: null, startupScanMode: null });
  }

  private openStartupSessionsDialog(token: number): void {
    if (!this.isLifecycleActive(token)) return;
    const mode = autoScanExternalMode(readClientViewAutoScanSessions());
    if (!mode) return; // preference is "off" — no startup scan
    if (!canUseSessions(this.state)) return;
    this.set({
      sessionsDialogOpen: true,
      sessionsDialogStartupHidden: true,
      startupSessionScan: {},
      startupScanMode: mode,
    });
  }

  revealStartupSessionsDialog(): void {
    if (!this.state.sessionsDialogStartupHidden) return;
    this.set({ sessionsDialogStartupHidden: false, startupSessionScan: null, sessionsFoundBadge: false });
  }

  /** Flag that the startup scan found background session(s) whose type is outside
   *  the popup mask (see {@link hasBackgroundSessionsFound}); the hidden dialog
   *  stays hidden and later auto-closes, but the Sessions button keeps the dot. */
  markBackgroundSessionsFound(): void {
    if (!this.state.sessionsDialogStartupHidden) return;
    this.set({ sessionsFoundBadge: true });
  }

  closeStartupSessionsDialogIfHidden(): void {
    if (!this.state.sessionsDialogStartupHidden) return;
    this.closeSessionsDialog();
  }

  updateStartupSessionScanAddress(address: string | undefined): void {
    if (!this.state.sessionsDialogStartupHidden) return;
    this.set({ startupSessionScan: { address } });
  }

  /** Locally-discovered peers carry a transport-prefixed id; cloud entries are keyed
   *  by leader id. That split is what lets the two discovery legs refresh on their
   *  own schedules without either wiping the other's rows. */
  private static isLocalSessionEntry(session: OnlineSessionEntry): boolean {
    return session.id.startsWith("udp_") || session.id.startsWith("web_");
  }

  /** Replace one discovery leg's rows, preserving the other leg's. */
  private setSessionGroup(next: OnlineSessionEntry[], group: "local" | "cloud"): void {
    const isLocal = ClientViewStore.isLocalSessionEntry;
    const retained = this.state.sessions.filter((session) => (group === "local" ? !isLocal(session) : isLocal(session)));
    const merged = new Map(retained.map((session) => [session.id, session]));
    for (const session of next) merged.set(session.id, session);
    this.set({ sessions: [...merged.values()] });
  }

  /**
   * Refresh the locally-discovered (UDP/Nearby) peers. With `address` it also emits a
   * fresh scan round; without one it only republishes what discovery already knows,
   * which is what the change-event subscription uses.
   */
  async refreshLocalSessions(address?: string, options?: { broad?: boolean }): Promise<void> {
    if (address) await this.api.session.scanLocalServers(address, options);
    this.setSessionGroup(await this.api.session.searchExternal("NEARBY"), "local");
  }

  /** Refresh the cloud session list. Runs on its own cadence — a slow or timing-out
   *  cloud request must never hold up local discovery. */
  async refreshOnlineSessions(): Promise<void> {
    this.setSessionGroup(await this.api.session.searchExternal("WEB"), "cloud");
  }

  /** Candidate scan-address options ({ value, label }) + default for the picker. */
  getScanAddresses(): Promise<{ options: { value: string; label: string }[]; default?: string }> {
    return this.api.session.scanAddresses();
  }

  /** Local IPv4 addresses suitable for links shared with another LAN device. */
  getLocalNetworkAddresses(): Promise<string[]> {
    return this.api.session.localNetworkAddresses();
  }

  async watchSession(session: OnlineSessionEntry): Promise<void> {
    await this.api.session.watch(session);
  }

  /** Attach to a discovered session, dispatched by type (PPD/cloud follow, or open a
   *  LAN server's URL) — the found-session selector. See {@link SessionApi.attach}. */
  async attachSession(session: OnlineSessionEntry): Promise<void> {
    await this.api.session.attach(session);
  }

  async stopWatching(): Promise<void> {
    await this.api.session.stopWatching();
    const display = this.api.display.getCurrent();
    this.set({
      display,
      playlist: this.api.playlist.getPlaylist(),
      capabilities: this.api.getCapabilities(),
      transpose: display.transpose,
      capo: display.capo ?? 0,
      highlightOn: false,
      highlightControl: false,
      highlightPending: false,
    });
  }

  /** Begin hosting a local PPD session so nearby devices can follow (legacy
   *  startPpdSession). App mode + a host bridge only (canHostLocalSession). */
  async startLocalSession(): Promise<void> {
    await this.api.session.startLocal();
  }

  /** Stop hosting the local PPD session (legacy stopPpdSession). */
  async stopLocalSession(): Promise<void> {
    await this.api.session.stopLocal();
  }

  async setSessionFeatureEnabled(key: SessionFeatureKey, enabled: boolean): Promise<void> {
    await this.api.session.setFeatureEnabled(key, enabled);
  }

  /** Host an online (cloud) session — register as a leader others can follow. App
   *  mode + authed only (canHostOnlineSession). */
  async startOnlineSession(): Promise<void> {
    await this.api.session.createOnline();
  }

  /** Force an immediate reconnect to the followed server (the legacy goOnline()),
   *  wired to the toolbar network indicator's click. The adapter drives the
   *  network status back through subscribeNetworkState. */
  async reconnect(): Promise<void> {
    await this.api.session.reconnect();
  }
}
