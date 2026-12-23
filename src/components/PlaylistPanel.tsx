import React from "react";
import { useUnsavedChanges } from "../hooks/useUnsavedChanges";
import { useDrop, useDrag } from "react-dnd";
import { Song } from "../../db-common/Song";
import { Playlist } from "../../db-common/Playlist";
import { PlaylistEntry } from "../../db-common/PlaylistEntry";
import { playlistEntryRevision, type PlaylistEntryRevision } from "../../chordpro/playlist-entry-revision";
import {
  applyVersionRefresh,
  continuesPlaylist,
  isPlaylistPlace,
  planVersionRefresh,
  type PlaylistVersionRefresh,
} from "../../chordpro/playlist-version-refresh";
import { getAssetPath } from "../utils/assetPath";
import { hasInstructionTextColours } from "../../chordpro/chordpro_instructions";
import { picturesOfInstructions } from "../../chordpro/instruction-pictures";
import { usePlannedPictures } from "../hooks/usePlannedPictures";
import { openPictureTransfer } from "../services/pictureTransferBridge";
import {
  PlaylistEntry as PlaylistEntryData,
  SongPreference as SongPreferenceData,
  SongPreferenceEntry as SongPreferenceEntryData,
} from "../../common/pp-types";
import InstructionsEditorForm from "./InstructionsEditorForm";
import { Database } from "../../db-common/Database";
import "./PlaylistPanel.css";
import { setAddSongToPlaylist } from "./SongListPanel";
import { Icon, IconType } from "../services/IconService";
import { SectionGenerator, DisplaySettings } from "../utils/SectionGenerator";
import { SectionRenderer } from "../utils/SectionRenderer";
import { useTooltips, TooltipKey } from "../localization/TooltipContext";
import { useLocalization, StringKey } from "../localization/LocalizationContext";
import { useMessageBox, ConfirmOptions } from "../contexts/MessageBoxContext";
import { ScheduleDialog } from "./ScheduleDialog";
import { Leader, type ListSongVersionText } from "../../db-common/Leader";
import {
  chooseListVersion,
  heldListVersion,
  listVersionInfo,
  listVersionSong,
  showsListVersion,
  subscribeListVersionChoices,
} from "../state/listVersionSongs";
import { isUnreachableListVersionMark, listVersionMark, type ListVersionMark } from "../../common/list-song-version-info";
import { ListVersionMarkIcon, listVersionMarkHasText, listVersionMarkText } from "../shared/ListVersionMarkIcon";
import { Settings } from "../types";
import { getCurrentDisplay, updateCurrentDisplay } from "../state/CurrentSongStore";
import { ContextMenu, ContextMenuItem } from "./ContextMenu/ContextMenu";
import { generatePlaylistId } from "../../common/pp-utils";
import { remapPlaylistIndex, resolvePlaylistIndex } from "../../common/playlist-position";
import { cloudApi } from "../../common/cloudApi";
import { buildPlaylistShareUrl, sharePublicLink } from "../services/shareService";
import { staysPublicWhenSaved, unpublishedListNote, unpublishedListSongs } from "../services/publicListNotice";
import { setStoredPlaylistPublic } from "../services/storedPlaylistVisibility";
import { isPersonalScheduleDate } from "../../common/personal-playlists";
import { FileSaveUnsupportedError, saveGeneratedFile } from "../services/fileSave";
import { readPersistedSettings } from "../services/settingsStore";
import { useSettings } from "../hooks/useSettings";
import {
  createPlaylistOrigin,
  STORED_PLAYLIST_CHANGED,
  STORED_PLAYLIST_SAVED,
  readPlaylistPlace,
  writePlaylistPlace,
  type StoredPlaylistSaved,
  updateStoredPlaylistOrigin,
  type StoredPlaylistOriginChange,
  findScheduledPlaylist,
  parsePlaylistOrigin,
  PlaylistOrigin,
  resolvePlaylistOrigin,
  ScheduledPlaylist,
} from "../services/playlistOrigin";

/** Name of the working playlist when it is not loaded from anywhere. */
const WORKING_PLAYLIST_NAME = "CurrentPlaylist";

/** Outcome of a playlist file operation. "pending": the browser's file picker is open
 *  and the playlist is loaded when the user picks a file. */
export type PlaylistFileResult = { status: "done" | "cancelled" | "pending" } | { status: "failed"; error: string };

// DisplayMode enum matching C# SectionListBox.Item.Mode
enum DisplayMode {
  Normal = 0,
  Shrink = 1,
  Crops = 2,
}

const MOBILE_LONG_PRESS_TIMEOUT_MS = 420;
const MOBILE_TOUCH_MOVE_TOLERANCE_PX = 10;
const MOBILE_SIGNIFICANT_DRAG_DISTANCE_PX = 24;
const MOBILE_NATIVE_CONTEXT_MENU_SUPPRESS_MS = 2600;

type MobilePlaylistTouchSession = {
  sourceIndex: number;
  onDragOverDifferentItem: () => void;
};

type PersistedInstructionsEditorState = {
  songId: string;
  index: number;
  instructions: string;
};

let activeMobilePlaylistTouchSession: MobilePlaylistTouchSession | null = null;
let persistedInstructionsEditorState: PersistedInstructionsEditorState | null = null;

function registerMobilePlaylistTouchSession(sourceIndex: number, onDragOverDifferentItem: () => void): void {
  activeMobilePlaylistTouchSession = { sourceIndex, onDragOverDifferentItem };
}

function clearMobilePlaylistTouchSession(sourceIndex?: number): void {
  if (!activeMobilePlaylistTouchSession) return;
  if (sourceIndex !== undefined && activeMobilePlaylistTouchSession.sourceIndex !== sourceIndex) return;
  activeMobilePlaylistTouchSession = null;
}

function notifyMobilePlaylistDragOverDifferentItem(sourceIndex: number): void {
  if (!activeMobilePlaylistTouchSession || activeMobilePlaylistTouchSession.sourceIndex !== sourceIndex) return;
  activeMobilePlaylistTouchSession.onDragOverDifferentItem();
  activeMobilePlaylistTouchSession = null;
}

// Calculate contrasting text color (black or white) based on background luminance
function getContrastTextColor(bgColor: string): string {
  // Parse color - supports hex (#RGB, #RRGGBB) and rgb/rgba formats
  let r = 0,
    g = 0,
    b = 0;

  if (bgColor.startsWith("#")) {
    const hex = bgColor.slice(1);
    if (hex.length === 3) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else if (hex.length >= 6) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    }
  } else if (bgColor.startsWith("rgb")) {
    const match = bgColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (match) {
      r = parseInt(match[1], 10);
      g = parseInt(match[2], 10);
      b = parseInt(match[3], 10);
    }
  }

  // Calculate relative luminance using sRGB formula
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  // Return black for light backgrounds, white for dark backgrounds
  return luminance > 0.5 ? "#000000" : "#ffffff";
}

// Methods exposed for external access
export interface PlaylistPanelMethods {
  selectSongById: (songId: string) => { index: number; item: PlaylistEntry } | null;
  setSelectedIndex: (index: number) => void;
  getSelectedIndex: () => number;
  /** The list's version of the row's song when the row shows it (PlaylistSelectionEvent.listVersion). */
  shownListVersion: (item: PlaylistEntry) => ListSongVersionText | undefined;
  getPreferencesForSongId: (songId: string) => SongPreferenceData | null;
  updatePlaylist: (playlist: PlaylistEntryData[]) => Promise<void>;
  loadScheduledPlaylist: (leaderId: string, scheduledDate: Date, playlist: Playlist) => Promise<void>;
  updatePlaylistItemPreferences: (songId: string, transpose?: number, capo?: number, instructions?: string, row?: number) => Playlist | null;
  getScheduleDate: () => Date | null;
  getPlaylistOrigin: () => PlaylistOrigin | null;
  detachPlaylistOrigin: (origin: PlaylistOrigin) => void;
  getCurrentPlaylist: () => Playlist;
  replacePlaylist: (items: PlaylistEntryData[]) => Promise<void>;
  applyPlaylistEdit: (items: PlaylistEntryData[], sources: readonly (number | null)[], storeInstructions?: readonly number[]) => Promise<void>;
  saveToSchedule: (leader: Leader, date: Date, personalName?: string) => ScheduledPlaylist | null;
  savePlaylistToFile: () => Promise<PlaylistFileResult>;
  loadPlaylistFromFile: () => Promise<PlaylistFileResult>;
}

const CompareDialog = React.lazy(() => import("./CompareDialog"));

export interface PlaylistSelectionEvent {
  index: number;
  item: PlaylistEntry | null;
  song: Song | null;
  /** The row's own version of the song (PlaylistEntry.rev), when it is to be
   *  shown and projected instead of the version in the database. */
  listVersion?: ListSongVersionText;
  source: "keyboard" | "mouse" | "programmatic";
  settled: boolean;
}

interface PlaylistPanelProps {
  songs: Song[];
  selectedSongFromList?: Song | null;
  onPlaylistSelectionChange?: (event: PlaylistSelectionEvent) => void;
  tt: (key: TooltipKey) => string | undefined; // Tooltip function injected by HOC
  tl: (key: TooltipKey) => string; // Tooltip text regardless of the tooltip setting (accessible names)
  t: (key: StringKey) => string; // Localization function injected by HOC
  showConfirm?: (title: string, message: string, onConfirm: () => void, onCancel?: () => void, options?: ConfirmOptions) => void;
  onError?: (errorType: "SaveFailed" | "LoadFailed", errorDetails: string) => void;
  disabled?: boolean; // When true, disables all playlist editing (used in watch mode)
  remotePlaylist?: Playlist | null; // Remote playlist when watching another session
  // Callback when playlist is loaded from localStorage - for state restoration
  onPlaylistLoaded?: (itemCount: number) => void;
  onPlaylistPreferenceUpdate?: (songIdOrPreference: SongPreferenceEntryData | string) => void;
  settings?: Settings | null; // Settings to check before updating leader profile
  selectedLeader?: Leader | null; // Current leader context
  updatePlaylistViewSetting: (key: "fullViewPlaylistShowButtons" | "fullViewPlaylistShowKey", value: boolean) => void;
}

type PlaylistReorderDragItem = {
  index: number;
  sourceIndex: number;
};

type PlaylistHistorySnapshot = {
  playlist: Playlist;
  origin: PlaylistOrigin | null;
};

const isPlaylistReorderDragItem = (value: unknown): value is PlaylistReorderDragItem => {
  if (!value || typeof value !== "object") return false;
  const maybe = value as Partial<PlaylistReorderDragItem>;
  return typeof maybe.index === "number" && typeof maybe.sourceIndex === "number";
};

const isSongDragItem = (value: unknown): value is Song => {
  if (!value || typeof value !== "object") return false;
  const maybe = value as Partial<Song>;
  return typeof maybe.Id === "string" && typeof maybe.Title === "string";
};

interface PlaylistPanelState {
  currentPlaylist: Playlist;
  selectedItems: Set<number>; // Set of selected item indices
  focusedIndex: number; // Currently focused item (for keyboard navigation)
  selectionAnchor: number; // Anchor point for Shift+click range selection
  editingIndex: number;
  showInstructionsEditor: boolean;
  editingInstructions: { item: PlaylistEntry; index: number } | null;
  itemColors: Map<number, string>; // index -> background color
  showScheduleDialog: boolean;
  scheduleDialogMode: "save" | "load" | null;
  playlistOrigin: PlaylistOrigin | null; // Exact leader/date/label the working playlist was loaded from or saved to
  /** Render-only epoch: public leaders live in Database rather than component state. */
  publicLeadersRevision: number;
  /** Render-only epoch of the list song versions held in Database and of the
   *  rows chosen to show them (state/listVersionSongs). */
  listVersionsRevision: number;
  /** A row's list version beside the current one (Compare), with the row's mark. */
  listVersionCompare: { index: number; list: Song; current: Song; mark: ListVersionMark } | null;
  contextMenu: { position: { x: number; y: number }; targetIndex: number; showShortcutHints: boolean } | null;
}

/** The entries as Database.schedule stores them: one without a version gets the current one. */
const withKnownRevs = (items: PlaylistEntry[]) =>
  items.map((item) => (item.rev ? item : entryWithRev(item, Database.getInstance().getSongById(item.songId)?.Rev ?? "")));

/** A question about the named list with the information paragraph, if any, after it. */
const withNote = (question: string, name: string, note: string) => [question.replace("{0}", () => name), note].filter(Boolean).join("\n\n");

function entryWithRev(entry: PlaylistEntry, rev: string): PlaylistEntry {
  if (entry.rev === rev) return entry;
  const copy = entry.clone();
  copy.rev = rev;
  return copy;
}

class PlaylistPanel extends React.Component<PlaylistPanelProps, PlaylistPanelState> {
  private pendingSelectedIndex: number = -1;
  private undoStack: PlaylistHistorySnapshot[] = [];
  private redoStack: PlaylistHistorySnapshot[] = [];
  private isApplyingHistory = false;
  private mounted = false;
  private checkingSave = false;
  private playlistPublishSequence = 0;
  private readonly pendingPlaylistUpdateResolves = new Set<() => void>();
  private legacyScheduleDate: Date | null;
  private static readonly PLAYLIST_HISTORY_MAX = 50;
  constructor(props: PlaylistPanelProps) {
    super(props);

    const initialIndex = -1;
    const playlistOrigin = this.loadPlaylistOrigin();
    this.legacyScheduleDate = playlistOrigin ? null : this.loadLegacyScheduleDate();
    this.state = {
      currentPlaylist: new Playlist(WORKING_PLAYLIST_NAME, []),
      selectedItems: initialIndex >= 0 ? new Set([initialIndex]) : new Set<number>(),
      focusedIndex: initialIndex,
      selectionAnchor: initialIndex,
      editingIndex: -1,
      showInstructionsEditor: false,
      editingInstructions: null,
      itemColors: new Map(),
      showScheduleDialog: false,
      scheduleDialogMode: null,
      playlistOrigin,
      publicLeadersRevision: 0,
      listVersionsRevision: 0,
      listVersionCompare: null,
      contextMenu: null,
    };

    this.addSongToPlaylist = this.addSongToPlaylist.bind(this);
    this.movePlaylistItem = this.movePlaylistItem.bind(this);
    this.removePlaylistItem = this.removePlaylistItem.bind(this);
    this.updatePlaylistItem = this.updatePlaylistItem.bind(this);
    this.handleItemClick = this.handleItemClick.bind(this);
    this.handleMoveUp = this.handleMoveUp.bind(this);
    this.handleMoveDown = this.handleMoveDown.bind(this);
    this.handleTransposeUp = this.handleTransposeUp.bind(this);
    this.handleTransposeDown = this.handleTransposeDown.bind(this);
    this.handleCapoUp = this.handleCapoUp.bind(this);
    this.handleCapoDown = this.handleCapoDown.bind(this);
    this.handleSetTranspose = this.handleSetTranspose.bind(this);
    this.handleSetCapo = this.handleSetCapo.bind(this);
    this.handleRemove = this.handleRemove.bind(this);
    this.handleAddFromList = this.handleAddFromList.bind(this);
    this.handleEdit = this.handleEdit.bind(this);
    this.handleTitleChange = this.handleTitleChange.bind(this);
    this.handleTitleBlur = this.handleTitleBlur.bind(this);
    this.handleInstructionsClick = this.handleInstructionsClick.bind(this);
    this.handleInstructionsSave = this.handleInstructionsSave.bind(this);
    this.handleInstructionsClose = this.handleInstructionsClose.bind(this);
    this.handleItemContextMenu = this.handleItemContextMenu.bind(this);
    this.handleContainerContextMenu = this.handleContainerContextMenu.bind(this);
    this.hideContextMenu = this.hideContextMenu.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleLoadPlaylist = this.handleLoadPlaylist.bind(this);
    this.handleSavePlaylist = this.handleSavePlaylist.bind(this);
    this.handleScheduleDateSelected = this.handleScheduleDateSelected.bind(this);
    this.handleScheduleDialogCancel = this.handleScheduleDialogCancel.bind(this);
    this.handleRefreshPublicLeaders = this.handleRefreshPublicLeaders.bind(this);
  }

  componentDidMount() {
    this.mounted = true;
    this.loadPlaylist();
    setAddSongToPlaylist(this.addSongToPlaylist);

    // Listen for settings changes to trigger color update
    window.addEventListener("pp-settings-changed", this.handleSettingsChange);
    window.addEventListener(STORED_PLAYLIST_CHANGED, this.handleStoredPlaylistChange);
    window.addEventListener(STORED_PLAYLIST_SAVED, this.handleStoredPlaylistSaved);

    this.tryRestoreInstructionsEditorAfterRemount();
    this.refreshListVersions();
    this.unsubscribeListVersionChoices = subscribeListVersionChoices(this.handleListVersionChoice);
  }

  componentDidUpdate(prevProps: PlaylistPanelProps, prevState: PlaylistPanelState) {
    const origin = this.state.playlistOrigin;
    const prevOrigin = prevState.playlistOrigin;
    if (origin?.leaderId !== prevOrigin?.leaderId || origin?.scheduledAt !== prevOrigin?.scheduledAt) this.refreshListVersions();

    // Trigger color update when songs change (e.g., database updated)
    if (prevProps.songs !== this.props.songs) {
      this.updatePlaylistItemStates();
    }

    // Migrate the old date-only marker only when it identifies the exact playlist
    // under the selected leader. Never infer a source by content across schedule entries.
    if (prevProps.selectedLeader !== this.props.selectedLeader || prevState.currentPlaylist !== this.state.currentPlaylist) {
      this.tryMigrateLegacyPlaylistOrigin();
    }

    // Replace local playlist with remote playlist when watching another session
    if (this.props.remotePlaylist && prevProps.remotePlaylist !== this.props.remotePlaylist) {
      this.showRemotePlaylist(this.props.remotePlaylist);
    }

    // Restore local playlist when exiting watch mode (remotePlaylist becomes null)
    if (!this.props.remotePlaylist && prevProps.remotePlaylist) {
      this.loadPlaylist();
    }

    // Retry instructions editor restore when playlist or song list becomes ready after remount.
    if (
      persistedInstructionsEditorState &&
      !this.state.showInstructionsEditor &&
      (prevState.currentPlaylist !== this.state.currentPlaylist || prevProps.songs !== this.props.songs)
    ) {
      this.tryRestoreInstructionsEditorAfterRemount();
    }
  }

  componentWillUnmount() {
    this.mounted = false;
    this.unsubscribeListVersionChoices?.();
    window.removeEventListener(STORED_PLAYLIST_CHANGED, this.handleStoredPlaylistChange);
    window.removeEventListener(STORED_PLAYLIST_SAVED, this.handleStoredPlaylistSaved);
    // React drops setState callbacks when the component unmounts before commit.
    // Release their callers so the shared remote-display queue cannot freeze
    // during the paging/desktop LeftPanel swap.
    for (const resolve of this.pendingPlaylistUpdateResolves) resolve();
    this.pendingPlaylistUpdateResolves.clear();

    const { showInstructionsEditor, editingInstructions } = this.state;
    if (showInstructionsEditor && editingInstructions) {
      persistedInstructionsEditorState = {
        songId: editingInstructions.item.songId,
        index: editingInstructions.index,
        instructions: editingInstructions.item.instructions,
      };
    }

    // Clean up keyboard frame timer
    if (this.keyboardNavRafId !== null) {
      window.cancelAnimationFrame(this.keyboardNavRafId);
      this.keyboardNavRafId = null;
    }
    // Clean up color timer
    this.stopPlaylistItemStateUpdates();
    window.removeEventListener("pp-settings-changed", this.handleSettingsChange);
  }

  // Public method: single input for driving selection from parent
  setSelectedIndex(index: number): void {
    this.pendingSelectedIndex = index;
    this.applySelectedIndex(index, false);
  }

  private applySelectedIndex(index: number, emitChange: boolean): PlaylistSelectionEvent | null {
    const { currentPlaylist } = this.state;

    if (index < 0) {
      this.setState({
        selectedItems: new Set<number>(),
        focusedIndex: -1,
        selectionAnchor: -1,
      });
      return emitChange
        ? this.emitPlaylistSelectionChange(null, -1, "programmatic", true)
        : this.createPlaylistSelectionEvent(null, -1, "programmatic", true);
    }

    if (index >= 0 && index < currentPlaylist.items.length) {
      const item = currentPlaylist.items[index];
      this.setState({
        selectedItems: new Set([index]),
        focusedIndex: index,
        selectionAnchor: index,
      });
      return emitChange
        ? this.emitPlaylistSelectionChange(item, index, "programmatic", true)
        : this.createPlaylistSelectionEvent(item, index, "programmatic", true);
    }

    return null;
  }

  getSelectedIndex(): number {
    return this.state.focusedIndex;
  }

  shownListVersion(item: PlaylistEntry): ListSongVersionText | undefined {
    return this.projectsListVersion(item) ? this.listVersionOf(item) : undefined;
  }

  private loadLegacyScheduleDate(): Date | null {
    try {
      const stored = localStorage.getItem("pp-schedule-date");
      if (stored) {
        const parsed = new Date(stored);
        if (!isNaN(parsed.getTime())) return parsed;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  private loadPlaylistOrigin(): PlaylistOrigin | null {
    try {
      return parsePlaylistOrigin(localStorage.getItem("pp-playlist-origin"));
    } catch {
      return null;
    }
  }

  /** `keepPlace`: the working list is only unlinked, it still came from there (readPlaylistPlace). */
  private persistPlaylistOrigin(origin: PlaylistOrigin | null, keepPlace = false): void {
    if (origin || !keepPlace) writePlaylistPlace(origin);
    else writePlaylistPlace(readPlaylistPlace());
    try {
      if (origin) {
        localStorage.setItem("pp-playlist-origin", JSON.stringify(origin));
        // Keep the legacy date key in sync for downgrade compatibility.
        localStorage.setItem("pp-schedule-date", new Date(origin.scheduledAt).toISOString());
      } else {
        localStorage.removeItem("pp-playlist-origin");
        localStorage.removeItem("pp-schedule-date");
      }
    } catch {
      /* ignore */
    }
  }

  getScheduleDate(): Date | null {
    return this.state.playlistOrigin ? new Date(this.state.playlistOrigin.scheduledAt) : null;
  }

  getPlaylistOrigin(): PlaylistOrigin | null {
    const origin = this.state.playlistOrigin;
    return origin ? { ...origin } : null;
  }

  /**
   * Unlinks the working list from `origin`, the stored playlist it was loaded from or
   * saved to, when it is still linked to it: the user declined to store its changes
   * there, so no later sync or exit offers that again. The undo history forgets the
   * link too, so undoing back to the loaded content does not restore it.
   */
  detachPlaylistOrigin(origin: PlaylistOrigin): void {
    const isSource = (other: PlaylistOrigin | null) => !!other && other.leaderId === origin.leaderId && other.scheduledAt === origin.scheduledAt;
    if (!isSource(this.state.playlistOrigin)) return;
    const unlink = (snapshot: PlaylistHistorySnapshot) => (isSource(snapshot.origin) ? { ...snapshot, origin: null } : snapshot);
    this.undoStack = this.undoStack.map(unlink);
    this.redoStack = this.redoStack.map(unlink);
    this.legacyScheduleDate = null;
    this.setState({ playlistOrigin: null });
    this.persistPlaylistOrigin(null, true);
  }

  private findLeaderById(leaderId: string): Leader | undefined {
    const db = Database.getInstance();
    return db.getLeaderById(leaderId) ?? db.getPublicLeaders().find((leader) => leader.id === leaderId);
  }

  private resolveCurrentPlaylistOrigin() {
    return resolvePlaylistOrigin(this.state.playlistOrigin, this.state.currentPlaylist, (leaderId) => this.findLeaderById(leaderId));
  }

  /** One-time migration for installations that only persisted pp-schedule-date. */
  private tryMigrateLegacyPlaylistOrigin(): void {
    if (this.props.remotePlaylist) return;
    if (this.state.playlistOrigin || !this.legacyScheduleDate || this.state.currentPlaylist.items.length === 0) return;
    const leader = this.props.selectedLeader;
    if (!leader) return;

    const scheduled = findScheduledPlaylist(leader, this.legacyScheduleDate);
    this.legacyScheduleDate = null;
    if (!scheduled || !scheduled.playlist.equals(this.state.currentPlaylist)) {
      this.persistPlaylistOrigin(null);
      return;
    }

    const origin = createPlaylistOrigin(leader.id, scheduled.date, scheduled.playlist);
    this.setState({ playlistOrigin: origin });
    this.persistPlaylistOrigin(origin);
  }

  getCurrentPlaylist(): Playlist {
    return this.state.currentPlaylist;
  }

  selectSongById(songId: string): { index: number; item: PlaylistEntry } | null {
    const { currentPlaylist } = this.state;
    let index = currentPlaylist.items.findIndex((item) => item.songId === songId);
    if (index < 0) {
      const song = Database.getInstance().getSongById(songId);
      if (song) {
        this.addSongToPlaylist(song);
        index = currentPlaylist.items.findIndex((item) => item.songId === songId);
      }
    }
    if (index >= 0 && index < currentPlaylist.items.length) {
      const item = currentPlaylist.items[index];
      // Don't set selection state here — let the selectedIndex prop drive visual selection.
      // The caller should update the selectedIndex prop to apply the selection.
      return { index, item };
    }
    return null;
  }

  getPreferencesForSongId(songId: string): SongPreferenceEntryData | null {
    const { currentPlaylist } = this.state;
    const index = currentPlaylist.items.findIndex((item) => item.songId === songId);
    if (index >= 0) {
      const item = currentPlaylist.items[index];
      return {
        songId: item.songId,
        title: item.title,
        transpose: item.transpose,
        capo: item.capo,
        instructions: item.instructions,
      };
    }
    return null;
  }

  async doUpdatePlaylistCallback(newPlaylist: Playlist): Promise<void> {
    const sequence = ++this.playlistPublishSequence;
    const playlist = newPlaylist.items.map((item) => ({
      songId: item.songId,
      title: item.title,
      transpose: item.transpose,
      capo: item.capo,
      instructions: item.instructions,
      ...(item.rev ? { rev: item.rev } : {}),
    }));
    const playlist_id = await generatePlaylistId(playlist);
    if (this.mounted && this.state.currentPlaylist === newPlaylist && sequence === this.playlistPublishSequence) {
      updateCurrentDisplay({ playlist, playlist_id, playlistIndex: this.shownPlaylistIndex(playlist) });
    }
  }

  /** The row of the new list that shows the displayed song (one song may be listed
   *  more than once): the selected row when it lists the song, which follows moves,
   *  else the same occurrence of the song as before the edit. */
  private shownPlaylistIndex(playlist: readonly { songId: string }[]): number | undefined {
    const display = getCurrentDisplay();
    if (display.playlistIndex == null) return undefined;
    const selected = this.state.focusedIndex;
    if (selected >= 0 && playlist[selected]?.songId === display.songId) return selected;
    const index = remapPlaylistIndex(display.playlist, playlist, display.songId, display.playlistIndex);
    return index >= 0 ? index : undefined;
  }

  updatePlaylist(items: PlaylistEntryData[], name?: string, id?: string, origin?: PlaylistOrigin | null): Promise<void> {
    // console.debug("Playlist", "updatePlaylist called", { itemsLength: items?.length, name, id, remoteProp: this.props.remotePlaylist != null });
    const playlist = new Playlist(
      name || WORKING_PLAYLIST_NAME,
      items.map((item: PlaylistEntryData) => PlaylistEntry.fromJSON(item)),
      id
    );
    const playlistOrigin = origin ?? null;
    if (origin === undefined) {
      this.legacyScheduleDate = null;
      // An edit made in the embedded client view or by a leading client arrives as a whole list.
      this.persistPlaylistOrigin(null, continuesPlaylist(this.state.currentPlaylist.items, items));
    }
    return this.commitState({ currentPlaylist: playlist, playlistOrigin }, () => {
      this.updatePlaylistItemStates();
      this.savePlaylist(playlist); // Persist and update Display state

      // Notify parent that playlist is loaded (for state restoration)
      this.props.onPlaylistLoaded?.(playlist.items.length);

      // Apply pending selected index after playlist loads
      const pendingIndex = this.pendingSelectedIndex;
      if (pendingIndex >= 0 && pendingIndex < playlist.items.length) {
        this.applySelectedIndex(pendingIndex, true);
      }

      this.tryRestoreInstructionsEditorAfterRemount();
    });
  }

  /**
   * setState that resolves once React has committed the change and `afterCommit` has run
   * (or the panel unmounted first). Callers may immediately select an entry from the new
   * list, so resolving earlier would make selectSongById see (and append to) the old list.
   */
  private commitState<K extends keyof PlaylistPanelState>(
    state: Pick<PlaylistPanelState, K>,
    afterCommit: () => void | Promise<void>
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const settle = (complete: () => void) => {
        if (settled) return;
        settled = true;
        this.pendingPlaylistUpdateResolves.delete(finish);
        complete();
      };
      const finish = () => settle(resolve);
      this.pendingPlaylistUpdateResolves.add(finish);
      this.setState(state, () => {
        try {
          const pending = afterCommit();
          if (pending) void pending.then(finish, (error) => settle(() => reject(error)));
          else finish();
        } catch (err) {
          console.error("Playlist", "error in setState callback", err);
          finish();
        }
      });
    });
  }

  loadScheduledPlaylist(leaderId: string, scheduledDate: Date, playlist: Playlist): Promise<void> {
    const origin = createPlaylistOrigin(leaderId, scheduledDate, playlist);
    return this.replaceCurrentPlaylist(playlist.clone(), origin);
  }

  /** Replaces the working list as loading a playlist file does: one undo step, no source, nothing selected. */
  replacePlaylist(items: PlaylistEntryData[]): Promise<void> {
    return this.replaceCurrentPlaylist(
      new Playlist(
        WORKING_PLAYLIST_NAME,
        items.map((item) => PlaylistEntry.fromJSON(item))
      ),
      null
    );
  }

  /**
   * A change of the working list made outside the panel (the MCP assistant), kept like the
   * user's own edits: one undo step, the list keeps its name, id and source (so the reminder
   * to store it still comes), the selection follows its items, and a changed title,
   * transposition or capo becomes the leader's song preference, with the item's
   * instructions, as far as the profile update mode allows (as the panel's own controls do);
   * changed instructions alone only when asked, as the instructions editor's "Store in leader
   * profile" does. Unlike the panel's controls it never selects or projects anything: the
   * song on display only takes the new transposition, capo and instructions of its item.
   *
   * `items` is the new list; `sources[i]` is the index in the current list that item i comes
   * from (kept, moved or edited), or null for a new item. `storeInstructions` lists the new
   * indices whose instructions also go into the selected leader's profile.
   */
  applyPlaylistEdit(items: PlaylistEntryData[], sources: readonly (number | null)[], storeInstructions: readonly number[] = []): Promise<void> {
    const { currentPlaylist, selectedItems, focusedIndex, selectionAnchor, playlistOrigin } = this.state;
    const current = currentPlaylist.items;
    if (sources.length !== items.length) throw new Error("Every item of an edited playlist needs its source index");
    const used = new Set<number>();
    sources.forEach((source, index) => {
      if (source === null) return;
      if (!Number.isInteger(source) || source < 0 || source >= current.length || used.has(source) || current[source].songId !== items[index].songId) {
        throw new Error(`Invalid source index ${source} for playlist item ${index}`);
      }
      used.add(source);
    });

    this.recordPlaylistSnapshotForUndo();
    const modified: PlaylistEntry[] = [];
    const preferenceChanges: PlaylistEntry[] = [];
    const newItems = items.map((data, index) => {
      const source = sources[index];
      if (source === null) return PlaylistEntry.fromJSON(data);
      // Edited in place, as the remote song_update does: the selection and the item on
      // display keep referring to the same entry.
      const entry = current[source];
      const edited = PlaylistEntry.fromJSON(data);
      if (!entry.equals(edited)) {
        if (entry.title !== edited.title || entry.transpose !== edited.transpose || entry.capo !== edited.capo) preferenceChanges.push(entry);
        entry.title = edited.title;
        entry.transpose = edited.transpose;
        entry.capo = edited.capo;
        entry.instructions = edited.instructions;
        modified.push(entry);
      }
      return entry;
    });

    const positions = new Map(newItems.map((entry, index) => [entry, index]));
    const follow = (index: number) => (index >= 0 && index < current.length ? (positions.get(current[index]) ?? -1) : -1);
    const newFocusedIndex = follow(focusedIndex);
    const updatedPlaylist = new Playlist(currentPlaylist.name, newItems, currentPlaylist.id);
    updatedPlaylist.modified = Date.now();

    return this.commitState(
      {
        currentPlaylist: updatedPlaylist,
        selectedItems: new Set([...selectedItems].map(follow).filter((index) => index >= 0)),
        focusedIndex: newFocusedIndex,
        selectionAnchor: follow(selectionAnchor),
        // An empty working list no longer represents a stored playlist.
        playlistOrigin: newItems.length === 0 ? null : playlistOrigin,
      },
      async () => {
        if (newItems.length === 0) this.persistPlaylistOrigin(null);
        this.updatePlaylistItemStates();
        const preferencesStored = preferenceChanges.length > 0 && this.storeItemPreferences(preferenceChanges);
        for (const index of storeInstructions) {
          const entry = newItems[index];
          // A stored preference change already carried the item's instructions.
          if (entry && !(preferencesStored && preferenceChanges.includes(entry))) this.storeInstructionsInProfile(entry);
        }
        const focused = newFocusedIndex >= 0 ? newItems[newFocusedIndex] : null;
        if (focused && modified.includes(focused) && getCurrentDisplay().songId === focused.songId) {
          updateCurrentDisplay({ transpose: focused.transpose, capo: focused.capo, instructions: focused.instructions });
        }
        await this.persistPlaylist(updatedPlaylist);
      }
    );
  }

  /** `row`: the row meant, when known (one song may be listed more than once). */
  updatePlaylistItemPreferences(songId: string, transpose?: number, capo?: number, instructions?: string, row?: number): Playlist | null {
    const { currentPlaylist, focusedIndex } = this.state;
    const index = resolvePlaylistIndex(currentPlaylist.items, songId, row ?? focusedIndex);
    if (index >= 0) {
      const item = currentPlaylist.items[index];
      if (transpose !== undefined) item.transpose = transpose;
      if (capo !== undefined) {
        const db = Database.getInstance();
        const song = db?.getSongById(songId);
        item.capo = song && song.Capo === capo ? -1 : capo >= 0 ? capo : -1;
      }
      if (instructions !== undefined) item.instructions = instructions;
      const newPlaylist = new Playlist(currentPlaylist.name, [...currentPlaylist.items], currentPlaylist.id);
      this.setState(
        {
          currentPlaylist: newPlaylist,
        },
        () => {
          this.savePlaylist(this.state.currentPlaylist); // Persist and update Display state
        }
      );
      return newPlaylist;
    }
    return null;
  }

  private keyboardNavRafId: number | null = null;
  private pendingKeyboardNavDelta: number = 0;
  private pendingKeyboardNavShift: boolean = false;

  private clonePlaylist(playlist: Playlist): Playlist {
    return Playlist.fromJSON(playlist.toJSON());
  }

  private arePlaylistsEqual(a: Playlist, b: Playlist): boolean {
    return JSON.stringify(a.toJSON()) === JSON.stringify(b.toJSON());
  }

  private createHistorySnapshot(): PlaylistHistorySnapshot {
    return {
      playlist: this.clonePlaylist(this.state.currentPlaylist),
      origin: this.state.playlistOrigin ? { ...this.state.playlistOrigin } : null,
    };
  }

  private areHistorySnapshotsEqual(a: PlaylistHistorySnapshot, b: PlaylistHistorySnapshot): boolean {
    return this.arePlaylistsEqual(a.playlist, b.playlist) && JSON.stringify(a.origin) === JSON.stringify(b.origin);
  }

  private recordPlaylistSnapshotForUndo() {
    if (this.isApplyingHistory) return;

    const current = this.createHistorySnapshot();
    const last = this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1] : null;
    if (last && this.areHistorySnapshotsEqual(last, current)) return;

    this.undoStack.push(current);
    if (this.undoStack.length > PlaylistPanel.PLAYLIST_HISTORY_MAX) {
      this.undoStack.splice(0, this.undoStack.length - PlaylistPanel.PLAYLIST_HISTORY_MAX);
    }
    this.redoStack = [];
  }

  private restorePlaylistFromHistory(target: PlaylistHistorySnapshot) {
    this.isApplyingHistory = true;
    this.legacyScheduleDate = null;
    const sameList = continuesPlaylist(this.state.currentPlaylist.items, target.playlist.items);
    this.setState(
      {
        currentPlaylist: this.clonePlaylist(target.playlist),
        playlistOrigin: target.origin ? { ...target.origin } : null,
        selectedItems: new Set<number>(),
        focusedIndex: -1,
        selectionAnchor: -1,
      },
      () => {
        this.persistPlaylistOrigin(this.state.playlistOrigin, sameList);
        this.savePlaylist(this.state.currentPlaylist);
        this.updatePlaylistItemStates();
        this.emitPlaylistSelectionChange(null, -1, "programmatic", true);
        this.isApplyingHistory = false;
      }
    );
  }

  private handleUndo() {
    if (this.undoStack.length === 0) return;

    const current = this.createHistorySnapshot();
    const target = this.undoStack.pop();
    if (!target) return;

    this.redoStack.push(current);
    if (this.redoStack.length > PlaylistPanel.PLAYLIST_HISTORY_MAX) {
      this.redoStack.splice(0, this.redoStack.length - PlaylistPanel.PLAYLIST_HISTORY_MAX);
    }

    this.restorePlaylistFromHistory(target);
  }

  private handleRedo() {
    if (this.redoStack.length === 0) return;

    const current = this.createHistorySnapshot();
    const target = this.redoStack.pop();
    if (!target) return;

    this.undoStack.push(current);
    if (this.undoStack.length > PlaylistPanel.PLAYLIST_HISTORY_MAX) {
      this.undoStack.splice(0, this.undoStack.length - PlaylistPanel.PLAYLIST_HISTORY_MAX);
    }

    this.restorePlaylistFromHistory(target);
  }

  private handleSelectAll() {
    const { currentPlaylist } = this.state;
    if (currentPlaylist.items.length === 0) return;

    const allIndices = new Set<number>();
    for (let i = 0; i < currentPlaylist.items.length; i++) {
      allIndices.add(i);
    }

    const focusedIndex = this.state.focusedIndex >= 0 ? this.state.focusedIndex : 0;
    const selectedItem = currentPlaylist.items[focusedIndex] ?? null;

    this.setState(
      {
        selectedItems: allIndices,
        focusedIndex,
        selectionAnchor: 0,
      },
      () => {
        this.emitPlaylistSelectionChange(selectedItem, selectedItem ? focusedIndex : -1, "keyboard", true);
      }
    );
  }

  private colorUpdateTimer: ReturnType<typeof setTimeout> | null = null;
  private colorUpdateIdleCallback: number | null = null;
  private checkedPlayListItems: Set<number> = new Set();
  private headerRef = React.createRef<HTMLTableSectionElement>();
  private playlistContainerRef = React.createRef<HTMLDivElement>();

  private getPageNavigationStep(): number {
    const container = this.playlistContainerRef.current;
    if (!container) return 10;

    const firstRow = container.querySelector("tbody tr") as HTMLTableRowElement | null;
    const rowHeight = firstRow?.getBoundingClientRect().height ?? 24;
    const headerHeight = this.headerRef.current?.offsetHeight ?? 0;
    const viewportHeight = Math.max(0, container.clientHeight - headerHeight);
    return Math.max(1, Math.floor(viewportHeight / Math.max(1, rowHeight)));
  }

  handleSettingsChange = () => {
    // Settings changed, trigger color update (matching C# UpdatePlaylistItemStates after settings save)
    this.updatePlaylistItemStates();
  };

  /** Show a watched session's list in place of the local one (never published). */
  private showRemotePlaylist(remotePlaylist: Playlist) {
    this.setState(
      {
        currentPlaylist: remotePlaylist,
        playlistOrigin: null,
        selectedItems: new Set<number>(),
        focusedIndex: -1,
        selectionAnchor: -1,
        showInstructionsEditor: false,
        editingInstructions: null,
      },
      () => {
        this.updatePlaylistItemStates();
      }
    );
  }

  loadPlaylist() {
    // Mounted while a session is watched (e.g. a layout switch remounts the panel):
    // show the watched list. Publishing the local one would overwrite the watched
    // display; leaving watch mode loads it (componentDidUpdate).
    if (this.props.remotePlaylist) {
      this.showRemotePlaylist(this.props.remotePlaylist);
      this.props.onPlaylistLoaded?.(this.props.remotePlaylist.items.length);
      return;
    }
    try {
      const savedPlaylistJson = localStorage.getItem("pp-playlist");
      if (savedPlaylistJson) {
        const savedPlaylist = Playlist.fromJSON(JSON.parse(savedPlaylistJson));
        void this.updatePlaylist(savedPlaylist.items || [], savedPlaylist.name, savedPlaylist.id, this.loadPlaylistOrigin());
      } else {
        // No saved playlist: publish the empty list like a loaded one (this also
        // notifies the parent). An absent display playlist is never sent, so a
        // cloud session would otherwise keep showing a list another document put
        // there — e.g. a shared list browsed from a link before this reload.
        void this.updatePlaylist([]);
      }
    } catch (error) {
      console.error("Playlist", "Error loading playlist from localStorage", error);
      this.props.onPlaylistLoaded?.(0);
    }
  }

  savePlaylist(playlist: Playlist) {
    void this.persistPlaylist(playlist).catch((error) => console.error("Playlist", "Error saving playlist to localStorage", error));
  }

  private async persistPlaylist(playlist: Playlist): Promise<void> {
    localStorage.setItem("pp-playlist", JSON.stringify(playlist.toJSON()));
    await this.doUpdatePlaylistCallback(playlist);
  }

  addSongToPlaylist(song: Song, insertIndex?: number) {
    const { currentPlaylist } = this.state;
    const t = this.props.t || ((key: string) => key);

    // Check if song already exists in playlist
    const existingIndex = currentPlaylist.items.findIndex((item) => item.songId === song.Id);
    if (existingIndex !== -1) {
      // Song already exists - ask for confirmation
      const existingItem = currentPlaylist.items[existingIndex];

      if (this.props.showConfirm) {
        this.props.showConfirm(
          t("Confirm"),
          t("AskPlaylistAddAgain"),
          () => {
            // User confirmed - add the song anyway
            this.doAddSongToPlaylist(song, insertIndex);
          },
          () => {
            // User cancelled - select the existing item instead
            this.setState(
              {
                selectedItems: new Set<number>([existingIndex]),
                focusedIndex: existingIndex,
                selectionAnchor: existingIndex,
              },
              () => this.emitPlaylistSelectionChange(existingItem, existingIndex, "programmatic", true)
            );
          },
          { confirmText: this.props.t("AddAgainConfirm") }
        );
      } else {
        // Fallback if showConfirm not available - just select existing
        this.setState(
          {
            selectedItems: new Set<number>([existingIndex]),
            focusedIndex: existingIndex,
            selectionAnchor: existingIndex,
          },
          () => this.emitPlaylistSelectionChange(existingItem, existingIndex, "programmatic", true)
        );
      }
      return;
    }

    this.doAddSongToPlaylist(song, insertIndex);
  }

  private createPlaylistEntryFromSong(song: Song): PlaylistEntry {
    return PlaylistEntry.forSong(song, this.props.selectedLeader?.getPreference(song.Id));
  }

  doAddSongToPlaylist(song: Song, insertIndex?: number) {
    const { currentPlaylist } = this.state;
    this.recordPlaylistSnapshotForUndo();

    const newEntry = this.createPlaylistEntryFromSong(song);
    const newItems = [...currentPlaylist.items];
    const targetIndex = Math.max(0, Math.min(insertIndex ?? newItems.length, newItems.length));
    newItems.splice(targetIndex, 0, newEntry);

    const updatedPlaylist = new Playlist(currentPlaylist.name, newItems, currentPlaylist.id);
    updatedPlaylist.modified = Date.now();

    // Select the newly added song and project it immediately
    const newIndex = targetIndex;
    const newSelectedItems = new Set<number>([newIndex]);

    this.setState(
      {
        currentPlaylist: updatedPlaylist,
        selectedItems: newSelectedItems,
        focusedIndex: newIndex,
        selectionAnchor: newIndex,
      },
      () => {
        this.savePlaylist(updatedPlaylist);
        this.updatePlaylistItemStates();

        // Notify parent component to project the newly added song
        this.emitPlaylistSelectionChange(newEntry, newIndex, "programmatic", true);
      }
    );
  }

  private isDialogCancellation(error?: string): boolean {
    const message = (error || "").trim().toLowerCase();
    if (!message) return false;
    return message === "cancelled" || message === "canceled" || message === "cancel" || message.includes("cancelled") || message.includes("canceled");
  }

  // A reordering drag moves the item at every row it passes; it is one undo step,
  // recorded at its first move.
  private dragMoveRecorded = false;

  private beginReorderDrag = () => {
    this.dragMoveRecorded = false;
  };

  private moveDraggedItem = (dragIndex: number, hoverIndex: number) => {
    this.movePlaylistItem(dragIndex, hoverIndex, !this.dragMoveRecorded);
    this.dragMoveRecorded = true;
  };

  movePlaylistItem(dragIndex: number, hoverIndex: number, recordUndo = true) {
    const { currentPlaylist, selectedItems } = this.state;
    if (recordUndo) this.recordPlaylistSnapshotForUndo();
    const updatedPlaylist = new Playlist(currentPlaylist.name, [...currentPlaylist.items], currentPlaylist.id);
    const [draggedItem] = updatedPlaylist.items.splice(dragIndex, 1);
    updatedPlaylist.items.splice(hoverIndex, 0, draggedItem);
    updatedPlaylist.modified = Date.now();

    // Update selected indices based on the move
    const newSelectedItems = new Set<number>();
    selectedItems.forEach((index) => {
      if (index === dragIndex) {
        newSelectedItems.add(hoverIndex);
      } else if (dragIndex < hoverIndex && index > dragIndex && index <= hoverIndex) {
        newSelectedItems.add(index - 1);
      } else if (dragIndex > hoverIndex && index >= hoverIndex && index < dragIndex) {
        newSelectedItems.add(index + 1);
      } else {
        newSelectedItems.add(index);
      }
    });

    // Update focused index and selection anchor based on the move
    let newFocusedIndex = this.state.focusedIndex;
    let newSelectionAnchor = this.state.selectionAnchor;

    if (this.state.focusedIndex === dragIndex) {
      newFocusedIndex = hoverIndex;
    } else if (dragIndex < hoverIndex && this.state.focusedIndex > dragIndex && this.state.focusedIndex <= hoverIndex) {
      newFocusedIndex = this.state.focusedIndex - 1;
    } else if (dragIndex > hoverIndex && this.state.focusedIndex >= hoverIndex && this.state.focusedIndex < dragIndex) {
      newFocusedIndex = this.state.focusedIndex + 1;
    }

    if (this.state.selectionAnchor === dragIndex) {
      newSelectionAnchor = hoverIndex;
    } else if (dragIndex < hoverIndex && this.state.selectionAnchor > dragIndex && this.state.selectionAnchor <= hoverIndex) {
      newSelectionAnchor = this.state.selectionAnchor - 1;
    } else if (dragIndex > hoverIndex && this.state.selectionAnchor >= hoverIndex && this.state.selectionAnchor < dragIndex) {
      newSelectionAnchor = this.state.selectionAnchor + 1;
    }

    this.setState(
      {
        currentPlaylist: updatedPlaylist,
        selectedItems: newSelectedItems,
        focusedIndex: newFocusedIndex,
        selectionAnchor: newSelectionAnchor,
      },
      () => {
        this.savePlaylist(updatedPlaylist);
      }
    );
  }

  removePlaylistItem(index: number) {
    const { currentPlaylist, selectedItems } = this.state;
    this.recordPlaylistSnapshotForUndo();
    const newItems = [...currentPlaylist.items];
    newItems.splice(index, 1);
    const updatedPlaylist = new Playlist(currentPlaylist.name, newItems, currentPlaylist.id);
    updatedPlaylist.modified = Date.now();

    // Update selected indices after removal
    const newSelectedItems = new Set<number>();
    selectedItems.forEach((selectedIndex) => {
      if (selectedIndex < index) {
        // Item before removed item stays the same
        newSelectedItems.add(selectedIndex);
      } else if (selectedIndex > index) {
        // Items after removed item shift down by 1
        newSelectedItems.add(selectedIndex - 1);
      }
      // selectedIndex === index is removed, so we don't add it
    });

    // Update focused index and selection anchor
    const newFocusedIndex =
      this.state.focusedIndex > index ? this.state.focusedIndex - 1 : this.state.focusedIndex === index ? -1 : this.state.focusedIndex;
    const newSelectionAnchor =
      this.state.selectionAnchor > index ? this.state.selectionAnchor - 1 : this.state.selectionAnchor === index ? -1 : this.state.selectionAnchor;

    this.setState(
      {
        currentPlaylist: updatedPlaylist,
        selectedItems: newSelectedItems,
        focusedIndex: newFocusedIndex,
        selectionAnchor: newSelectionAnchor,
      },
      () => {
        this.savePlaylist(updatedPlaylist);
      }
    );
  }

  updatePlaylistItem(index: number, item: PlaylistEntry) {
    const { currentPlaylist, focusedIndex } = this.state;
    this.recordPlaylistSnapshotForUndo();
    const newItems = [...currentPlaylist.items];
    newItems[index] = item;
    const updatedPlaylist = new Playlist(currentPlaylist.name, newItems, currentPlaylist.id);
    updatedPlaylist.modified = Date.now();

    this.setState({ currentPlaylist: updatedPlaylist }, () => {
      this.savePlaylist(updatedPlaylist);

      // Notify parent if the updated item is the currently focused/selected item
      // This ensures PreviewPanel gets updated instructions, capo, transpose, etc.
      if (index === focusedIndex) {
        this.emitPlaylistSelectionChange(item, index, "programmatic", true);
      }
    });
  }

  handleItemClick(index: number, event?: React.MouseEvent) {
    const { currentPlaylist, selectedItems, selectionAnchor } = this.state;
    const item = currentPlaylist.items[index];

    let newSelectedItems = new Set<number>();
    const newFocusedIndex = index;
    let newSelectionAnchor = index;
    let selectedItem: PlaylistEntry | null = item;

    if (event?.ctrlKey) {
      // Ctrl+click: Toggle selection, keep existing selections
      newSelectedItems = new Set(selectedItems);
      if (selectedItems.has(index)) {
        newSelectedItems.delete(index);
        // Keep the anchor unchanged for Ctrl+click
        newSelectionAnchor = selectionAnchor;
        // If we deselected all items, notify parent with null
        if (newSelectedItems.size === 0) {
          selectedItem = null;
        }
      } else {
        newSelectedItems.add(index);
        // Set new anchor when adding with Ctrl+click
        newSelectionAnchor = index;
      }
    } else if (event?.shiftKey && selectionAnchor >= 0) {
      // Shift+click: Range selection from anchor
      const start = Math.min(selectionAnchor, index);
      const end = Math.max(selectionAnchor, index);
      for (let i = start; i <= end; i++) {
        newSelectedItems.add(i);
      }
      newSelectionAnchor = selectionAnchor; // Keep the original anchor
    } else {
      // Regular click: Single selection
      newSelectedItems.add(index);
    }

    this.setState({
      selectedItems: newSelectedItems,
      focusedIndex: newFocusedIndex,
      selectionAnchor: newSelectionAnchor,
    });

    // Notify parent component about selected item (index is derived by parent)
    this.emitPlaylistSelectionChange(selectedItem, selectedItem ? newFocusedIndex : -1, "mouse", true);
  }

  handleItemContextMenu(index: number, event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();

    this.openItemContextMenuAt(index, event.clientX, event.clientY);
  }

  // Opening the menu leaves the selection, and so what is projected, as it is. Its
  // commands apply to the selection when the menu is opened on a selected item, and to
  // the item it is opened on otherwise (see contextMenuIndices).
  private openItemContextMenuAt(index: number, clientX: number, clientY: number) {
    this.setState({
      contextMenu: {
        position: { x: clientX, y: clientY },
        targetIndex: index,
        showShortcutHints: PlaylistPanel.hasRoomForShortcutHints(clientX),
      },
    });
  }

  /** The items the open context menu's commands apply to. */
  private contextMenuIndices(): number[] {
    const target = this.state.contextMenu?.targetIndex ?? -1;
    if (target < 0 || target >= this.state.currentPlaylist.items.length) return [];
    return this.state.selectedItems.has(target) ? this.getSelectedIndices() : [target];
  }

  handleContainerContextMenu(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();

    this.setState({
      contextMenu: {
        position: { x: event.clientX, y: event.clientY },
        targetIndex: -1,
        showShortcutHints: PlaylistPanel.hasRoomForShortcutHints(event.clientX),
      },
    });
  }

  /**
   * Keyboard-shortcut hints widen the menu noticeably, so they are only added
   * when there is room for them next to the click point. The menu itself is
   * kept inside the client area by ContextMenu/useMenuViewportFit.
   */
  private static hasRoomForShortcutHints(clientX: number): boolean {
    const hintedMenuWidth = 254;
    return window.innerWidth - clientX >= hintedMenuWidth;
  }

  hideContextMenu() {
    this.setState({ contextMenu: null });
  }

  getSelectedIndices(): number[] {
    return Array.from(this.state.selectedItems).sort((a, b) => a - b);
  }

  getFirstSelectedIndex(): number {
    const indices = this.getSelectedIndices();
    return indices.length > 0 ? indices[0] : -1;
  }

  getLastSelectedIndex(): number {
    const indices = this.getSelectedIndices();
    return indices.length > 0 ? indices[indices.length - 1] : -1;
  }

  private resolveSongForItem(item: PlaylistEntry | null): Song | null {
    if (!item) return null;
    const fromProps = this.props.songs.find((song) => song.Id === item.songId);
    if (fromProps) return fromProps;
    const db = Database.getInstance();
    return db.getSongById(item.songId) || null;
  }

  private emitPlaylistSelectionChange(item: PlaylistEntry | null, index: number, source: "keyboard" | "mouse" | "programmatic", settled: boolean) {
    const event = this.createPlaylistSelectionEvent(item, index, source, settled);
    this.props.onPlaylistSelectionChange?.(event);
    return event;
  }

  private createPlaylistSelectionEvent(
    item: PlaylistEntry | null,
    index: number,
    source: "keyboard" | "mouse" | "programmatic",
    settled: boolean
  ): PlaylistSelectionEvent {
    return {
      index,
      item,
      song: this.resolveSongForItem(item),
      ...(item && this.shownListVersion(item) ? { listVersion: this.shownListVersion(item) } : {}),
      source,
      settled,
    };
  }

  /** Fetches the song versions the loaded list was made with (Leader.getListSongVersion). */
  private refreshListVersions() {
    const origin = this.state.playlistOrigin;
    if (!origin?.leaderId) return;
    void Database.getInstance()
      .refreshListSongVersions({ leaderId: origin.leaderId, date: new Date(origin.scheduledAt) })
      .then((changed) => {
        if (changed && this.mounted) this.setState((state) => ({ listVersionsRevision: state.listVersionsRevision + 1 }));
      })
      .catch((error) => console.warn("Playlist", "List song versions not refreshed", error));
  }

  /** The row's own version of its song, when this device shows another one (or
   *  none: a song it cannot see) and holds the list's. */
  private listVersionOf(item: PlaylistEntry): ListSongVersionText | undefined {
    return heldListVersion(item, this.resolveSongForItem(item));
  }

  /** The row shows and projects the list's version of its song: when chosen, or
   *  when this device has no other version of it. */
  private projectsListVersion(item: PlaylistEntry): boolean {
    return showsListVersion(item, this.resolveSongForItem(item));
  }

  /** Switches the row between the list's version of its song and the current one. */
  private toggleProjectListVersion(index: number) {
    const item = this.state.currentPlaylist.items[index];
    if (!item?.rev || !this.listVersionOf(item) || !this.resolveSongForItem(item)) return;
    chooseListVersion(item, !this.projectsListVersion(item));
  }

  private unsubscribeListVersionChoices?: () => void;

  /** A row was switched here or in the embedded client view: the selected row
   *  shows the other version at once. */
  private readonly handleListVersionChoice = (songId: string, rev: string) => {
    if (!this.mounted) return;
    this.setState(
      (state) => ({ listVersionsRevision: state.listVersionsRevision + 1 }),
      () => {
        const index = this.state.focusedIndex;
        const item = this.state.currentPlaylist.items[index];
        if (item?.songId === songId && item.rev === rev) this.emitPlaylistSelectionChange(item, index, "programmatic", true);
      }
    );
  };

  private openListVersionCompare(index: number) {
    const item = this.state.currentPlaylist.items[index];
    const current = item && this.resolveSongForItem(item);
    const mark = item && this.itemMark(item);
    const version = item && this.listVersionOf(item);
    if (!item || !current || !mark || !version) return;
    this.setState({ listVersionCompare: { index, list: listVersionSong(version), current, mark } });
  }

  private scheduleKeyboardArrowNavigation(direction: number, shiftKey: boolean) {
    this.pendingKeyboardNavDelta += direction;
    this.pendingKeyboardNavShift = shiftKey;

    if (this.keyboardNavRafId !== null) {
      return;
    }

    this.keyboardNavRafId = window.requestAnimationFrame(() => {
      this.keyboardNavRafId = null;

      const navDelta = this.pendingKeyboardNavDelta;
      const shift = this.pendingKeyboardNavShift;
      this.pendingKeyboardNavDelta = 0;
      this.pendingKeyboardNavShift = false;

      if (navDelta === 0) return;

      this.handleArrowNavigation(navDelta, shift);
    });
  }

  handleArrowNavigation(direction: number, shiftKey: boolean) {
    const { currentPlaylist, focusedIndex, selectionAnchor } = this.state;

    if (currentPlaylist.items.length === 0) return;

    let targetIndex: number;

    if (focusedIndex === -1) {
      // No focus, start with first or last item
      targetIndex = direction > 0 ? 0 : currentPlaylist.items.length - 1;
    } else {
      // Move from current focus
      targetIndex = focusedIndex + direction;

      // Clamp to valid range
      targetIndex = Math.max(0, Math.min(currentPlaylist.items.length - 1, targetIndex));

      // If we're at the edge and trying to go further, don't change anything
      if (targetIndex === focusedIndex) {
        return;
      }
    }

    let newSelectedItems: Set<number>;
    let newSelectionAnchor: number;

    if (shiftKey && selectionAnchor >= 0) {
      // Shift+Arrow: Extend selection from anchor to new focus
      newSelectedItems = new Set<number>();
      const start = Math.min(selectionAnchor, targetIndex);
      const end = Math.max(selectionAnchor, targetIndex);
      for (let i = start; i <= end; i++) {
        newSelectedItems.add(i);
      }
      newSelectionAnchor = selectionAnchor; // Keep the anchor
    } else {
      // Regular arrow: Single selection, new anchor
      newSelectedItems = new Set<number>();
      newSelectedItems.add(targetIndex);
      newSelectionAnchor = targetIndex;
    }

    this.setState({
      selectedItems: newSelectedItems,
      focusedIndex: targetIndex,
      selectionAnchor: newSelectionAnchor,
    });

    // Notify parent component
    const item = currentPlaylist.items[targetIndex];
    this.emitPlaylistSelectionChange(item, targetIndex, "keyboard", true);
  }

  handleMoveUp() {
    const { currentPlaylist, selectedItems, focusedIndex, selectionAnchor } = this.state;
    const selectedIndices = this.getSelectedIndices();
    if (selectedIndices.length === 0) return;

    // Check if we can move all selected items up
    if (selectedIndices[0] <= 0) return;
    this.recordPlaylistSnapshotForUndo();

    // Move all selected items up by 1 position in a single batch
    const newItems = [...currentPlaylist.items];
    const newSelected = new Set<number>();

    // Process in ascending order - each selected item swaps with item above
    for (const idx of selectedIndices) {
      [newItems[idx - 1], newItems[idx]] = [newItems[idx], newItems[idx - 1]];
      newSelected.add(idx - 1);
    }

    const newFocusedIndex = selectedItems.has(focusedIndex) ? focusedIndex - 1 : focusedIndex;
    const newSelectionAnchor = selectedItems.has(selectionAnchor) ? selectionAnchor - 1 : selectionAnchor;

    const updatedPlaylist = new Playlist(currentPlaylist.name, newItems, currentPlaylist.id);
    updatedPlaylist.modified = Date.now();

    this.setState(
      {
        currentPlaylist: updatedPlaylist,
        selectedItems: newSelected,
        focusedIndex: newFocusedIndex,
        selectionAnchor: newSelectionAnchor,
      },
      () => {
        this.savePlaylist(updatedPlaylist);
      }
    );
  }

  handleMoveDown() {
    const { currentPlaylist, selectedItems, focusedIndex, selectionAnchor } = this.state;
    const selectedIndices = this.getSelectedIndices();
    if (selectedIndices.length === 0) return;

    // Check if we can move all selected items down
    const lastIndex = selectedIndices[selectedIndices.length - 1];
    if (lastIndex >= currentPlaylist.items.length - 1) return;
    this.recordPlaylistSnapshotForUndo();

    // Move all selected items down by 1 position in a single batch
    const newItems = [...currentPlaylist.items];
    const newSelected = new Set<number>();

    // Process in descending order - each selected item swaps with item below
    for (let i = selectedIndices.length - 1; i >= 0; i--) {
      const idx = selectedIndices[i];
      [newItems[idx], newItems[idx + 1]] = [newItems[idx + 1], newItems[idx]];
      newSelected.add(idx + 1);
    }

    const newFocusedIndex = selectedItems.has(focusedIndex) ? focusedIndex + 1 : focusedIndex;
    const newSelectionAnchor = selectedItems.has(selectionAnchor) ? selectionAnchor + 1 : selectionAnchor;

    const updatedPlaylist = new Playlist(currentPlaylist.name, newItems, currentPlaylist.id);
    updatedPlaylist.modified = Date.now();

    this.setState(
      {
        currentPlaylist: updatedPlaylist,
        selectedItems: newSelected,
        focusedIndex: newFocusedIndex,
        selectionAnchor: newSelectionAnchor,
      },
      () => {
        this.savePlaylist(updatedPlaylist);
      }
    );
  }

  // Helper method to update playlist and notify parent if focused item changed
  // Also updates leader preferences for changed items (matching C# behavior from ProjectorForm.PlayModeChangedByLeader)
  private updatePlaylistItems(newItems: PlaylistEntry[], modifiedIndices: Set<number> | number[], updateLeaderProfile: boolean = true) {
    const { currentPlaylist, focusedIndex } = this.state;
    this.recordPlaylistSnapshotForUndo();
    const updatedPlaylist = new Playlist(currentPlaylist.name, newItems, currentPlaylist.id);
    updatedPlaylist.modified = Date.now();

    // Convert to Set for easy lookup
    const modifiedSet = modifiedIndices instanceof Set ? modifiedIndices : new Set(modifiedIndices);

    this.setState({ currentPlaylist: updatedPlaylist }, () => {
      this.savePlaylist(updatedPlaylist);

      // Update leader profile for modified items (matching C# database.UpdatePreference call)
      if (updateLeaderProfile) this.storeItemPreferences([...modifiedSet].map((idx) => newItems[idx]));

      // Notify parent if the focused item was one of the modified items
      if (focusedIndex >= 0 && modifiedSet.has(focusedIndex)) {
        this.emitPlaylistSelectionChange(newItems[focusedIndex], focusedIndex, "programmatic", true);
      }
    });
  }

  /** Stores edited playlist items as the selected leader's song preferences, as far as the
   *  profile update mode allows changes made in the UI. False when nothing was stored. */
  private storeItemPreferences(items: PlaylistEntry[]): boolean {
    if (!this.props.selectedLeader) return false;
    const db = Database.getInstance();
    const settings = this.props.settings;
    const updateMode = settings?.leaderProfileUpdateMode || "allSources";

    // Check if UI playlist changes should update the profile
    if (updateMode === "leaderPageOnly") {
      console.debug("PlaylistPanel", "Skipping profile update from UI changes (mode: leaderPageOnly)");
      return false;
    }
    // Allow updates from UI (uiChangesAlso or allSources)
    items.forEach((item) => {
      // Only update title if it differs from the original song title
      const song = this.props.songs.find((s) => s.Id === item.songId);
      const titleToSave = song && item.title === song.Title ? "" : item.title || "";
      if (song) {
        this.props.onPlaylistPreferenceUpdate?.({
          songId: item.songId,
          title: titleToSave,
          transpose: item.transpose,
          capo: item.capo,
          instructions: item.instructions,
        });
      }

      this.props.selectedLeader!.updatePreference(
        item.songId,
        {
          title: titleToSave,
          transpose: item.transpose,
          capo: item.capo,
          instructions: item.instructions,
        },
        db
      );
    });

    // Commit the mutated leader back into the canonical DB leader collection.
    // This keeps Settings/Leader views consistent even if selectedLeader was a stale reference.
    db.updateLeader(this.props.selectedLeader);
    return true;
  }

  handleTransposeUp() {
    const selectedIndices = this.getSelectedIndices();
    if (selectedIndices.length === 0) return;

    const { currentPlaylist } = this.state;
    const newItems = [...currentPlaylist.items];

    // Update all selected items in one go
    selectedIndices.forEach((selectedIndex) => {
      const item = newItems[selectedIndex].clone();
      item.transpose++;
      newItems[selectedIndex] = item;
    });

    this.updatePlaylistItems(newItems, selectedIndices);
  }

  handleTransposeDown() {
    const selectedIndices = this.getSelectedIndices();
    if (selectedIndices.length === 0) return;

    const { currentPlaylist } = this.state;
    const newItems = [...currentPlaylist.items];

    // Update all selected items in one go
    selectedIndices.forEach((selectedIndex) => {
      const item = newItems[selectedIndex].clone();
      item.transpose--;
      newItems[selectedIndex] = item;
    });

    this.updatePlaylistItems(newItems, selectedIndices);
  }

  handleCapoUp() {
    const selectedIndices = this.getSelectedIndices();
    if (selectedIndices.length === 0) return;

    const { currentPlaylist } = this.state;
    const newItems = [...currentPlaylist.items];

    // Update all selected items in one go
    selectedIndices.forEach((selectedIndex) => {
      const item = newItems[selectedIndex].clone();
      if (item.capo < 11) {
        item.capo++;
        newItems[selectedIndex] = item;
      }
    });

    this.updatePlaylistItems(newItems, selectedIndices);
  }

  handleCapoDown() {
    const selectedIndices = this.getSelectedIndices();
    if (selectedIndices.length === 0) return;

    const { currentPlaylist } = this.state;
    const newItems = [...currentPlaylist.items];

    // Update all selected items in one go
    selectedIndices.forEach((selectedIndex) => {
      const item = newItems[selectedIndex].clone();
      if (item.capo > -1) {
        item.capo--;
        newItems[selectedIndex] = item;
      }
    });

    this.updatePlaylistItems(newItems, selectedIndices);
  }

  handleSetTranspose(value: number, selectedIndices: number[] = this.getSelectedIndices()) {
    if (selectedIndices.length === 0) return;

    const { currentPlaylist } = this.state;
    const newItems = [...currentPlaylist.items];

    selectedIndices.forEach((selectedIndex) => {
      const item = newItems[selectedIndex].clone();
      item.transpose = value;
      newItems[selectedIndex] = item;
    });

    this.updatePlaylistItems(newItems, selectedIndices);
  }

  handleSetCapo(value: number, selectedIndices: number[] = this.getSelectedIndices()) {
    if (selectedIndices.length === 0) return;

    const { currentPlaylist } = this.state;
    const newItems = [...currentPlaylist.items];

    selectedIndices.forEach((selectedIndex) => {
      const item = newItems[selectedIndex].clone();
      item.capo = value;
      newItems[selectedIndex] = item;
    });

    this.updatePlaylistItems(newItems, selectedIndices);
  }

  /** The version of the song shown for an item, when it is another one than the item was made with. */
  private itemRevision(item: PlaylistEntry): PlaylistEntryRevision | null {
    return playlistEntryRevision(item, this.resolveSongForItem(item));
  }

  /** The item's mark of the version it was made with (common/list-song-version-info.ts). */
  private itemMark(item: PlaylistEntry): ListVersionMark | null {
    if (!item.rev) return null;
    const current = this.resolveSongForItem(item);
    const state = this.projectsListVersion(item) ? "shown" : this.listVersionOf(item) ? "held" : "none";
    const mark = listVersionMark(state === "shown" ? null : this.itemRevision(item), listVersionInfo(item, current), state, !!current);
    // A mark the user can do nothing with may be turned off (Settings → Playlist).
    if (mark && this.props.settings?.playlistShowUnreachableVersionMarks !== true && isUnreachableListVersionMark(mark)) return null;
    return mark;
  }

  /** The item takes the song's current version as its own: the mark goes. */
  acceptCurrentVersion(index: number) {
    const { currentPlaylist } = this.state;
    const item = currentPlaylist.items[index];
    const song = item && this.itemRevision(item) ? this.resolveSongForItem(item) : null;
    if (!song) return;
    const accepted = item.clone();
    accepted.rev = song.Rev;
    const newItems = [...currentPlaylist.items];
    newItems[index] = accepted;
    this.updatePlaylistItems(newItems, [index], false);
  }

  handleRemove() {
    const selectedIndices = this.getSelectedIndices();
    if (selectedIndices.length === 0) return;

    if (selectedIndices.length > 1 && this.props.showConfirm) {
      const t = this.props.t || ((key: string) => key);
      this.props.showConfirm(
        t("Confirm"),
        t("ConfirmDeletePlaylistItems").replace("{count}", selectedIndices.length.toString()),
        () => this.performRemoveSelectedItems(selectedIndices),
        undefined,
        { confirmText: t("DeleteSelected"), confirmDanger: true }
      );
      return;
    }

    this.performRemoveSelectedItems(selectedIndices);
  }

  private performRemoveSelectedItems(selectedIndices: number[]) {
    this.recordPlaylistSnapshotForUndo();

    const { currentPlaylist } = this.state;
    const newItems = [...currentPlaylist.items];

    // Remove items in reverse order to maintain correct indices during deletion
    const sortedIndices = [...selectedIndices].sort((a, b) => b - a); // Sort in descending order
    sortedIndices.forEach((index) => {
      newItems.splice(index, 1);
    });

    // Select the nearest remaining item after deletion (matching C# behavior)
    const lowestRemoved = Math.min(...selectedIndices);
    const newFocusedIndex = newItems.length === 0 ? -1 : Math.min(lowestRemoved, newItems.length - 1);

    const updatedPlaylist = new Playlist(currentPlaylist.name, newItems, currentPlaylist.id);
    updatedPlaylist.modified = Date.now();

    this.setState(
      {
        currentPlaylist: updatedPlaylist,
        selectedItems: newFocusedIndex >= 0 ? new Set<number>([newFocusedIndex]) : new Set<number>(),
        focusedIndex: newFocusedIndex,
        selectionAnchor: newFocusedIndex,
        // An empty working list no longer represents a shareable scheduled playlist.
        playlistOrigin: newItems.length === 0 ? null : this.state.playlistOrigin,
      },
      () => {
        if (newItems.length === 0) this.persistPlaylistOrigin(null);
        this.savePlaylist(updatedPlaylist);
        // Notify parent about new selection so display updates
        this.emitPlaylistSelectionChange(newFocusedIndex >= 0 ? newItems[newFocusedIndex] : null, newFocusedIndex, "programmatic", true);
      }
    );
  }

  handleAddFromList() {
    const { selectedSongFromList } = this.props;
    if (selectedSongFromList) {
      this.addSongToPlaylist(selectedSongFromList);
    }
  }

  handleEdit() {
    const selectedIndex = this.getFirstSelectedIndex();
    if (selectedIndex >= 0) {
      this.setState({ editingIndex: selectedIndex });
    }
  }

  handleTitleChange(index: number, newTitle: string) {
    const { currentPlaylist } = this.state;
    const newItems = [...currentPlaylist.items];
    const item = newItems[index].clone();

    // Ha üres stringet adunk meg, visszaállítjuk az eredeti song címet
    if (newTitle.trim() === "") {
      const song = this.props.songs.find((s) => s.Id === item.songId);
      item.title = song ? song.Title : "";
    } else {
      item.title = newTitle;
    }
    newItems[index] = item;

    // Use updatePlaylistItems to also update leader profile
    this.updatePlaylistItems(newItems, [index]);
  }

  handleTitleBlur() {
    this.setState({ editingIndex: -1 });
  }

  handleInstructionsClick(index: number) {
    const { currentPlaylist } = this.state;
    const item = currentPlaylist.items[index];

    this.setState({
      editingInstructions: { item, index },
      showInstructionsEditor: true,
    });
  }

  /** Stores an item's instructions as the selected leader's preference for its song
   *  (the instructions editor's "Store instructions in leader profile"). */
  private storeInstructionsInProfile(item: PlaylistEntry) {
    const db = Database.getInstance();
    const song = this.props.songs.find((s) => s.Id === item.songId);
    if (!song) return;
    this.props.onPlaylistPreferenceUpdate?.({
      songId: song.Id,
      title: item.title,
      transpose: item.transpose,
      capo: item.capo,
      type: undefined,
      instructions: item.instructions,
    });

    if (this.props.selectedLeader) {
      // Use the selected leader from props (passed from LeaderContext)
      this.props.selectedLeader.updatePreference(
        song.Id,
        {
          instructions: item.instructions,
        },
        db
      );
      // Commit back to canonical DB collection so Settings sees the update immediately.
      db.updateLeader(this.props.selectedLeader);
    }
  }

  handleInstructionsSave(instructions: string, storeInProfile: boolean) {
    const { editingInstructions } = this.state;
    if (!editingInstructions) return;

    const { item, index } = editingInstructions;
    const updatedItem = item.clone();
    updatedItem.instructions = instructions;

    this.updatePlaylistItem(index, updatedItem);

    // Store in profile if requested
    if (storeInProfile) this.storeInstructionsInProfile(updatedItem);

    persistedInstructionsEditorState = null;
    this.setState({
      showInstructionsEditor: false,
      editingInstructions: null,
    });
  }

  handleInstructionsClose() {
    persistedInstructionsEditorState = null;
    this.setState({
      showInstructionsEditor: false,
      editingInstructions: null,
    });
  }

  private tryRestoreInstructionsEditorAfterRemount(): void {
    if (!persistedInstructionsEditorState) return;
    if (this.props.remotePlaylist) return;
    if (this.state.showInstructionsEditor) return;

    const { currentPlaylist } = this.state;
    if (!currentPlaylist.items.length) return;

    const persisted = persistedInstructionsEditorState;

    let index = -1;
    if (
      persisted.index >= 0 &&
      persisted.index < currentPlaylist.items.length &&
      currentPlaylist.items[persisted.index].songId === persisted.songId
    ) {
      index = persisted.index;
    } else {
      index = currentPlaylist.items.findIndex((item) => item.songId === persisted.songId);
    }
    if (index < 0 || index >= currentPlaylist.items.length) return;

    const item = currentPlaylist.items[index].clone();
    item.instructions = persisted.instructions;

    // Wait until the referenced song is available before consuming persisted state.
    if (!this.props.songs.some((s) => s.Id === item.songId)) return;

    persistedInstructionsEditorState = null;
    this.setState({
      editingInstructions: { item, index },
      showInstructionsEditor: true,
    });
  }

  private confirmAsync(title: string, message: string, options?: ConfirmOptions): Promise<boolean> {
    const { showConfirm } = this.props;
    if (!showConfirm) return Promise.resolve(true);
    return new Promise((resolve) =>
      showConfirm(
        title,
        message,
        () => resolve(true),
        () => resolve(false),
        options
      )
    );
  }

  /** Asks before a list becomes public (sharing does that), telling which of its songs
   *  others see in another version; a public one is asked about only for those songs. */
  private async confirmMakePublic(leaderId: string, playlist: Playlist): Promise<boolean> {
    const { t } = this.props;
    const note = unpublishedListNote(await unpublishedListSongs(leaderId, playlist.items), t);
    if (playlist.isPublic)
      return (
        !note ||
        this.confirmAsync(t("PublicListUnpublishedTitle"), withNote(t("AskSharePublicListAnyway"), playlist.name, note), {
          confirmText: t("SharePlaylist"),
        })
      );
    return this.confirmAsync(t("MakePlaylistPublicTitle"), withNote(t("AskMakePlaylistPublic"), playlist.name, note), {
      confirmText: t("MakePlaylistPublicConfirm"),
    });
  }

  /** Saving over a public list publishes what is saved: the same information first. */
  private async confirmSaveOverPublic(leader: Leader, date: Date, refreshVersions: boolean): Promise<boolean> {
    const stored = leader.getPlaylist(date);
    if (!stored?.isPublic || !staysPublicWhenSaved(stored.name, date)) return true;
    const { t } = this.props;
    const { items } = this.state.currentPlaylist;
    const saved = refreshVersions ? applyVersionRefresh(items, this.versionRefresh().rows, entryWithRev) : items;
    const note = unpublishedListNote(await unpublishedListSongs(leader.id, withKnownRevs(saved)), t);
    return (
      !note ||
      this.confirmAsync(t("PublicListUnpublishedTitle"), withNote(t("AskSavePublicListAnyway"), stored.name, note), { confirmText: t("Save") })
    );
  }

  // Share the exact leader playlist this working copy came from. Content equality only
  // validates that the working copy still represents that source; it never selects a source.
  // Stores the list and makes it public: a shared link opens only a public list.
  private publishPlaylistForShare = async (leaderId: string, date: Date, playlist: Playlist): Promise<boolean> => {
    try {
      const result = await cloudApi.storeList(
        true,
        {
          label: playlist.name,
          scheduled: date.getTime(),
          songs: playlist.items.map((item) => item.toJSON()),
        },
        leaderId,
        { makePublic: true }
      );
      if (result === "OK") {
        const leader = Database.getInstance().getLeaderById(leaderId);
        if (leader) Database.getInstance().setPlaylistPublic(leader, date, true);
        return true;
      }
      this.props.onError?.(
        "SaveFailed",
        result === "EXPIRED" ? this.props.t("PlaylistTooOldToStore") : result || "The playlist could not be published before sharing."
      );
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      this.props.onError?.("SaveFailed", details);
    }
    return false;
  };

  /** The load dialog's public switch of an own leader's stored list. It changes
   *  only the visibility of the list the cloud holds, never its songs (another
   *  device may have changed them meanwhile). A list the cloud does not have yet
   *  is uploaded as public, but never over a list stored there for that date. */
  private handleTogglePlaylistPublic = async (date: Date, leader: Leader, makePublic: boolean): Promise<void> => {
    const playlist = leader.getPlaylist(date);
    if (!playlist) return;
    if (makePublic && isPersonalScheduleDate(date)) return;
    if (makePublic && !(await this.confirmMakePublic(leader.id, playlist))) return;
    const { t } = this.props;
    try {
      const result = await setStoredPlaylistPublic(
        leader.id,
        { label: playlist.name, scheduled: date, songs: playlist.items.map((item) => item.toJSON()) },
        makePublic
      );
      if (result === "OVERWRITE" || result === "EXPIRED") {
        this.props.onError?.("SaveFailed", t(result === "EXPIRED" ? "PlaylistTooOldToStore" : "PlaylistPublicSyncFirst"));
        return;
      }
      if (result === "OK") Database.getInstance().setPlaylistPublic(leader, date, makePublic);
      else this.props.onError?.("SaveFailed", result || t("PlaylistPublicChangeFailed"));
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      this.props.onError?.("SaveFailed", details);
    }
  };

  private handleSharePlaylist = async () => {
    const resolved = this.resolveCurrentPlaylistOrigin();
    if (!resolved) return;
    const { leaderId, label } = resolved.origin;
    if (!(await this.prepareListForShare(leaderId, resolved.date, resolved.playlist))) return;
    await sharePublicLink(buildPlaylistShareUrl(leaderId, label), label, this.props.t("ShareLinkCopied"));
  };

  /** An own leader's list is stored and made public before its link is shared.
   *  Another leader's list, or one of a leader synchronized with read access
   *  only, can only be shared when it is public already: a link to a list seen
   *  through the group circle would not open for the recipient. */
  private async prepareListForShare(leaderId: string, date: Date, playlist: Playlist, asked = false): Promise<boolean> {
    if (isPersonalScheduleDate(date)) {
      this.props.onError?.("SaveFailed", this.props.t("PersonalListCannotShare"));
      return false;
    }
    const db = Database.getInstance();
    if (db.getLeaderById(leaderId) && db.canUpdateLeader(leaderId)) {
      if (!(asked && playlist.isPublic) && !(await this.confirmMakePublic(leaderId, playlist))) return false;
      return this.publishPlaylistForShare(leaderId, date, playlist);
    }
    if (playlist.isPublic) return true;
    this.props.onError?.("SaveFailed", this.props.t("PlaylistNotPublicCannotShare"));
    return false;
  }

  /** `asked`: the save just told about the list's unpublished song versions. */
  private handleShareScheduledPlaylist = async (date: Date, leader: Leader, asked = false): Promise<void> => {
    const scheduled = findScheduledPlaylist(leader, date);
    if (!scheduled) return;
    const label = scheduled.playlist.name;
    if (!(await this.prepareListForShare(leader.id, scheduled.date, scheduled.playlist, asked))) return;
    await sharePublicLink(buildPlaylistShareUrl(leader.id, label), label, this.props.t("ShareLinkCopied"));
  };

  // Save playlist - matching C# OnPlayListSave
  async handleSavePlaylist() {
    const selectedLeader = this.props.selectedLeader;

    if (selectedLeader) {
      // Save to leader's schedule
      this.setState({
        showScheduleDialog: true,
        scheduleDialogMode: "save",
      });
    } else {
      // Save to file
      await this.savePlaylistToFile();
    }
  }

  // Load playlist - matching C# OnPlayListLoad. Like Save: from the calendar when a
  // leader is selected (the dialog also offers the other own and the public leaders),
  // from a file otherwise.
  async handleLoadPlaylist() {
    if (!this.props.selectedLeader) {
      await this.loadPlaylistFromFile();
      return;
    }
    // Public profiles are a separate read-only mirror, so refresh them whenever
    // the picker is opened instead of relying on an unrelated database sync.
    // Existing local data lets the dialog open immediately.
    const refreshPromise = Database.getInstance().updatePublicLeaders({ supersede: true });
    this.setState({
      showScheduleDialog: true,
      scheduleDialogMode: "load",
    });
    void refreshPromise.then(() => {
      if (!this.mounted || !this.state.showScheduleDialog || this.state.scheduleDialogMode !== "load") return;
      this.setState((state) => ({ publicLeadersRevision: state.publicLeadersRevision + 1 }));
    });
  }

  // Handle schedule dialog date selection. `leader` is the leader chosen inside
  // the dialog (load mode can switch to any own/public leader; save mode always
  // returns the own selected leader).
  async handleScheduleDateSelected(date: Date, leader: Leader, shareAfterSave = false, personalName?: string, refreshVersions = false) {
    const { scheduleDialogMode } = this.state;
    if (scheduleDialogMode === "save") {
      // One question at a time; declined: the dialog stays, with the choices made in it.
      if (this.checkingSave) return;
      this.checkingSave = true;
      try {
        if (!(await this.confirmSaveOverPublic(leader, date, refreshVersions))) return;
      } finally {
        this.checkingSave = false;
      }
      if (!this.mounted || !this.state.showScheduleDialog) return;
    }

    this.setState({
      showScheduleDialog: false,
      scheduleDialogMode: null,
    });

    if (scheduleDialogMode === "save") {
      // Save playlist to leader's schedule
      const scheduled = this.saveToSchedule(leader, date, personalName, refreshVersions);
      if (scheduled && shareAfterSave) await this.handleShareScheduledPlaylist(scheduled.date, leader, true);
    } else if (scheduleDialogMode === "load") {
      // Load playlist from leader's schedule
      const scheduled = findScheduledPlaylist(leader, date, 24 * 60 * 60 * 1000);
      if (scheduled) {
        void this.loadScheduledPlaylist(leader.id, scheduled.date, scheduled.playlist);
      }
    }
  }

  /** What saving the working list with the songs' current versions changes. */
  private versionRefresh(): PlaylistVersionRefresh {
    return planVersionRefresh(
      this.state.currentPlaylist.items,
      (item) => this.resolveSongForItem(item),
      (item) => this.projectsListVersion(item)
    );
  }

  /** Stores the working list for the leader's date (a personal list on a reserved date) and makes
   *  that stored list its source, as the Save dialog does. Null when nothing was stored.
   *  `refreshVersions`: with the songs' current versions, which the working list takes too; by
   *  default (no dialog asked) when it is saved elsewhere than where it came from. */
  saveToSchedule(
    leader: Leader,
    date: Date,
    personalName?: string,
    refreshVersions = !isPlaylistPlace(this.state.playlistOrigin ?? readPlaylistPlace(), leader.id, date)
  ): ScheduledPlaylist | null {
    const { currentPlaylist } = this.state;
    const rows = refreshVersions ? this.versionRefresh().rows : [];
    const items = applyVersionRefresh(currentPlaylist.items, rows, entryWithRev);
    const playlist = rows.length ? new Playlist(currentPlaylist.name, items, currentPlaylist.id) : currentPlaylist;
    Database.getInstance().schedule(leader, date, playlist, personalName);
    const scheduled = findScheduledPlaylist(leader, date);
    if (scheduled) {
      if (rows.length) this.updatePlaylistItems(items, [], false);
      const origin = createPlaylistOrigin(leader.id, scheduled.date, scheduled.playlist);
      this.legacyScheduleDate = null;
      this.setState({ playlistOrigin: origin });
      this.persistPlaylistOrigin(origin);
    }
    return scheduled;
  }

  // Re-fetch the public-leader mirror on demand (the dialog's 🔄 button), then
  // re-render so the dialog's public group reflects the fresh lists.
  async handleRefreshPublicLeaders() {
    await Database.getInstance().updatePublicLeaders({ supersede: true });
    if (!this.mounted) return;
    this.setState((state) => ({ publicLeadersRevision: state.publicLeadersRevision + 1 }));
  }

  /** The embedded client view saved the working list: like this panel's own
   *  save, the stored list becomes the working list's source, but only while
   *  the working list still holds the saved songs. */
  private handleStoredPlaylistSaved = (event: Event): void => {
    const { origin, playlist } = (event as CustomEvent<StoredPlaylistSaved>).detail;
    const { currentPlaylist } = this.state;
    if (!currentPlaylist.equals(playlist)) {
      // Saved with the songs' current versions: the working list takes them too.
      const items = currentPlaylist.items.map((item, index) => entryWithRev(item, playlist.items[index]?.rev ?? item.rev));
      if (!new Playlist(currentPlaylist.name, items, currentPlaylist.id).equals(playlist)) return;
      this.updatePlaylistItems(items, [], false);
    }
    this.legacyScheduleDate = null;
    this.setState({ playlistOrigin: origin });
    this.persistPlaylistOrigin(origin);
  };

  private handleStoredPlaylistChange = (event: Event): void => {
    this.applyStoredPlaylistChange((event as CustomEvent<StoredPlaylistOriginChange>).detail);
  };

  private applyStoredPlaylistChange(change: StoredPlaylistOriginChange): void {
    const updateSnapshot = (snapshot: PlaylistHistorySnapshot) => {
      const origin = updateStoredPlaylistOrigin(snapshot.origin, change);
      return origin === snapshot.origin ? snapshot : { ...snapshot, origin };
    };
    this.undoStack = this.undoStack.map(updateSnapshot);
    this.redoStack = this.redoStack.map(updateSnapshot);
    const playlistOrigin = updateStoredPlaylistOrigin(this.state.playlistOrigin, change);
    if (playlistOrigin !== this.state.playlistOrigin) {
      this.setState({ playlistOrigin });
      this.persistPlaylistOrigin(playlistOrigin);
    }
  }

  private handleDeleteScheduledPlaylist = (date: Date, leader: Leader): void => {
    const playlist = leader.getPlaylist(date);
    if (playlist && Database.getInstance().removeScheduledPlaylist(leader, date)) {
      this.applyStoredPlaylistChange({ origin: createPlaylistOrigin(leader.id, date, playlist), newLabel: null });
    }
  };

  private handleRenamePersonal = (date: Date, leader: Leader, name: string): void => {
    const playlist = leader.getPlaylist(date);
    if (playlist && Database.getInstance().renamePersonal(leader, date, name)) {
      this.applyStoredPlaylistChange({
        origin: createPlaylistOrigin(leader.id, date, playlist),
        newLabel: leader.getPlaylist(date)?.name ?? null,
      });
    }
  };

  handleScheduleDialogCancel() {
    this.setState({
      showScheduleDialog: false,
      scheduleDialogMode: null,
    });
  }

  // Save mode targets the own selected leader only; load mode also offers every
  // other own leader and the read-only public leaders, with in-dialog refresh.
  private renderScheduleDialog(mode: "save" | "load") {
    const db = Database.getInstance();
    const ownLeaders = db.getAllLeaders();
    const publicLeaders = db.getPublicLeaders();
    const dialogLeader = this.props.selectedLeader ?? (mode === "load" ? (ownLeaders[0] ?? publicLeaders[0]) : undefined);
    if (!dialogLeader) return null;
    return (
      <ScheduleDialog
        leader={dialogLeader}
        mode={mode}
        ownLeaders={mode === "load" ? ownLeaders : undefined}
        publicLeaders={mode === "load" ? publicLeaders : undefined}
        onRefreshPublic={mode === "load" ? this.handleRefreshPublicLeaders : undefined}
        canUpdateLeader={(leaderId) => db.canUpdateLeader(leaderId)}
        onConfirm={this.handleScheduleDateSelected}
        onDeletePlaylist={this.handleDeleteScheduledPlaylist}
        onRenamePersonal={this.handleRenamePersonal}
        onTogglePublic={this.handleTogglePlaylistPublic}
        onShare={(date, leader) => this.handleShareScheduledPlaylist(date, leader)}
        onCancel={this.handleScheduleDialogCancel}
        initialDate={this.getScheduleDate() ?? this.legacyScheduleDate}
        versionRefresh={mode === "save" ? { refresh: this.versionRefresh(), source: this.state.playlistOrigin ?? readPlaylistPlace() } : undefined}
      />
    );
  }

  // Save playlist to file - matching C# SavePlayListToFile
  async savePlaylistToFile(): Promise<PlaylistFileResult> {
    const { currentPlaylist } = this.state;
    const playlistStr = currentPlaylist.toString();

    // Check if we're in Electron mode
    if (window.electronAPI?.savePlaylistFile) {
      const result = await window.electronAPI.savePlaylistFile(playlistStr);
      if (result.success) {
        console.info("Playlist", "Playlist saved to:", result.filePath);
        return { status: "done" };
      } else if (this.isDialogCancellation(result.error)) {
        return { status: "cancelled" };
      } else {
        console.error("Playlist", "Failed to save playlist", result.error);
        if (this.props.onError) {
          this.props.onError("SaveFailed", result.error || "Unknown error");
        }
        return { status: "failed", error: result.error || "Unknown error" };
      }
    } else {
      // Web/Android: a download, or the Android document picker
      try {
        await saveGeneratedFile(new Blob([playlistStr], { type: "text/plain" }), "playlist.ppl");
        return { status: "done" };
      } catch (error) {
        console.error("Playlist", "Failed to save playlist", error);
        const details =
          error instanceof FileSaveUnsupportedError ? this.props.t("FileSaveUnsupported") : error instanceof Error ? error.message : String(error);
        this.props.onError?.("SaveFailed", details);
        return { status: "failed", error: details };
      }
    }
  }

  // Load playlist from file - matching C# LoadPlaylistFromFile
  async loadPlaylistFromFile(): Promise<PlaylistFileResult> {
    // Check if we're in Electron mode
    if (window.electronAPI?.loadPlaylistFile) {
      const result = await window.electronAPI.loadPlaylistFile();
      if (result.success && result.content) {
        await this.loadPlaylistData(result.content);
        return { status: "done" };
      } else if (this.isDialogCancellation(result.error)) {
        return { status: "cancelled" };
      } else if (result.error) {
        console.error("Playlist", "Failed to load playlist", result.error);
        if (this.props.onError) {
          this.props.onError("LoadFailed", result.error || "Unknown error");
        }
        return { status: "failed", error: result.error };
      }
      return { status: "failed", error: "The playlist file is empty." };
    } else {
      // Web mode - use file input
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".ppl";
      input.onchange = (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (file) {
          const reader = new FileReader();
          reader.onload = (e) => {
            const content = e.target?.result as string;
            void this.loadPlaylistData(content);
          };
          reader.readAsText(file);
        }
      };
      input.click();
      return { status: "pending" };
    }
  }

  // Load playlist data - matching C# LoadPlaylistData
  loadPlaylistData(data: string): Promise<void> {
    return this.replaceCurrentPlaylist(Playlist.parse(data), null);
  }

  private replaceCurrentPlaylist(playlist: Playlist, origin: PlaylistOrigin | null): Promise<void> {
    this.recordPlaylistSnapshotForUndo();
    this.legacyScheduleDate = null;
    return this.commitState(
      {
        currentPlaylist: playlist,
        playlistOrigin: origin,
        selectedItems: new Set<number>(),
        focusedIndex: -1,
        selectionAnchor: -1,
      },
      () => {
        this.persistPlaylistOrigin(origin);
        this.savePlaylist(playlist);
        this.updatePlaylistItemStates();
      }
    );
  }

  handleKeyDown(e: KeyboardEvent) {
    const { selectedItems, currentPlaylist, focusedIndex } = this.state;
    const isSpaceKey = e.key === " " || e.key === "Spacebar";
    const pageStep = this.getPageNavigationStep();
    const isAccel = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    // Standard accelerators: Select All / Undo / Redo
    if (isAccel && key === "a") {
      e.preventDefault();
      this.handleSelectAll();
      return;
    }

    if (isAccel && key === "z" && !e.shiftKey) {
      e.preventDefault();
      this.handleUndo();
      return;
    }

    if ((isAccel && key === "y") || (isAccel && e.shiftKey && key === "z")) {
      e.preventDefault();
      this.handleRedo();
      return;
    }

    // Navigation keys - ArrowUp/ArrowDown for selection
    if (e.key === "ArrowUp" && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      this.scheduleKeyboardArrowNavigation(-1, e.shiftKey);
      return;
    } else if (e.key === "ArrowDown" && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      this.scheduleKeyboardArrowNavigation(1, e.shiftKey);
      return;
    } else if (e.key === "PageUp" && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      this.scheduleKeyboardArrowNavigation(-pageStep, e.shiftKey);
      return;
    } else if (e.key === "PageDown" && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      this.scheduleKeyboardArrowNavigation(pageStep, e.shiftKey);
      return;
    } else if (isSpaceKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      this.scheduleKeyboardArrowNavigation(e.shiftKey ? -pageStep : pageStep, e.shiftKey);
      return;
    } else if (e.key === "Home" && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (currentPlaylist.items.length === 0) return;
      const baseIndex = focusedIndex >= 0 ? focusedIndex : currentPlaylist.items.length - 1;
      this.scheduleKeyboardArrowNavigation(-baseIndex, e.shiftKey);
      return;
    } else if (e.key === "End" && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (currentPlaylist.items.length === 0) return;
      const baseIndex = focusedIndex >= 0 ? focusedIndex : 0;
      this.scheduleKeyboardArrowNavigation(currentPlaylist.items.length - 1 - baseIndex, e.shiftKey);
      return;
    }

    // Delete should work regardless of anchor/index so long as anything is selected.
    if (e.key === "Delete") {
      if (selectedItems.size === 0) return;
      e.preventDefault();
      this.handleRemove();
      return;
    }

    // The rest requires at least one item selected
    if (selectedItems.size === 0) return;

    const selectedIndex = this.getFirstSelectedIndex();
    if (selectedIndex === -1) return;

    // Ctrl+Up: Move item up
    if (e.ctrlKey && e.key === "ArrowUp") {
      e.preventDefault();
      this.handleMoveUp();
    }
    // Ctrl+Down: Move item down
    else if (e.ctrlKey && e.key === "ArrowDown") {
      e.preventDefault();
      this.handleMoveDown();
    }
    // Alt+Up: Transpose up
    else if (e.altKey && e.key === "ArrowUp") {
      e.preventDefault();
      this.handleTransposeUp();
    }
    // Alt+Down: Transpose down
    else if (e.altKey && e.key === "ArrowDown") {
      e.preventDefault();
      this.handleTransposeDown();
    }
  }

  getSongTitle(item: PlaylistEntry): string {
    const song = this.props.songs.find((s) => s.Id === item.songId);
    if (!song) return item.title || "Unknown";

    return item.title || song.Title;
  }

  formatTranspose(val: number): string {
    if (val < 0) return "b" + Math.abs(val).toString();
    if (val > 0) return "#" + val.toString();
    return "";
  }

  formatCapo(val: number): string {
    return val >= 0 ? val.toString() : "";
  }

  // Calculate display mode for a song by analyzing its sections (matching C# UpdateSectionList logic)
  calculateSongDisplayMode(song: Song | undefined, settings: Settings | null, mask: number): DisplayMode {
    if (!song) return DisplayMode.Normal;

    // Create section generator if not exists
    if (!this.sectionGenerator) {
      this.sectionGenerator = new SectionGenerator();
    }

    // Prepare display settings (matching PreviewPanel settings)
    const displayWidth = 1280;
    const displayHeight = 720;

    // Calculate render rectangle with margins applied - matching C# UpdateDisplayArea logic
    const marginLeft = settings?.displayBorderRect?.left || 0;
    const marginRight = settings?.displayBorderRect?.width || 0; // right is stored as width
    const marginTop = settings?.displayBorderRect?.top || 0;
    const marginBottom = settings?.displayBorderRect?.height || 0; // bottom is stored as height

    const renderWidth = displayWidth - Math.floor((displayWidth * (marginLeft + marginRight)) / 100);
    const renderHeight = displayHeight - Math.floor((displayHeight * (marginTop + marginBottom)) / 100);

    const actualFontSize = SectionRenderer.calculateActualFontSize(settings?.displayFontSize || 16, displayWidth, displayHeight);

    const displaySettings: DisplaySettings = {
      fontFamily: settings?.displayFontName || "Arial",
      fontSize: actualFontSize,
      bold: settings?.displayFontBold || false,
      italic: settings?.displayFontItalic || false,
      underline: settings?.displayFontUnderline || false,
      alignment: settings?.displayFontAlign || "center",
      renderRectWidth: renderWidth,
      renderRectHeight: renderHeight,
      contentBasedSections: settings?.contentBasedSections ?? false,
      checkSectionsProjectable: settings?.checkSectionsProjectable ?? true,
      allowFontSizeReduction: settings?.displayAllowFontSizeReduction ?? true,
      displayFaultThreshold: settings?.displayFaultThreshold ?? 10,
      nonSplittingWords: settings?.useNonSplittingWords ? (settings?.nonSplittingWordList ?? []) : [],
      displayMinimumFontSize: settings?.displayMinimumFontSize || 0,
      displayMinimumFontSizePercent: settings?.displayMinimumFontSizePercent || 70,
    };

    // Generate sections (don't apply instructions for playlist - matches C# logic)
    const sections = this.sectionGenerator.updateSectionList(song, displaySettings, false, "");

    // Find highest display mode (matching C# logic: if ((nModeMask & (int)mode) != 0 && songMode < mode) songMode = mode;)
    let maxMode = DisplayMode.Normal;
    for (const section of sections) {
      let sectionMode = DisplayMode.Normal;

      // Determine section mode based on label
      if (section.label === null) {
        sectionMode = DisplayMode.Crops;
      } else if (section.label === "") {
        sectionMode = DisplayMode.Shrink;
      }

      // Only consider this mode if it matches the mask
      if ((mask & sectionMode) !== 0 && maxMode < sectionMode) {
        maxMode = sectionMode;
        if (maxMode === DisplayMode.Crops) {
          break; // Crops is the highest mode, no need to continue
        }
      }
    }

    return maxMode;
  }

  private sectionGenerator: SectionGenerator | null = null;

  // Get background color for display mode (matching C# StateColor logic)
  getStateColor(mode: DisplayMode, settings: Settings | null): string {
    if (!settings) return "transparent";
    switch (mode) {
      case DisplayMode.Crops:
        return settings.checkSectionsProjectable ? settings.displayCroppedTextBgColor || "transparent" : "transparent";
      case DisplayMode.Shrink:
        // Check if font reduction should be shown in playlist
        return settings.displayShowFontSizeReduction === "BOTH" || settings.displayShowFontSizeReduction === "PLAYLIST"
          ? settings.displayShrinkedTextBgColor || "transparent"
          : "transparent";
      default:
      case DisplayMode.Normal:
        return "transparent";
    }
  }

  private stopPlaylistItemStateUpdates() {
    if (this.colorUpdateTimer !== null) {
      clearTimeout(this.colorUpdateTimer);
      this.colorUpdateTimer = null;
    }
    if (this.colorUpdateIdleCallback !== null && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(this.colorUpdateIdleCallback);
      this.colorUpdateIdleCallback = null;
    }
  }

  // Processes one item at a time so long playlists never monopolize the renderer.
  onPlaylistDisplayCheckTimerTick = (): boolean => {
    const { currentPlaylist } = this.state;
    const items = currentPlaylist.items;

    const settings = {
      checkSectionsProjectable: true,
      displayShowFontSizeReduction: "BOTH",
      displayCroppedTextBgColor: "#de9191",
      displayShrinkedTextBgColor: "#fffa9e",
      displayPlaylistUpdateInterval: 100,
      ...readPersistedSettings(),
    } as Settings;

    // Calculate mask to determine what to check (matching C# logic)
    let mask = 0;
    if (settings.checkSectionsProjectable) {
      mask |= DisplayMode.Crops; // Add Crops bit to mask
    }
    const showFontReduction = settings.displayShowFontSizeReduction === "BOTH" || settings.displayShowFontSizeReduction === "PLAYLIST";
    if (showFontReduction) {
      mask |= DisplayMode.Shrink; // Add Shrink bit to mask
    }
    if (mask === 0) {
      this.setState({ itemColors: new Map() });
      return false;
    }

    // Process unchecked items (matching C# foreach loop with checkedPlayListItems check)
    for (let index = 0; index < items.length; index++) {
      if (!this.checkedPlayListItems.has(index)) {
        const item = items[index];
        const song = this.props.songs.find((s) => s.Id === item.songId);

        const mode = this.calculateSongDisplayMode(song, settings, mask);
        const color = this.getStateColor(mode, settings);

        this.setState((prevState) => {
          const newColors = new Map(prevState.itemColors);
          newColors.set(index, color);
          return { itemColors: newColors };
        });

        this.checkedPlayListItems.add(index);

        // Process only ONE item per tick, then return (matching C# logic)
        if (mask !== 0) return true;
      }
    }

    return false;
  };

  private schedulePlaylistItemStateUpdate(mode: Settings["playlistProjectionCheckMode"], interval: number) {
    if (mode === "auto" && typeof window.requestIdleCallback === "function") {
      this.colorUpdateIdleCallback = window.requestIdleCallback(
        () => {
          this.colorUpdateIdleCallback = null;
          if (this.onPlaylistDisplayCheckTimerTick()) this.schedulePlaylistItemStateUpdate(mode, interval);
        },
        { timeout: 500 }
      );
      return;
    }

    const delay = mode === "auto" ? Math.max(100, interval) : interval;
    this.colorUpdateTimer = setTimeout(() => {
      this.colorUpdateTimer = null;
      if (this.onPlaylistDisplayCheckTimerTick()) this.schedulePlaylistItemStateUpdate(mode, interval);
    }, delay);
  }

  // Start/restart playlist coloring update.
  updatePlaylistItemStates() {
    const { currentPlaylist } = this.state;
    this.stopPlaylistItemStateUpdates();

    if (currentPlaylist.items.length > 0) {
      this.checkedPlayListItems.clear();
      const settings = readPersistedSettings();
      const mode =
        settings.playlistProjectionCheckMode === "off" ||
        settings.playlistProjectionCheckMode === "on" ||
        settings.playlistProjectionCheckMode === "auto"
          ? settings.playlistProjectionCheckMode
          : settings.displayPlaylistUpdateInterval === -1
            ? "off"
            : "auto";
      if (mode === "off") {
        this.setState({ itemColors: new Map() });
        return;
      }
      const interval = Math.max(20, Math.min(500, settings.displayPlaylistUpdateInterval ?? 100));
      this.schedulePlaylistItemStateUpdate(mode, interval);
    }
  }

  render() {
    const {
      currentPlaylist,
      selectedItems,
      focusedIndex,
      editingIndex,
      showInstructionsEditor,
      editingInstructions,
      showScheduleDialog,
      scheduleDialogMode,
      contextMenu,
    } = this.state;

    const isDisabled = this.props.disabled || false;
    const showButtons = this.props.settings?.fullViewPlaylistShowButtons !== false;
    const showKey = this.props.settings?.fullViewPlaylistShowKey === true;
    const hasSelection = selectedItems.size > 0;
    const canMoveUp = hasSelection && this.getFirstSelectedIndex() > 0;
    const canMoveDown = hasSelection && this.getLastSelectedIndex() < currentPlaylist.items.length - 1;
    const t = this.props.t || ((key: string) => key);
    const contextTargetItem = contextMenu && contextMenu.targetIndex >= 0 ? currentPlaylist.items[contextMenu.targetIndex] : null;
    const contextTargetMark = contextTargetItem ? this.itemMark(contextTargetItem) : null;
    const contextOnItem = !!contextMenu && contextMenu.targetIndex >= 0;
    const showShortcutHints = contextMenu?.showShortcutHints ?? false;
    // On a selected item the menu acts on the selection, on any other item on that item only.
    const menuIndices = contextOnItem ? this.contextMenuIndices() : [];
    const menuOnSelection = !!contextMenu && selectedItems.has(contextMenu.targetIndex);
    const menuCanMoveUp = menuIndices.length > 0 && menuIndices[0] > 0;
    const menuCanMoveDown = menuIndices.length > 0 && menuIndices[menuIndices.length - 1] < currentPlaylist.items.length - 1;
    const moveMenuItem = (delta: 1 | -1) => {
      if (menuOnSelection) {
        if (delta < 0) this.handleMoveUp();
        else this.handleMoveDown();
      } else if (contextMenu) this.movePlaylistItem(contextMenu.targetIndex, contextMenu.targetIndex + delta);
    };

    const currentTranspose = contextTargetItem?.transpose ?? 0;
    const currentCapo = contextTargetItem?.capo ?? -1;

    const undoRedoItems: ContextMenuItem[] = [
      {
        label: t("ChpMenuUndo"),
        value: "undo",
        disabled: isDisabled || this.undoStack.length === 0,
        iconClass: "fa fa-undo",
        shortcut: showShortcutHints ? "Ctrl/Cmd+Z" : undefined,
      },
      {
        label: t("ChpMenuRedo"),
        value: "redo",
        disabled: isDisabled || this.redoStack.length === 0,
        iconClass: "fa fa-repeat",
        shortcut: showShortcutHints ? "Ctrl+Y / Cmd+Shift+Z" : undefined,
      },
    ];

    const viewItems: ContextMenuItem[] = [
      { separator: true, label: "", value: "__separator_view" },
      { label: t("PlaylistShowButtons"), value: "show_buttons", checked: showButtons },
      { label: t("PlaylistShowKey"), value: "show_key", checked: showKey },
    ];
    const loadSaveItems: ContextMenuItem[] = showButtons
      ? []
      : [
          { separator: true, label: "", value: "__separator_load_save" },
          {
            label: t("Load"),
            value: "load_playlist",
            iconClass: "fa fa-folder-open",
            disabled: isDisabled,
            title: this.props.tt(this.props.selectedLeader ? "playlist_load_profile" : "playlist_load"),
          },
          {
            label: t("Save"),
            value: "save_playlist",
            iconClass: "fa fa-save",
            disabled: isDisabled,
            title: this.props.tt(this.props.selectedLeader ? "playlist_save_profile" : "playlist_save"),
          },
        ];

    // Share playlist — last item, only when the current playlist content is saved in the leader's profile.
    // A personal list is never shared: the item stays, disabled, and says why.
    const shareOrigin = this.resolveCurrentPlaylistOrigin();
    const sharesPersonalList = !!shareOrigin && isPersonalScheduleDate(shareOrigin.date);
    const shareItems: ContextMenuItem[] = shareOrigin
      ? [
          { separator: true, label: "", value: "__separator_share" },
          {
            label: t("SharePlaylist"),
            value: "share_playlist",
            iconClass: "fa fa-share-alt",
            disabled: sharesPersonalList,
            title: sharesPersonalList ? t("PersonalListCannotShare") : undefined,
          },
        ]
      : [];

    const hasPictures = !!contextMenu && currentPlaylist.items.some(({ instructions }) => picturesOfInstructions(instructions).length > 0);
    const pictureItems: ContextMenuItem[] = hasPictures
      ? [
          { separator: true, label: "", value: "__separator_pictures" },
          { label: t("PlaylistTransferPictures"), value: "transfer_pictures", iconClass: "fa fa-exchange" },
        ]
      : [];

    // The entry's song versions (PlaylistEntry.rev): just above the share item.
    const songVersionItems: ContextMenuItem[] = [
      // Accepting the current version is the comparison's own action: one must see what one accepts.
      // Without the list's text there is nothing to compare, and nothing to do with the mark.
      ...(contextTargetItem && this.resolveSongForItem(contextTargetItem) && contextTargetMark && listVersionMarkHasText(contextTargetMark)
        ? [{ label: t("PlaylistCompareListVersion"), value: "compare_list_version", iconClass: "fa fa-columns" }]
        : []),
      ...(contextTargetItem && this.listVersionOf(contextTargetItem) && this.resolveSongForItem(contextTargetItem)
        ? [{ label: t("PlaylistProjectListVersion"), value: "project_list_version", checked: this.projectsListVersion(contextTargetItem) }]
        : []),
    ];
    if (songVersionItems.length) songVersionItems.unshift({ separator: true, label: "", value: "__separator_song_version" });

    const contextMenuItems: ContextMenuItem[] = !contextMenu
      ? []
      : contextOnItem
        ? [
            { label: t("PlaylistMoveUp"), value: "move_up", disabled: isDisabled || !menuCanMoveUp, iconClass: "fa fa-arrow-up" },
            { label: t("PlaylistMoveDown"), value: "move_down", disabled: isDisabled || !menuCanMoveDown, iconClass: "fa fa-arrow-down" },
            {
              label: "",
              value: "_transpose",
              customContent: (
                <>
                  <i className="context-menu-icon fa fa-music" aria-hidden="true"></i>
                  {t("Transpose")}
                  <select
                    className="context-menu-select"
                    title={t("Transpose")}
                    value={currentTranspose}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      this.handleSetTranspose(val, menuIndices);
                      this.hideContextMenu();
                    }}
                  >
                    {Array.from({ length: 23 }, (_, i) => {
                      const val = 11 - i;
                      const label = val > 0 ? `#${val}` : val < 0 ? `b${Math.abs(val)}` : "0";
                      return (
                        <option key={val} value={val}>
                          {label}
                        </option>
                      );
                    })}
                  </select>
                </>
              ),
            },
            {
              label: "",
              value: "_capo",
              customContent: (
                <>
                  <i className="context-menu-icon fa fa-caret-up" aria-hidden="true"></i>
                  {t("Capo")}
                  <select
                    className="context-menu-select"
                    title={t("Capo")}
                    value={currentCapo}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      this.handleSetCapo(val, menuIndices);
                      this.hideContextMenu();
                    }}
                  >
                    <option value={-1}>-</option>
                    {Array.from({ length: 12 }, (_, i) => (
                      <option key={i} value={i}>
                        {i}
                      </option>
                    ))}
                  </select>
                </>
              ),
            },
            { label: t("PlaylistEditTitle"), value: "edit", disabled: isDisabled, iconClass: "fa fa-pencil" },
            { label: t("PlaylistEditInstructions"), value: "instructions", disabled: isDisabled, iconClass: "fa fa-sticky-note-o" },
            {
              label: menuOnSelection ? t("DeleteSelected") : t("Delete"),
              value: "remove",
              disabled: isDisabled,
              iconClass: "fa fa-trash",
              shortcut: showShortcutHints && menuOnSelection ? "Del" : undefined,
            },
            { separator: true, label: "", value: "__separator_playlist_main" },
            {
              label: t("SelectAll"),
              value: "select_all",
              disabled: isDisabled || currentPlaylist.items.length === 0,
              iconClass: "fa fa-check-square-o",
              shortcut: showShortcutHints ? "Ctrl/Cmd+A" : undefined,
            },
            ...undoRedoItems,
            ...loadSaveItems,
            ...viewItems,
            ...songVersionItems,
            ...pictureItems,
            ...shareItems,
          ]
        : [
            {
              label: t("SelectAll"),
              value: "select_all",
              disabled: isDisabled || currentPlaylist.items.length === 0,
              iconClass: "fa fa-check-square-o",
              shortcut: showShortcutHints ? "Ctrl/Cmd+A" : undefined,
            },
            ...undoRedoItems,
            ...loadSaveItems,
            ...viewItems,
            ...pictureItems,
            ...shareItems,
          ];

    return (
      <PlaylistDropTarget addSongToPlaylist={this.addSongToPlaylist}>
        <div className="playlist-panel-container h-100">
          <div className="playlist-body d-flex h-100">
            <div className="btn-group-vertical playlist-buttons mr-1" hidden={!showButtons}>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-load"
                aria-label={this.props.tl(this.props.selectedLeader ? "playlist_load_profile" : "playlist_load")}
                title={this.props.tt(this.props.selectedLeader ? "playlist_load_profile" : "playlist_load")}
                onClick={this.handleLoadPlaylist}
                disabled={isDisabled}
              >
                <Icon type={IconType.LOAD} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-save"
                aria-label={this.props.tl(this.props.selectedLeader ? "playlist_save_profile" : "playlist_save")}
                title={this.props.tt(this.props.selectedLeader ? "playlist_save_profile" : "playlist_save")}
                onClick={this.handleSavePlaylist}
                disabled={isDisabled}
              >
                <Icon type={IconType.SAVE} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-move-up"
                aria-label={this.props.tl("playlist_move_up")}
                title={this.props.tt("playlist_move_up")}
                onClick={this.handleMoveUp}
                disabled={isDisabled || !canMoveUp}
              >
                <Icon type={IconType.MOVE_UP} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-move-down"
                aria-label={this.props.tl("playlist_move_down")}
                title={this.props.tt("playlist_move_down")}
                onClick={this.handleMoveDown}
                disabled={isDisabled || !canMoveDown}
              >
                <Icon type={IconType.MOVE_DOWN} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-transpose-up"
                aria-label={this.props.tl("playlist_transpose_up")}
                title={this.props.tt("playlist_transpose_up")}
                onClick={this.handleTransposeUp}
                disabled={isDisabled || !hasSelection}
              >
                <Icon type={IconType.TRANSPOSE_UP} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-transpose-down"
                aria-label={this.props.tl("playlist_transpose_down")}
                title={this.props.tt("playlist_transpose_down")}
                onClick={this.handleTransposeDown}
                disabled={isDisabled || !hasSelection}
              >
                <Icon type={IconType.TRANSPOSE_DOWN} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-capo-up"
                aria-label={this.props.tl("playlist_capo_up")}
                title={this.props.tt("playlist_capo_up")}
                onClick={this.handleCapoUp}
                disabled={isDisabled || !hasSelection}
              >
                <Icon type={IconType.CAPO_UP} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-capo-down"
                aria-label={this.props.tl("playlist_capo_down")}
                title={this.props.tt("playlist_capo_down")}
                onClick={this.handleCapoDown}
                disabled={isDisabled || !hasSelection}
              >
                <Icon type={IconType.CAPO_DOWN} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-remove"
                aria-label={this.props.tl("playlist_remove")}
                title={this.props.tt("playlist_remove")}
                onClick={this.handleRemove}
                disabled={isDisabled || !hasSelection}
              >
                <Icon type={IconType.REMOVE} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-edit"
                aria-label={this.props.tl("playlist_edit")}
                title={this.props.tt("playlist_edit")}
                onClick={this.handleEdit}
                disabled={isDisabled || !hasSelection}
              >
                <Icon type={IconType.EDIT} />
              </button>
              <button
                className="btn btn-light"
                data-tutorial-id="full-playlist-add"
                aria-label={this.props.tl("playlist_add")}
                title={this.props.tt("playlist_add")}
                onClick={this.handleAddFromList}
                disabled={isDisabled}
              >
                <Icon type={IconType.ADD} />
              </button>
            </div>
            <div
              ref={this.playlistContainerRef}
              className={`playlist-items-container flex-grow-1 overflow-auto${isDisabled ? " disabled" : ""}`}
              tabIndex={isDisabled ? -1 : 0}
              onKeyDown={(e) => !isDisabled && this.handleKeyDown(e.nativeEvent)}
              onContextMenu={(e) => !isDisabled && this.handleContainerContextMenu(e)}
              onFocus={() => {
                if (isDisabled) return;
                // Auto-focus and select first item if nothing is focused
                if (this.state.focusedIndex === -1 && this.state.currentPlaylist.items.length > 0) {
                  this.setState({
                    selectedItems: new Set<number>([0]),
                    focusedIndex: 0,
                    selectionAnchor: 0,
                  });
                  const firstItem = this.state.currentPlaylist.items[0];
                  this.emitPlaylistSelectionChange(firstItem, 0, "programmatic", true);
                }
              }}
            >
              <table className="table table-sm table-hover playlist-table">
                <thead ref={this.headerRef}>
                  <tr>
                    {showKey && (
                      <th
                        className="playlist-key-column"
                        aria-label={t("MetaKey")}
                        title={this.props.settings?.showTooltips === false ? undefined : t("MetaKey")}
                      >
                        {t("PlaylistKeyShort")}
                      </th>
                    )}
                    <th>{this.props.t("Title")}</th>
                    <th className="playlist-narrow-column">{this.props.t("TransposeShort")}</th>
                    <th className="playlist-narrow-column">{this.props.t("CapoShort")}</th>
                    <th className="playlist-narrow-column">{this.props.t("InstructionsShort")}</th>
                  </tr>
                </thead>
                <tbody>
                  {currentPlaylist?.items.map((item: PlaylistEntry, index: number) => (
                    <PlaylistItemRow
                      key={item.songId + "-" + index}
                      index={index}
                      title={this.getSongTitle(item)}
                      showKey={showKey}
                      songKey={showKey ? this.resolveSongForItem(item)?.getKey(item.transpose) : undefined}
                      transpose={this.formatTranspose(item.transpose)}
                      capo={this.formatCapo(item.capo)}
                      instructions={item.instructions}
                      mark={this.itemMark(item)}
                      isSelected={selectedItems.has(index)}
                      isFocused={index === focusedIndex}
                      isContextTarget={contextMenu?.targetIndex === index && !selectedItems.has(index)}
                      isEditing={index === editingIndex}
                      backgroundColor={this.state.itemColors.get(index) || "transparent"}
                      onClick={(event) => this.handleItemClick(index, event)}
                      onContextMenu={(event) => this.handleItemContextMenu(index, event)}
                      onLongPressContextMenu={(clientX, clientY) => this.openItemContextMenuAt(index, clientX, clientY)}
                      moveItem={this.moveDraggedItem}
                      onReorderDragStart={this.beginReorderDrag}
                      insertSongAtIndex={(song, targetIndex) => this.addSongToPlaylist(song, targetIndex)}
                      onTitleChange={(newTitle) => this.handleTitleChange(index, newTitle)}
                      onTitleBlur={this.handleTitleBlur}
                      onTitleEdit={() => this.setState({ editingIndex: index })}
                      onInstructionsClick={() => this.handleInstructionsClick(index)}
                      headerRef={this.headerRef}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {contextMenu && (
            <ContextMenu
              items={contextMenuItems}
              position={contextMenu.position}
              onSelect={(value) => {
                if (value.startsWith("transpose_set:")) {
                  const newVal = parseInt(value.split(":")[1], 10);
                  this.handleSetTranspose(newVal, menuIndices);
                } else if (value.startsWith("capo_set:")) {
                  const newVal = parseInt(value.split(":")[1], 10);
                  this.handleSetCapo(newVal, menuIndices);
                } else
                  switch (value) {
                    case "remove":
                      if (menuOnSelection) this.handleRemove();
                      else if (contextOnItem) this.removePlaylistItem(contextMenu.targetIndex);
                      break;
                    case "select_all":
                      this.handleSelectAll();
                      break;
                    case "undo":
                      this.handleUndo();
                      break;
                    case "redo":
                      this.handleRedo();
                      break;
                    case "move_up":
                      moveMenuItem(-1);
                      break;
                    case "move_down":
                      moveMenuItem(1);
                      break;
                    case "edit":
                      this.setState({ editingIndex: contextMenu.targetIndex });
                      break;
                    case "instructions":
                      this.handleInstructionsClick(contextMenu.targetIndex);
                      break;
                    case "compare_list_version":
                      this.openListVersionCompare(contextMenu.targetIndex);
                      break;
                    case "project_list_version":
                      this.toggleProjectListVersion(contextMenu.targetIndex);
                      break;
                    case "load_playlist":
                      void this.handleLoadPlaylist();
                      break;
                    case "save_playlist":
                      void this.handleSavePlaylist();
                      break;
                    case "show_buttons":
                      this.props.updatePlaylistViewSetting("fullViewPlaylistShowButtons", !showButtons);
                      break;
                    case "show_key":
                      this.props.updatePlaylistViewSetting("fullViewPlaylistShowKey", !showKey);
                      break;
                    case "transfer_pictures":
                      void openPictureTransfer({ take: "playlist" });
                      break;
                    case "share_playlist":
                      this.handleSharePlaylist();
                      break;
                  }
              }}
              onClose={this.hideContextMenu}
            />
          )}
          {showInstructionsEditor && editingInstructions && (
            <InstructionsEditorForm
              song={this.props.songs.find((s) => s.Id === editingInstructions.item.songId)!}
              initialInstructions={editingInstructions.item.instructions}
              isInProfile={false}
              onSave={this.handleInstructionsSave}
              onClose={this.handleInstructionsClose}
            />
          )}
          {showScheduleDialog && scheduleDialogMode && this.renderScheduleDialog(scheduleDialogMode)}
          {this.state.listVersionCompare && (
            <ListVersionCompare
              {...this.state.listVersionCompare}
              canAccept={!isDisabled && !!this.itemRevision(this.state.currentPlaylist.items[this.state.listVersionCompare.index])}
              onAccept={(editInstructions) => {
                const { index } = this.state.listVersionCompare!;
                this.setState({ listVersionCompare: null });
                this.acceptCurrentVersion(index);
                if (editInstructions) this.handleInstructionsClick(index);
              }}
              onClose={() => this.setState({ listVersionCompare: null })}
            />
          )}
        </div>
      </PlaylistDropTarget>
    );
  }
}

// Playlist Item Row with drag-drop support
const PlaylistItemRow: React.FC<{
  index: number;
  title: string;
  showKey: boolean;
  songKey?: ReturnType<Song["getKey"]>;
  transpose: string;
  capo: string;
  instructions: string;
  /** The mark of the version the item was made with (another one is shown). */
  mark: ListVersionMark | null;
  isSelected: boolean;
  isFocused: boolean;
  /** The context menu is open on this (unselected) item. */
  isContextTarget: boolean;
  isEditing: boolean;
  backgroundColor: string;
  onClick: (event: React.MouseEvent<HTMLTableRowElement>) => void;
  onContextMenu: (event: React.MouseEvent<HTMLTableRowElement>) => void;
  onLongPressContextMenu: (clientX: number, clientY: number) => void;
  moveItem: (dragIndex: number, hoverIndex: number) => void;
  /** A reordering drag of this row begins. */
  onReorderDragStart: () => void;
  insertSongAtIndex: (song: Song, index: number) => void;
  onTitleChange: (newTitle: string) => void;
  onTitleBlur: () => void;
  onTitleEdit: () => void;
  onInstructionsClick: () => void;
  headerRef: React.RefObject<HTMLTableSectionElement>;
}> = ({
  index,
  title,
  showKey,
  songKey,
  transpose,
  capo,
  instructions,
  mark,
  isSelected,
  isFocused,
  isContextTarget,
  isEditing,
  backgroundColor,
  onClick,
  onContextMenu,
  onLongPressContextMenu,
  moveItem,
  onReorderDragStart,
  insertSongAtIndex,
  onTitleChange,
  onTitleBlur,
  onTitleEdit,
  onInstructionsClick,
  headerRef,
}) => {
  const ref = React.useRef<HTMLTableRowElement | null>(null);
  const [dragSuppressed, setDragSuppressed] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  useUnsavedChanges(isEditing);
  const [editValue, setEditValue] = React.useState(title);
  const [isInstructionsHovered, setIsInstructionsHovered] = React.useState(false);
  const instructionsHaveColours = React.useMemo(() => hasInstructionTextColours(instructions), [instructions]);
  const { t } = useLocalization();
  const plannedPictures = React.useMemo(() => picturesOfInstructions(instructions).map(({ picture }) => picture), [instructions]);
  const pictureStates = usePlannedPictures(
    plannedPictures.map(({ reference }) => reference),
    false
  );
  const lostPictures = [
    ...new Set(
      plannedPictures.flatMap(({ reference, name }) => {
        const state = pictureStates.get(reference);
        return state && state.lookup.status !== "found" ? [name] : [];
      })
    ),
  ];
  const lostPicturesText = t("PlaylistPicturesLost").replace("{names}", lostPictures.join(", "));
  const instructionIcon = instructionsHaveColours
    ? IconType.CHECKBOX_CHECKED_COLOURED
    : instructions
      ? IconType.CHECKBOX_CHECKED
      : IconType.CHECKBOX_EMPTY;
  const clickTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);
  const confirmingRef = React.useRef(false);
  const longPressTimerRef = React.useRef<number | null>(null);
  const touchStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const dragStartedRef = React.useRef(false);
  const movedOverOtherItemRef = React.useRef(false);
  const significantMoveRef = React.useRef(false);
  const suppressClickUntilRef = React.useRef(0);
  const suppressContextMenuUntilRef = React.useRef(0);
  const { tt } = useTooltips();

  const clearLongPressTimer = React.useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const markMovedOverOtherItem = React.useCallback(() => {
    movedOverOtherItemRef.current = true;
  }, []);

  React.useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  React.useEffect(() => {
    setEditValue(title);
  }, [title]);

  React.useEffect(() => {
    if (isFocused && ref.current) {
      const headerHeight = headerRef.current ? headerRef.current.offsetHeight : 0;
      ref.current.style.scrollMarginTop = `${headerHeight}px`;
      ref.current.scrollIntoView({ block: "nearest", behavior: "auto" });
    }
  }, [isFocused, headerRef]);

  React.useEffect(() => {
    return () => {
      clearLongPressTimer();
      clearMobilePlaylistTouchSession(index);
    };
  }, [clearLongPressTimer, index]);

  const [{ isDragging }, drag] = useDrag(() => ({
    type: "playlist-item",
    item: () => {
      onReorderDragStart();
      return { index, sourceIndex: index };
    },
    canDrag: () => !dragSuppressed,
    collect: (monitor) => ({
      isDragging: monitor.isDragging(),
    }),
  }));

  const [, drop] = useDrop(() => ({
    accept: ["playlist-item", "song"],
    hover: (draggedItem: unknown, monitor) => {
      if (monitor.getItemType() !== "playlist-item") return;
      if (isPlaylistReorderDragItem(draggedItem) && draggedItem.index !== index) {
        // Move only once the pointer passes the middle of this row: right after a swap the
        // pointer is still over the swapped neighbour, which would otherwise swap back.
        const pointer = monitor.getClientOffset();
        const rect = ref.current?.getBoundingClientRect();
        if (pointer && rect) {
          const middle = rect.top + rect.height / 2;
          if ((draggedItem.index < index && pointer.y < middle) || (draggedItem.index > index && pointer.y > middle)) return;
        }
        notifyMobilePlaylistDragOverDifferentItem(draggedItem.sourceIndex);
        moveItem(draggedItem.index, index);
        draggedItem.index = index;
      }
    },
    drop: (draggedItem: unknown, monitor) => {
      if (monitor.didDrop()) return;
      if (monitor.getItemType() !== "song" || !isSongDragItem(draggedItem)) return;

      let insertIndex = index;
      const pointer = monitor.getClientOffset();
      const rowRect = ref.current?.getBoundingClientRect();
      if (pointer && rowRect && pointer.y >= rowRect.top + rowRect.height / 2) {
        insertIndex = index + 1;
      }

      insertSongAtIndex(draggedItem, insertIndex);
    },
  }));

  // Combine drag and drop refs using a callback ref to avoid accessing ref.current during render
  const dragDropRef = React.useCallback(
    (node: HTMLTableRowElement | null) => {
      ref.current = node;
      drag(drop(node));
    },
    [drag, drop]
  );

  const cellStyle = backgroundColor !== "transparent" ? { backgroundColor, color: getContrastTextColor(backgroundColor) } : undefined;

  // Create combined class names for different states
  const rowClasses = [
    "playlist-row",
    isSelected ? "table-active" : "",
    isFocused ? "playlist-focused" : "",
    isContextTarget ? "playlist-context-target" : "",
    isDragging ? "dragging" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const handleConfirmEdit = () => {
    confirmingRef.current = true;
    onTitleChange(editValue);
    onTitleBlur();
  };

  const handleCancelEdit = () => {
    setEditValue(title);
    onTitleBlur();
  };

  const handleBlur = () => {
    // Use setTimeout to allow click events to fire first
    setTimeout(() => {
      if (!confirmingRef.current) {
        // Auto-cancel if not confirming
        handleCancelEdit();
      }
      confirmingRef.current = false;
    }, 100);
  };

  // INTENTIONAL: synchronous read of headerRef during render is required to compute
  // scrollMarginTop for the very first render (used by scrollIntoView in the effect above).
  // Moving this to state+effect would cause a visible scroll jump on initial focus.
  // eslint-disable-next-line react-hooks/refs
  const headerHeight = headerRef.current ? headerRef.current.offsetHeight : 0;

  const cellStyleWithMargin = {
    ...cellStyle,
    // eslint-disable-next-line react-hooks/refs
    scrollMarginTop: `${headerHeight}px`,
  };

  return (
    <tr
      ref={dragDropRef}
      className={rowClasses}
      style={cellStyleWithMargin}
      onClick={(e) => {
        if (Date.now() < suppressClickUntilRef.current) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        onClick(e);
      }}
      onContextMenu={(e) => {
        if (Date.now() < suppressContextMenuUntilRef.current) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        onContextMenu(e);
      }}
      onTouchStart={(e) => {
        if (e.touches.length !== 1) return;
        const touch = e.touches[0];
        if (!touch) return;

        dragStartedRef.current = false;
        movedOverOtherItemRef.current = false;
        significantMoveRef.current = false;
        suppressContextMenuUntilRef.current = Date.now() + MOBILE_NATIVE_CONTEXT_MENU_SUPPRESS_MS;
        setDragSuppressed(true);
        touchStartRef.current = { x: touch.clientX, y: touch.clientY };
        clearLongPressTimer();
        clearMobilePlaylistTouchSession(index);
        registerMobilePlaylistTouchSession(index, markMovedOverOtherItem);
        longPressTimerRef.current = window.setTimeout(() => {
          setDragSuppressed(false);
          // Let native DnD start; context menu decision happens on drag end.
        }, MOBILE_LONG_PRESS_TIMEOUT_MS);
      }}
      onTouchMove={(e) => {
        const start = touchStartRef.current;
        if (!start) return;

        const touch = e.touches[0];
        if (!touch) return;

        const deltaX = Math.abs(touch.clientX - start.x);
        const deltaY = Math.abs(touch.clientY - start.y);

        const travel = Math.hypot(deltaX, deltaY);
        if (travel > MOBILE_SIGNIFICANT_DRAG_DISTANCE_PX) {
          significantMoveRef.current = true;
        }

        if (deltaX > MOBILE_TOUCH_MOVE_TOLERANCE_PX || deltaY > MOBILE_TOUCH_MOVE_TOLERANCE_PX) {
          setDragSuppressed(false);
          clearLongPressTimer();
        }
      }}
      onTouchEnd={() => {
        setDragSuppressed(false);
        clearLongPressTimer();
        if (!dragStartedRef.current) clearMobilePlaylistTouchSession(index);
        suppressContextMenuUntilRef.current = Math.max(suppressContextMenuUntilRef.current, Date.now() + 600);
        if (!dragStartedRef.current) touchStartRef.current = null;
      }}
      onTouchCancel={() => {
        setDragSuppressed(false);
        clearLongPressTimer();
        if (!dragStartedRef.current) clearMobilePlaylistTouchSession(index);
        suppressContextMenuUntilRef.current = Math.max(suppressContextMenuUntilRef.current, Date.now() + 600);
        if (!dragStartedRef.current) touchStartRef.current = null;
      }}
      onDragStart={() => {
        dragStartedRef.current = true;
        clearLongPressTimer();
        suppressContextMenuUntilRef.current = Math.max(suppressContextMenuUntilRef.current, Date.now() + 1200);
      }}
      onDragEnd={() => {
        const started = dragStartedRef.current;
        const start = touchStartRef.current;
        const shouldOpenContextMenu = started && !!start && !movedOverOtherItemRef.current && !significantMoveRef.current;

        dragStartedRef.current = false;
        setDragSuppressed(false);
        clearMobilePlaylistTouchSession(index);

        if (shouldOpenContextMenu && start) {
          suppressClickUntilRef.current = Date.now() + 500;
          suppressContextMenuUntilRef.current = Date.now() + 1200;
          onLongPressContextMenu(start.x, start.y);
        }

        suppressContextMenuUntilRef.current = Math.max(suppressContextMenuUntilRef.current, Date.now() + 600);
        touchStartRef.current = null;
      }}
      title={tt("playlist")}
    >
      {showKey && (
        <td className="playlist-key-column" style={cellStyle}>
          <span className={songKey?.estimated ? "playlist-key-estimated" : undefined}>{songKey?.name}</span>
        </td>
      )}
      {isEditing ? (
        <td colSpan={4} style={cellStyle} className="playlist-edit-cell">
          <div className="playlist-edit-container">
            <input
              ref={inputRef}
              type="text"
              className="form-control form-control-sm playlist-edit-input"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  handleConfirmEdit();
                } else if (e.key === "Escape") {
                  handleCancelEdit();
                }
              }}
              onBlur={handleBlur}
              onClick={(e) => e.stopPropagation()}
              aria-label={t("PlaylistEditTitle")}
              placeholder={t("EnterSongTitlePlaceholder")}
            />
            <button type="button" className="btn btn-success btn-sm playlist-edit-confirm" onClick={handleConfirmEdit} title={t("ConfirmChanges")}>
              ✓
            </button>
          </div>
        </td>
      ) : (
        <>
          {}
          <td
            style={cellStyle}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onTitleEdit();
            }}
          >
            {title}
            {mark && <PlaylistRevisionMark mark={mark} />}
          </td>
          <td className="playlist-narrow-column text-center" style={cellStyle}>
            {transpose}
          </td>
          <td className="playlist-narrow-column text-center" style={cellStyle}>
            {capo}
          </td>
          <td
            className="playlist-narrow-column text-center instructions-cell"
            style={cellStyle}
            onMouseEnter={() => setIsInstructionsHovered(true)}
            onMouseLeave={() => setIsInstructionsHovered(false)}
            onClick={(e) => {
              e.stopPropagation();

              // Detect if this is a touch device by checking for touch events
              const isTouchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;

              if (isTouchDevice) {
                // For touch devices: single tap opens editor immediately
                onInstructionsClick();
              } else {
                // For desktop: wait to see if this is a double-click
                if (clickTimeoutRef.current) {
                  // This is the second click - it's a double-click
                  clearTimeout(clickTimeoutRef.current);
                  clickTimeoutRef.current = null;
                } else {
                  // First click - wait to see if there's a second click
                  clickTimeoutRef.current = setTimeout(() => {
                    clickTimeoutRef.current = null;
                    // Single click - do nothing for desktop
                  }, 300);
                }
              }
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              // Double-click for desktop - opens editor
              if (clickTimeoutRef.current) {
                clearTimeout(clickTimeoutRef.current);
                clickTimeoutRef.current = null;
              }
              onInstructionsClick();
            }}
          >
            {(instructions || isInstructionsHovered) && (
              <span className="instructions-icon">
                <Icon type={instructionIcon} />
              </span>
            )}
            {lostPictures.length > 0 && <i className="fa fa-exclamation-triangle playlist-picture-warning" title={lostPicturesText}></i>}
          </td>
          {}
        </>
      )}
    </tr>
  );
};

/** Marks an item whose song is shown in another version than the item was made
 *  with, by the kind of the list's version (shared/ListVersionMarkIcon). */
const PlaylistRevisionMark: React.FC<{ mark: ListVersionMark }> = ({ mark }) => {
  const { t, language } = useLocalization();
  const base = listVersionMarkText(mark, t, language);
  const text = mark.state === "held" ? `${base}\n${t("PlaylistSongListVersionHeld")}` : base;
  return (
    <ListVersionMarkIcon
      mark={mark}
      src={(file) => getAssetPath(`images/${file}`)}
      className="playlist-revision-mark"
      alt={text}
      title={text}
      tutorialId="playlist-revision-mark"
    />
  );
};

/** A row's list version beside the current one: what the list's version is, the
 *  instructions naming no section of the current one, and accepting the current
 *  version (the list's editors). */
const ListVersionCompare: React.FC<{
  list: Song;
  current: Song;
  mark: ListVersionMark;
  canAccept: boolean;
  onAccept: (editInstructions: boolean) => void;
  onClose: () => void;
}> = ({ list, current, mark, canAccept, onAccept, onClose }) => {
  const { t, language } = useLocalization();
  const about = listVersionMarkText({ ...mark, unresolved: [] }, t, language);
  const unresolved = mark.unresolved.length ? t("ListVersionUnresolved").replace("{lines}", mark.unresolved.join(", ")) : "";
  return (
    <React.Suspense fallback={null}>
      <CompareDialog
        mode="ComparePairs"
        comparePairs={[{ left: list, right: current }]}
        leftLabel={t("CompareListVersion")}
        rightLabel={t("CompareCurrentVersion")}
        notice={
          <div className="list-version-compare-notice" data-tutorial-id="list-version-compare-notice">
            <p>{about}</p>
            {unresolved && <p className="list-version-compare-unresolved">{unresolved}</p>}
            {canAccept && <p className="text-muted">{t("ListVersionAcceptHint")}</p>}
          </div>
        }
        actions={
          canAccept
            ? [
                { id: "accept-current", label: t("ListVersionAccept"), className: "btn btn-success", onClick: () => onAccept(false) },
                ...(mark.unresolved.length
                  ? [
                      {
                        id: "accept-current-edit",
                        label: t("ListVersionAcceptAndEdit"),
                        className: "btn btn-outline-success",
                        onClick: () => onAccept(true),
                      },
                    ]
                  : []),
              ]
            : undefined
        }
        onClose={onClose}
      />
    </React.Suspense>
  );
};

const PlaylistDropTarget: React.FC<{
  children: React.ReactNode;
  addSongToPlaylist: (song: Song) => void;
}> = ({ children, addSongToPlaylist }) => {
  const [, drop] = useDrop(() => ({
    accept: "song",
    drop: (item: unknown, monitor) => {
      if (monitor.didDrop()) return;
      if (isSongDragItem(item)) addSongToPlaylist(item);
    },
  }));

  return (
    <div ref={drop} className="h-100 w-100">
      {children}
    </div>
  );
};

// HOC to inject tooltips into class component with ref forwarding
const PlaylistPanelWithTooltips = React.forwardRef<
  PlaylistPanelMethods,
  Omit<PlaylistPanelProps, "tt" | "tl" | "t" | "showConfirm" | "updatePlaylistViewSetting">
>((props, ref) => {
  const { tt, tl } = useTooltips();
  const { t } = useLocalization();
  const { showConfirm } = useMessageBox();
  const { updateSettingWithAutoSave } = useSettings();
  return (
    <PlaylistPanel
      {...props}
      tt={tt}
      tl={tl}
      t={t}
      showConfirm={showConfirm}
      updatePlaylistViewSetting={updateSettingWithAutoSave}
      ref={ref as React.Ref<PlaylistPanel>}
    />
  );
});

PlaylistPanelWithTooltips.displayName = "PlaylistPanelWithTooltips";

export default PlaylistPanelWithTooltips;
