import React from "react";
import { createPortal } from "react-dom";
import { Song } from "../../db-common/Song";
import { Database, FoundReason, SongFound } from "../../db-common/Database";
import { useDrag, useDrop } from "react-dnd";
import { useSettings } from "../hooks/useSettings";
import { Icon, IconType } from "../services/IconService";
import { useTooltips, TooltipKey } from "../localization/TooltipContext";
import { useLocalization, StringKey } from "../localization/LocalizationContext";
import { useAuth } from "../contexts/AuthContext";
import { useLeader } from "../contexts/LeaderContext";
import { useMessageBox, ConfirmOptions } from "../contexts/MessageBoxContext";
import { Settings } from "../types";
import { cloudApi } from "../../common/cloudApi";
import { normalizePpConvUrl } from "../../common/pp-conv";
import { SongPreference } from "../../db-common/SongPreference";
import { Leader } from "../../db-common/Leader";
import { convertHistoryEntriesToSongsWithHistory } from "./compareDialogUtils";
import { buildSongShareUrl, sharePublicLink } from "../services/shareService";
import { useMenuViewportFit, type MenuAnchor } from "./ContextMenu/menuPlacement";
import "./SongListPanel.css";

const CompareDialog = React.lazy(() => import("./CompareDialog"));

/** Picture types a clipboard may hold, with the suffix the picture converter expects. */
const CLIPBOARD_PICTURE_SUFFIXES: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/bmp": ".bmp",
  "image/webp": ".webp",
  "image/tiff": ".tiff",
};
const CLIPBOARD_RECORDING_TYPE = /^(?:web )?(?:audio|video)\//;

async function clipboardItemHasText(item: ClipboardItem): Promise<boolean> {
  if (item.types.includes("text/plain") && (await (await item.getType("text/plain")).text()).trim()) return true;
  if (!item.types.includes("text/html")) return false;
  const html = await (await item.getType("text/html")).text();
  return !!new DOMParser().parseFromString(html, "text/html").body.textContent?.trim();
}

let addSongToPlaylistCallback: ((song: Song) => void) | null = null;

const MOBILE_LONG_PRESS_TIMEOUT_MS = 420;
const MOBILE_TOUCH_MOVE_TOLERANCE_PX = 10;
const MOBILE_SIGNIFICANT_DRAG_DISTANCE_PX = 24;
const MOBILE_NATIVE_CONTEXT_MENU_SUPPRESS_MS = 2600;

type MobileSongTouchSession = {
  sourceSongId: string;
  onDragOverDifferentItem: () => void;
};

let activeMobileSongTouchSession: MobileSongTouchSession | null = null;
let activeSongTreeDrag = false;

function registerMobileSongTouchSession(sourceSongId: string, onDragOverDifferentItem: () => void): void {
  activeMobileSongTouchSession = { sourceSongId, onDragOverDifferentItem };
}

function clearMobileSongTouchSession(sourceSongId?: string): void {
  if (!activeMobileSongTouchSession) return;
  if (sourceSongId !== undefined && activeMobileSongTouchSession.sourceSongId !== sourceSongId) return;
  activeMobileSongTouchSession = null;
}

function notifyMobileSongDragOverDifferentItem(sourceSongId: string): void {
  if (!activeMobileSongTouchSession || activeMobileSongTouchSession.sourceSongId !== sourceSongId) return;
  activeMobileSongTouchSession.onDragOverDifferentItem();
  activeMobileSongTouchSession = null;
}

type PersistedHistoryDialogState = {
  historyOriginalSong: Song;
  historyVersions: Song[];
  showHistoryDialog: true;
};

let persistedHistoryDialogState: PersistedHistoryDialogState | null = null;

export const setAddSongToPlaylist = (callback: (song: Song) => void) => {
  addSongToPlaylistCallback = callback;
};

/**
 * The song-tree context menu body. Rendered as a small function component so the
 * class can reuse the shared placement hook: the menu is moved to stay inside
 * the client area and gets a scrollbar when it is bigger than the client area.
 */
const SongListContextMenuPanel: React.FC<{ anchor: { x: number; y: number }; children: React.ReactNode }> = ({ anchor, children }) => {
  const { ref, style } = useMenuViewportFit<HTMLDivElement>(anchor);

  return (
    <div
      ref={ref}
      className="songlist-context-menu"
      style={style}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {children}
    </div>
  );
};

/**
 * A submenu row of the song-tree context menu. The flyout is positioned with the
 * shared placement hook (fixed positioning) instead of `left: 100%`, so it is
 * neither clipped by the scrollable parent menu nor pushed outside the client
 * area; it opens leftwards/upwards when there is no room on the preferred side.
 */
const SongListSubmenu: React.FC<{ iconClass: string; label: React.ReactNode; children: React.ReactNode }> = ({ iconClass, label, children }) => {
  const itemRef = React.useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = React.useState<MenuAnchor | null>(null);
  const closeSubmenu = React.useCallback(() => setAnchor(null), []);

  const openSubmenu = () => {
    const rect = itemRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Opens to the right of the row, or with its right edge on the row's left
    // edge when it has to flip; same idea vertically.
    setAnchor({ x: rect.right, y: rect.top - 4, flipX: rect.left, flipY: rect.bottom + 4 });
  };

  const isOpen = anchor !== null;

  React.useEffect(() => {
    if (!isOpen) return;
    // A press anywhere outside this row (the flyout is a DOM child of it) closes
    // the flyout — needed on touch, where nothing ever "leaves" the row.
    const handlePointerDown = (e: PointerEvent) => {
      if (!itemRef.current?.contains(e.target as Node)) closeSubmenu();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [isOpen, closeSubmenu]);

  return (
    <div
      ref={itemRef}
      className="songlist-context-menu-item songlist-context-menu-submenu"
      // Hover-open for mouse only: on touch the browser also emits an enter
      // event before the click, which would immediately re-toggle the flyout shut.
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") openSubmenu();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") closeSubmenu();
      }}
      onClick={(e) => {
        // Toggle on tap without closing the whole menu.
        e.stopPropagation();
        if (isOpen) closeSubmenu();
        else openSubmenu();
      }}
    >
      <i className={`${iconClass} me-2`}></i>
      <span>{label}</span>
      <i className="fa fa-chevron-right ms-auto"></i>
      {isOpen && (
        <SongListSubmenuFlyout anchor={anchor} onDismiss={closeSubmenu}>
          {children}
        </SongListSubmenuFlyout>
      )}
    </div>
  );
};

const SongListSubmenuFlyout: React.FC<{ anchor: MenuAnchor; onDismiss: () => void; children: React.ReactNode }> = ({
  anchor,
  onDismiss,
  children,
}) => {
  const { ref, style } = useMenuViewportFit<HTMLDivElement>(anchor);

  React.useEffect(() => {
    // Scrolling the parent menu moves the anchor row away from the flyout;
    // scroll events do not bubble, hence the capturing window listener.
    window.addEventListener("scroll", onDismiss, true);
    return () => window.removeEventListener("scroll", onDismiss, true);
  }, [onDismiss]);

  return (
    <div ref={ref} className="songlist-context-submenu" style={style}>
      {children}
    </div>
  );
};

interface GroupFolder {
  groupId: string;
  songs: SongFound[];
  expanded: boolean;
}

// A category item is either a standalone song or a group folder containing multiple songs
type CategoryItem = { type: "song"; songFound: SongFound } | { type: "group"; folder: GroupFolder };

type VirtualRow = {
  key: string;
  height: number;
  render: () => React.ReactNode;
};

interface CategoryNode {
  reason: FoundReason;
  songs: SongFound[];
  items: CategoryItem[]; // flat songs + group folders for rendering
  expanded: boolean;
}

interface SongListPanelState {
  filter: string;
  categories: CategoryNode[];
  selectedSong: Song | null;
  showSongs: boolean; // Show items with chords (miShowSong)
  showTextOnly: boolean; // Show text-only items (miShowText)
  showScoreOnly: boolean; // Show score-only (ABC notation only) items
  showMarked: boolean; // Show marked items (miShowMarked)
  showPreferredOnly?: never; // removed - use preferenceFilter
  preferenceFilter: "all" | "preferred-only" | "show-ignored"; // Filter mode for song list
  orderMode: "alphabetical" | "recent" | "cost"; // miAlphabeticalOrder, miRecentOrder, miCostOrder
  contextMenuVisible: boolean;
  contextMenuX: number;
  contextMenuY: number;
  isLoadingHistory: boolean;
  expandedGroups: Record<string, boolean>; // track which group folders are expanded
  // History dialog state
  historyOriginalSong: Song | null;
  historyVersions: Song[];
  showHistoryDialog: boolean;
  clipboardImportAvailable: boolean;
  showInlineSearchOptions: boolean;
  virtualScrollTop: number;
  virtualViewportHeight: number;
}

// Draggable Song Item Component (also a drop target for grouping)
const DraggableSongItem: React.FC<{
  songFound: SongFound;
  onDoubleClick: () => void;
  onClick: () => void;
  onContextMenu: (event: React.MouseEvent) => void;
  onLongPressContextMenu?: (clientX: number, clientY: number) => void;
  isSelected: boolean;
  preferenceType: SongPreference["type"];
  hasLeader: boolean;
  onHeartClick: () => void;
  onRefChange?: (node: HTMLDivElement | null) => void;
  onDropSong?: (draggedSong: Song, targetSong: Song) => void;
  indented?: boolean;
}> = ({
  songFound,
  onDoubleClick,
  onClick,
  onContextMenu,
  onLongPressContextMenu,
  isSelected,
  preferenceType,
  hasLeader,
  onHeartClick,
  onRefChange,
  onDropSong,
  indented,
}) => {
  const [dragSuppressed, setDragSuppressed] = React.useState(false);
  const [{ isDragging }, drag] = useDrag(() => ({
    type: "song",
    item: () => {
      activeSongTreeDrag = true;
      return songFound.song;
    },
    canDrag: () => !dragSuppressed,
    end: () => {
      activeSongTreeDrag = false;
    },
    collect: (monitor) => ({
      isDragging: monitor.isDragging(),
    }),
  }));

  const [{ isOver, canDrop }, drop] = useDrop(
    () => ({
      accept: "song",
      canDrop: (item: Song) => {
        // Can't drop on self; can't drop if already in the same group
        if (item.Id === songFound.song.Id) return false;
        const targetGroup = songFound.song.GroupId;
        if (targetGroup && targetGroup === item.GroupId) return false;
        return true;
      },
      hover: (item: Song) => {
        if (item.Id !== songFound.song.Id) {
          notifyMobileSongDragOverDifferentItem(item.Id);
        }
      },
      drop: (item: Song) => {
        if (onDropSong) {
          onDropSong(item, songFound.song);
        }
      },
      collect: (monitor) => ({
        isOver: monitor.isOver(),
        canDrop: monitor.canDrop(),
      }),
    }),
    [songFound.song, onDropSong]
  );

  const song = songFound.song;
  const { tt } = useTooltips();
  const longPressTimerRef = React.useRef<number | null>(null);
  const touchStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const dragStartedRef = React.useRef(false);
  const movedOverOtherItemRef = React.useRef(false);
  const significantMoveRef = React.useRef(false);
  const suppressClickUntilRef = React.useRef(0);
  const suppressContextMenuUntilRef = React.useRef(0);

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
    return () => {
      clearLongPressTimer();
      clearMobileSongTouchSession(songFound.song.Id);
    };
  }, [clearLongPressTimer, songFound.song.Id]);

  let iconType: IconType;
  if (song.Notes && song.Notes.trim() !== "") {
    iconType = IconType.ALERT;
  } else {
    const isStarred = song.version === 0;
    switch (song.ContentKind) {
      case "text":
        iconType = isStarred ? IconType.STARRED_TEXT : IconType.TEXT_ONLY;
        break;
      case "score":
        iconType = isStarred ? IconType.STARRED_SCORE : IconType.SCORE;
        break;
      default:
        iconType = isStarred ? IconType.STARRED_MUSIC : IconType.MUSIC;
        break;
    }
  }

  let costClass = "cost-low";
  if (songFound.cost > 2) {
    costClass = "cost-high";
  } else if (songFound.cost >= 1) {
    costClass = "cost-medium";
  }

  // Combine refs: drag + drop + callback for scrolling
  const setRefs = React.useCallback(
    (node: HTMLDivElement | null) => {
      drag(drop(node));
      if (onRefChange) {
        onRefChange(node);
      }
    },
    [drag, drop, onRefChange]
  );

  const dropHighlight = isOver && canDrop;

  return (
    <div
      ref={setRefs}
      className={`song-item ${isDragging ? "dragging" : ""} ${isSelected ? "selected" : ""} ${costClass}${dropHighlight ? " drop-hover" : ""}${indented ? " song-item-indented" : ""}`}
      onDoubleClick={onDoubleClick}
      onClick={(e) => {
        if (Date.now() < suppressClickUntilRef.current) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        onClick();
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
        if (!onLongPressContextMenu) return;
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
        clearMobileSongTouchSession(songFound.song.Id);
        registerMobileSongTouchSession(songFound.song.Id, markMovedOverOtherItem);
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
        if (!dragStartedRef.current) clearMobileSongTouchSession(songFound.song.Id);
        suppressContextMenuUntilRef.current = Math.max(suppressContextMenuUntilRef.current, Date.now() + 600);
        if (!dragStartedRef.current) touchStartRef.current = null;
      }}
      onTouchCancel={() => {
        setDragSuppressed(false);
        clearLongPressTimer();
        if (!dragStartedRef.current) clearMobileSongTouchSession(songFound.song.Id);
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
        clearMobileSongTouchSession(songFound.song.Id);

        if (shouldOpenContextMenu && start) {
          suppressClickUntilRef.current = Date.now() + 500;
          suppressContextMenuUntilRef.current = Date.now() + 1200;
          onLongPressContextMenu?.(start.x, start.y);
        }

        suppressContextMenuUntilRef.current = Math.max(suppressContextMenuUntilRef.current, Date.now() + 600);
        touchStartRef.current = null;
      }}
      title={tt("songtree")}
    >
      {hasLeader ? (
        <span
          className={`song-heart${preferenceType === "Preferred" ? " preferred" : preferenceType === "Ignore" ? " ignored" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            onHeartClick();
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          title={tt(
            preferenceType === "Preferred"
              ? "song_preference_preferred"
              : preferenceType === "Ignore"
                ? "song_preference_ignored"
                : "song_preference_neutral"
          )}
        >
          <Icon
            type={
              preferenceType === "Preferred" ? IconType.HEART_FILLED : preferenceType === "Ignore" ? IconType.HEART_IGNORED : IconType.HEART_EMPTY
            }
          />
        </span>
      ) : (
        <span className="song-heart-spacer" />
      )}
      <span className="song-icon">
        <Icon type={iconType} />
      </span>
      <span className="song-title-container">
        {songFound.snippet && songFound.reason === FoundReason.Title ? (
          <span className="song-title" dangerouslySetInnerHTML={{ __html: songFound.snippet }} />
        ) : (
          <>
            <span className="song-title">{song.Title}</span>
            {songFound.snippet && <span className="song-snippet" dangerouslySetInnerHTML={{ __html: songFound.snippet }} />}
          </>
        )}
      </span>
    </div>
  );
};

// Group Folder Node Component — collapsible folder for grouped songs
const GroupFolderNode: React.FC<{
  folder: GroupFolder;
  onToggle: () => void;
  onDropSongOnFolder: (draggedSong: Song, groupId: string) => void;
  onDropSongOnSong: (draggedSong: Song, targetSong: Song) => void;
  selectedSong: Song | null;
  hasLeader: boolean;
  selectedLeader: Leader | null;
  onSongClick: (song: Song) => void;
  onSongDoubleClick: (song: Song) => void;
  onSongContextMenu: (e: React.MouseEvent, song: Song) => void;
  onSongLongPressContextMenu: (song: Song, clientX: number, clientY: number) => void;
  onHeartClick: (song: Song) => void;
  onSelectedRefChange: (node: HTMLDivElement | null) => void;
  renderChildren?: boolean;
}> = ({
  folder,
  onToggle,
  onDropSongOnFolder,
  onDropSongOnSong,
  selectedSong,
  hasLeader,
  onSongClick,
  onSongDoubleClick,
  onSongContextMenu,
  onSongLongPressContextMenu,
  onHeartClick,
  onSelectedRefChange,
  renderChildren = true,
}) => {
  const [{ isOver, canDrop }, drop] = useDrop(
    () => ({
      accept: "song",
      canDrop: (item: Song) => {
        // Can't drop if already in this group
        return item.GroupId !== folder.groupId;
      },
      drop: (item: Song) => {
        onDropSongOnFolder(item, folder.groupId);
      },
      collect: (monitor) => ({
        isOver: monitor.isOver(),
        canDrop: monitor.canDrop(),
      }),
    }),
    [folder.groupId, onDropSongOnFolder]
  );

  const dropHighlight = isOver && canDrop;
  const folderLabel = folder.songs.find((sf) => sf.song.Id === folder.groupId)?.song.Title || folder.songs[0]?.song.Title || "Group";

  return (
    <div className="group-folder-container">
      <div ref={drop} className={`group-folder user-select-none${dropHighlight ? " drop-hover" : ""}`} onClick={onToggle}>
        <span className="group-folder-icon me-1">
          <Icon type={IconType.FOLDER} />
        </span>
        <i className={`fa fa-chevron-${folder.expanded ? "down" : "right"} me-1`}></i>
        <span className="group-folder-label">{folderLabel}</span>
        <span className="group-folder-count ms-1">({folder.songs.length})</span>
      </div>
      {renderChildren && folder.expanded && (
        <div className="group-folder-songs">
          {folder.songs.map((sf) => {
            const isSelected = selectedSong?.Id === sf.song.Id;
            return (
              <DraggableSongItem
                key={sf.song.Id}
                songFound={sf}
                isSelected={isSelected}
                preferenceType={sf.preference.type}
                hasLeader={hasLeader}
                onHeartClick={() => onHeartClick(sf.song)}
                onDoubleClick={() => onSongDoubleClick(sf.song)}
                onClick={() => onSongClick(sf.song)}
                onContextMenu={(e) => onSongContextMenu(e, sf.song)}
                onLongPressContextMenu={(clientX, clientY) => onSongLongPressContextMenu(sf.song, clientX, clientY)}
                onDropSong={onDropSongOnSong}
                indented
                onRefChange={isSelected ? onSelectedRefChange : undefined}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};

// Methods exposed for external access
export type SongListViewState = Pick<
  SongListPanelState,
  "showSongs" | "showTextOnly" | "showScoreOnly" | "showMarked" | "orderMode" | "preferenceFilter"
> & {
  query: string;
  songLanguageFilter: string[] | null;
  hasHiddenFilter: boolean;
};

export interface SongListPanelMethods {
  getSelectedSongId: () => string | null;
  getSongListState: () => SongListViewState | null;
  setSelectedSongId: (songId: string | null) => void;
  getAdjacentSong: (delta: 1 | -1) => Song | null;
  refreshLayout: () => void;
}

interface SongListPanelProps {
  songs: Song[];
  onSongSelected: (song: Song) => void;
  onExternalFilesDropped?: (files: File[]) => void;
  selectedSong?: Song | null;
  /** Fires whenever the song-tree neighbours of the selection change (see
   *  {@link SongListPanel.getAdjacentSong}). The tree owns the visible order and
   *  the selection, and both settle asynchronously (categories are rebuilt off a
   *  debounced query), so a parent that reads them imperatively during its own
   *  render gets whatever was there one commit earlier — on startup, nothing.
   *  Pushing the pair out instead keeps the parent's copy correct. */
  onAdjacentSongsChange?: (prev: Song | null, next: Song | null) => void;
  settings: Settings;
  updateSettingWithAutoSave?: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  authToken?: string | null;
  isGuest?: boolean;
  selectedLeader?: Leader | null;
  tt?: (key: TooltipKey) => string | undefined;
  tl?: (key: TooltipKey) => string;
  t?: (key: StringKey) => string;
  showConfirm?: (title: string, message: string, onConfirm: () => void, onCancel?: () => void, options?: ConfirmOptions) => void;
  // Controlled filter props for state persistence
  filter?: string;
  onFilterChange?: (filter: string) => void;
}

class SongListPanel extends React.Component<SongListPanelProps, SongListPanelState> {
  // Store reference to the selected song item for scrolling
  private selectedItemElement: HTMLDivElement | null = null;
  // Store reference to the scrollable container for scroll-to-top
  private scrollContainerRef: HTMLDivElement | null = null;
  /**
   * Whether the tree is on screen, as an IntersectionObserver last reported it
   * (null before its first report). Reading it costs no layout, unlike asking
   * the hidden tree for its size: the full view stays mounted, hidden, under
   * the client view, and follows every song switch made there.
   */
  private treeVisible: boolean | null = null;
  private treeVisibilityObserver: IntersectionObserver | null = null;
  /** The selected song changed while the tree was hidden: scroll to it once it shows. */
  private scrollWhenVisible = false;
  private filterBarRef: HTMLDivElement | null = null;
  private filterBarResizeObserver: ResizeObserver | null = null;
  // The open database whose updates refresh the list (followDatabase)
  private currentDb: Database | null = null;
  private mounted = false;
  private keyboardSelectionDebounceTimer: number | null = null;
  private keyboardNavRafId: number | null = null;
  private pendingKeyboardNavDelta = 0;
  private filterUpdateDebounceTimer: number | null = null;
  private updateCategoriesRequestSeq = 0;
  private virtualScrollRafId: number | null = null;
  /** Last pair pushed through `onAdjacentSongsChange`, so it only fires on change. */
  private lastAdjacentIds: { prev: string | null; next: string | null } = { prev: null, next: null };

  private static readonly KEYBOARD_SELECTION_DEBOUNCE_MS = 180;
  private static readonly FILTER_UPDATE_DEBOUNCE_MS = 140;
  private static readonly VIRTUAL_HEADER_ROW_HEIGHT = 34;
  private static readonly VIRTUAL_GROUP_ROW_HEIGHT = 30;
  private static readonly VIRTUAL_SONG_ROW_HEIGHT = 32;
  private static readonly VIRTUAL_SONG_SNIPPET_ROW_HEIGHT = 46;
  private static readonly VIRTUAL_OVERSCAN_PX = 260;

  private getPageNavigationStep(): number {
    const container = this.scrollContainerRef;
    if (!container) return 10;

    const firstRow = container.querySelector(".song-item") as HTMLDivElement | null;
    const rowHeight = firstRow?.getBoundingClientRect().height ?? 24;
    return Math.max(1, Math.floor(container.clientHeight / Math.max(1, rowHeight)));
  }

  private setScrollContainer = (element: HTMLDivElement | null) => {
    if (element === this.scrollContainerRef) return;
    this.treeVisibilityObserver?.disconnect();
    this.treeVisibilityObserver = null;
    this.treeVisible = null;
    this.scrollContainerRef = element;
    if (!element || typeof IntersectionObserver === "undefined") return;
    this.treeVisibilityObserver = new IntersectionObserver((entries) => {
      const visible = entries[entries.length - 1].isIntersecting;
      const shown = visible && this.treeVisible === false;
      this.treeVisible = visible;
      if (!shown) return;
      this.syncVirtualViewport();
      if (!this.scrollWhenVisible) return;
      this.scrollWhenVisible = false;
      this.scrollSelectedSongIntoView();
    });
    this.treeVisibilityObserver.observe(element);
  };

  private scrollSelectedSongIntoView = () => {
    const songId = this.state.selectedSong?.Id ?? null;
    if (!songId) return;
    if (this.treeVisible === false) {
      this.scrollWhenVisible = true;
      return;
    }

    if (this.selectedItemElement) {
      this.alignRowIntoView(this.selectedItemElement);
      return;
    }
    // The tree is virtualized: a selected row outside the rendered window has no
    // DOM node to scroll to yet, so jump to its estimated offset first.
    if (this.scrollSongRowIntoView(songId)) {
      this.correctScrollOnceRowMounts(songId);
    }
  };

  /**
   * Scrolls `scrollContainerRef` the minimum amount needed to bring `el` fully into
   * view, from measured geometry. Deliberately not `Element.scrollIntoView`: its
   * "nearest" mode can leave an element partially visible at the viewport edge.
   */
  private alignRowIntoView(el: HTMLDivElement) {
    const container = this.scrollContainerRef;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const top = rect.top - containerRect.top + container.scrollTop;
    const bottom = top + rect.height;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;

    if (top < viewTop) {
      container.scrollTop = top;
    } else if (bottom > viewBottom) {
      container.scrollTop = bottom - container.clientHeight;
    }
  }

  /**
   * Row heights used for the virtual-layout estimate (below) are constants, while
   * actual rows are sized from rem-based CSS — they drift apart whenever the
   * effective root font size isn't 16px (Android font-scale, Electron page zoom).
   * Once the real row mounts, re-align precisely from its measured geometry. A
   * single rAF isn't reliably enough on a busy/mobile render pipeline, so retry
   * across a few frames until the row actually shows up.
   */
  private correctScrollOnceRowMounts(songId: string, attemptsLeft = 10) {
    requestAnimationFrame(() => {
      if (this.state.selectedSong?.Id !== songId) return; // selection moved on, abandon
      if (this.selectedItemElement) {
        this.alignRowIntoView(this.selectedItemElement);
        return;
      }
      if (attemptsLeft > 0) {
        this.correctScrollOnceRowMounts(songId, attemptsLeft - 1);
      }
    });
  }

  /**
   * Scrolls a song row into view using the estimated virtual row layout instead of a
   * DOM node (which doesn't exist yet). Returns whether the song is part of the
   * current tree at all (false when filtered out, e.g. — nothing to scroll to).
   */
  private scrollSongRowIntoView(songId: string): boolean {
    const container = this.scrollContainerRef;
    if (!container) return false;

    const placement = this.findSongRowPlacement(songId);
    if (!placement) return false;

    const viewportHeight = container.clientHeight;
    if (viewportHeight <= 0) return false;

    const scrollTop = container.scrollTop;
    if (placement.top < scrollTop) {
      container.scrollTop = placement.top;
    } else if (placement.top + placement.height > scrollTop + viewportHeight) {
      container.scrollTop = placement.top + placement.height - viewportHeight;
    }

    this.syncVirtualViewport();
    return true;
  }

  /** Offset/height of a song row in the current virtual layout, or null when the row is not part of it. */
  private findSongRowPlacement(songId: string): { top: number; height: number } | null {
    const rowKey = `song-${songId}`;
    let top = 0;
    for (const row of this.buildVirtualRows(!!this.props.selectedLeader, this.state.selectedSong)) {
      if (row.key === rowKey) return { top, height: row.height };
      top += row.height;
    }
    return null;
  }

  static addSongToPlaylist(song: Song) {
    if (addSongToPlaylistCallback) {
      addSongToPlaylistCallback(song);
    }
  }

  // Public methods for external access (SongListPanelMethods interface)
  public getSelectedSongId(): string | null {
    return this.state.selectedSong?.Id ?? null;
  }

  public getSongListState(): SongListViewState {
    const { filter, showSongs, showTextOnly, showScoreOnly, showMarked, orderMode, preferenceFilter } = this.state;
    const languages = this.props.settings.songLanguageFilter;
    return {
      query: filter,
      showSongs,
      showTextOnly,
      showScoreOnly,
      showMarked,
      orderMode,
      preferenceFilter,
      songLanguageFilter: languages ? [...languages] : null,
      hasHiddenFilter: this.hasHiddenTreeFilter(!!this.props.selectedLeader),
    };
  }

  public setSelectedSongId(songId: string | null): void {
    if (!songId) {
      this.setState({ selectedSong: null });
      return;
    }
    // Try to find in props.songs first, then fall back to database
    let song = this.props.songs.find((s) => s.Id === songId) ?? null;
    if (!song) {
      // Songs might not be loaded yet, query database directly
      const db = Database.getInstance();
      song = db.getSongById(songId) ?? null;
    }
    if (song) {
      this.setState({ selectedSong: song }, () => {
        this.expandNodesForSong(song!);
        requestAnimationFrame(this.scrollSelectedSongIntoView);
      });
    }
  }

  public getAdjacentSong(delta: 1 | -1): Song | null {
    const { selectedSong } = this.state;
    const visible = this.getFlatVisibleSongs();
    if (!visible.length || !selectedSong) return null;
    const idx = visible.findIndex((s) => s.Id === selectedSong.Id);
    if (idx < 0) return null;
    const nextIdx = idx + delta;
    return nextIdx >= 0 && nextIdx < visible.length ? visible[nextIdx] : null;
  }

  /** Push the current neighbours to the parent, but only when they actually
   *  changed. Called from the two updates that can move them: a new selection and
   *  a rebuilt (re-filtered / re-ordered / expanded / collapsed) tree. */
  private notifyAdjacentSongsChange(): void {
    const onChange = this.props.onAdjacentSongsChange;
    if (!onChange) return;
    const prev = this.getAdjacentSong(-1);
    const next = this.getAdjacentSong(1);
    const prevId = prev?.Id ?? null;
    const nextId = next?.Id ?? null;
    if (prevId === this.lastAdjacentIds.prev && nextId === this.lastAdjacentIds.next) return;
    this.lastAdjacentIds = { prev: prevId, next: nextId };
    onChange(prev, next);
  }

  public refreshLayout(): void {
    requestAnimationFrame(() => {
      this.updateInlineSearchOptionsVisibility();
      this.syncVirtualViewport();
    });
  }

  constructor(props: SongListPanelProps) {
    super(props);
    const restoredHistory = persistedHistoryDialogState;
    this.state = {
      filter: props.filter ?? "",
      categories: [],
      // Seed from the prop: only componentDidUpdate syncs it, so a panel that
      // mounts with a selection already in place (App switches between paging and
      // 3-panel modes by remounting the panel trees) would otherwise start with
      // no selection at all — no highlight, and no adjacent songs.
      selectedSong: props.selectedSong ?? null,
      showSongs: true, // Default checked (miShowSong)
      showTextOnly: true, // Default checked (miShowText)
      showScoreOnly: true,
      showMarked: true, // Default checked (miShowMarked)
      preferenceFilter: props.settings.preferenceFilter ?? "all",
      orderMode: "cost", // Default to LessCostMatch
      contextMenuVisible: false,
      contextMenuX: 0,
      contextMenuY: 0,
      isLoadingHistory: false,
      expandedGroups: {},
      historyOriginalSong: restoredHistory?.historyOriginalSong ?? null,
      historyVersions: restoredHistory?.historyVersions ?? [],
      showHistoryDialog: restoredHistory?.showHistoryDialog ?? false,
      clipboardImportAvailable: false,
      showInlineSearchOptions: false,
      virtualScrollTop: 0,
      virtualViewportHeight: 0,
    };

    this.handleFilterChange = this.handleFilterChange.bind(this);
    this.handleDoubleClick = this.handleDoubleClick.bind(this);
    this.handleSongClick = this.handleSongClick.bind(this);
    this.toggleCategory = this.toggleCategory.bind(this);
    this.updateCategories = this.updateCategories.bind(this);
    this.handleContextMenu = this.handleContextMenu.bind(this);
    this.handleSongContextMenu = this.handleSongContextMenu.bind(this);
    this.hideContextMenu = this.hideContextMenu.bind(this);
    this.handleShowHistory = this.handleShowHistory.bind(this);
    this.handleHistoryDialogClose = this.handleHistoryDialogClose.bind(this);
    this.handleDeleteSong = this.handleDeleteSong.bind(this);
    this.handleHeartClick = this.handleHeartClick.bind(this);
    this.handleSetPreference = this.handleSetPreference.bind(this);
    this.cyclePreferenceFilter = this.cyclePreferenceFilter.bind(this);
    this.handleDropSongOnSong = this.handleDropSongOnSong.bind(this);
    this.handleDropSongOnFolder = this.handleDropSongOnFolder.bind(this);
    this.handleUngroupSong = this.handleUngroupSong.bind(this);
    this.toggleGroupFolder = this.toggleGroupFolder.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.updateInlineSearchOptionsVisibility = this.updateInlineSearchOptionsVisibility.bind(this);
    this.handleWindowResize = this.handleWindowResize.bind(this);
    this.setFilterBarRef = this.setFilterBarRef.bind(this);
    this.handleTreeScroll = this.handleTreeScroll.bind(this);
    this.syncVirtualViewport = this.syncVirtualViewport.bind(this);
  }

  private followDatabase(db: Database) {
    if (this.currentDb === db) return;
    this.currentDb?.emitter.off("db-updated", this.updateCategories);
    this.currentDb = db;
    db.emitter.on("db-updated", this.updateCategories);
    this.updateCategories();
  }

  private handleDatabaseSwitched = () => {
    if (this.mounted) this.followDatabase(Database.getInstance());
  };

  componentDidMount() {
    this.mounted = true;
    this.updateCategories();

    // Listen for database updates to refresh song list (matching C# behavior).
    // Database.getInstance() may still be the placeholder before the first open,
    // so follow the database that waitForReady() and every switch deliver.
    void Database.waitForReady().then(
      (db) => {
        if (this.mounted && !this.currentDb) this.followDatabase(db);
      },
      () => undefined
    );
    window.addEventListener("pp-database-switched", this.handleDatabaseSwitched);

    void this.checkClipboardForImportableData();
    window.addEventListener("focus", this.handleWindowFocus);
    window.addEventListener("resize", this.handleWindowResize);
    this.updateInlineSearchOptionsVisibility();
    this.syncVirtualViewport();
  }

  componentWillUnmount() {
    this.mounted = false;
    // Remove database update listeners
    window.removeEventListener("pp-database-switched", this.handleDatabaseSwitched);
    this.currentDb?.emitter.off("db-updated", this.updateCategories);
    this.currentDb = null;
    if (this.keyboardSelectionDebounceTimer !== null) {
      window.clearTimeout(this.keyboardSelectionDebounceTimer);
      this.keyboardSelectionDebounceTimer = null;
    }
    if (this.filterUpdateDebounceTimer !== null) {
      window.clearTimeout(this.filterUpdateDebounceTimer);
      this.filterUpdateDebounceTimer = null;
    }
    if (this.keyboardNavRafId !== null) {
      window.cancelAnimationFrame(this.keyboardNavRafId);
      this.keyboardNavRafId = null;
      this.pendingKeyboardNavDelta = 0;
    }
    if (this.virtualScrollRafId !== null) {
      window.cancelAnimationFrame(this.virtualScrollRafId);
      this.virtualScrollRafId = null;
    }
    this.filterBarResizeObserver?.disconnect();
    this.filterBarResizeObserver = null;
    this.treeVisibilityObserver?.disconnect();
    this.treeVisibilityObserver = null;
    window.removeEventListener("focus", this.handleWindowFocus);
    window.removeEventListener("resize", this.handleWindowResize);

    // App switches between paging and 3-panel modes by remounting panel trees.
    // Preserve open history compare dialog state so the dialog survives layout switches.
    if (this.state.showHistoryDialog && this.state.historyOriginalSong && this.state.historyVersions.length > 0) {
      persistedHistoryDialogState = {
        historyOriginalSong: this.state.historyOriginalSong,
        historyVersions: this.state.historyVersions,
        showHistoryDialog: true,
      };
    }
  }

  componentDidUpdate(prevProps: SongListPanelProps, prevState: SongListPanelState) {
    // Sync filter from external prop if it changed (controlled mode)
    if (prevProps.filter !== this.props.filter && this.props.filter !== undefined && this.props.filter !== this.state.filter) {
      this.setState({ filter: this.props.filter }, () => {
        this.updateCategories();
      });
    }

    // A sign-in or sign-out (the database follows via handleDatabaseSwitched)
    if (prevProps.authToken !== this.props.authToken) {
      this.updateCategories();
    }

    // Re-run filter when leader changes so preferred states update in the song tree
    if (prevProps.selectedLeader?.id !== this.props.selectedLeader?.id) {
      this.updateCategories();
    }

    // Only update if songs prop changed, but filter/order settings didn't
    if (
      prevProps.songs !== this.props.songs &&
      prevState.filter === this.state.filter &&
      prevState.showSongs === this.state.showSongs &&
      prevState.showTextOnly === this.state.showTextOnly &&
      prevState.showScoreOnly === this.state.showScoreOnly &&
      prevState.showMarked === this.state.showMarked &&
      prevState.orderMode === this.state.orderMode
    ) {
      this.updateCategories();
    }

    const prevSettings = prevProps.settings;
    const nextSettings = this.props.settings;
    if (
      prevSettings.searchMethod !== nextSettings.searchMethod ||
      prevSettings.useTextSimilarities !== nextSettings.useTextSimilarities ||
      prevSettings.traditionalSearchCaseSensitive !== nextSettings.traditionalSearchCaseSensitive ||
      prevSettings.traditionalSearchWholeWords !== nextSettings.traditionalSearchWholeWords ||
      JSON.stringify(prevSettings.songLanguageFilter) !== JSON.stringify(nextSettings.songLanguageFilter)
    ) {
      this.updateCategories();
    }

    // Sync with external selectedSong prop and scroll into view
    if (prevProps.selectedSong !== this.props.selectedSong && this.props.selectedSong) {
      const newSong = this.props.selectedSong;
      this.setState({ selectedSong: newSong }, () => {
        // Expand the nodes containing the selected song and scroll into view
        this.expandNodesForSong(newSong);
        requestAnimationFrame(this.scrollSelectedSongIntoView);
      });
    } else if (prevProps.selectedSong !== this.props.selectedSong) {
      this.setState({ selectedSong: this.props.selectedSong || null });
    }

    // Keep this out of generic updates: it reads layout and can hurt key-repeat responsiveness.
    // It is updated on mount and window resize instead.
    if (prevState.categories !== this.state.categories) {
      this.syncVirtualViewport();
    }

    // Only these two move the neighbours; every other update (virtual scrolling
    // above all) must not pay for the flat-visible-songs walk.
    if (prevState.selectedSong !== this.state.selectedSong || prevState.categories !== this.state.categories) {
      this.notifyAdjacentSongsChange();
    }
  }

  private handleWindowResize() {
    this.updateInlineSearchOptionsVisibility();
    this.syncVirtualViewport();
  }

  private setFilterBarRef(element: HTMLDivElement | null) {
    if (this.filterBarRef === element) return;

    this.filterBarResizeObserver?.disconnect();
    this.filterBarResizeObserver = null;
    this.filterBarRef = element;

    if (element && typeof ResizeObserver !== "undefined") {
      this.filterBarResizeObserver = new ResizeObserver(() => {
        this.updateInlineSearchOptionsVisibility();
      });
      this.filterBarResizeObserver.observe(element);
    }

    this.updateInlineSearchOptionsVisibility();
  }

  private handleTreeScroll() {
    if (this.virtualScrollRafId !== null) return;
    this.virtualScrollRafId = window.requestAnimationFrame(() => {
      this.virtualScrollRafId = null;
      const top = this.scrollContainerRef?.scrollTop ?? 0;
      if (top !== this.state.virtualScrollTop) {
        this.setState({ virtualScrollTop: top });
      }
    });
  }

  private syncVirtualViewport() {
    const viewportHeight = this.scrollContainerRef?.clientHeight ?? 0;
    const scrollTop = this.scrollContainerRef?.scrollTop ?? 0;
    if (viewportHeight !== this.state.virtualViewportHeight || scrollTop !== this.state.virtualScrollTop) {
      this.setState({ virtualViewportHeight: viewportHeight, virtualScrollTop: scrollTop });
    }
  }

  private updateInlineSearchOptionsVisibility() {
    const width = this.filterBarRef?.getBoundingClientRect().width ?? 0;
    // Use computed font size of the filter bar (fallback to 16px if not available)
    let fontSize = 16;
    if (this.filterBarRef) {
      const computedStyle = window.getComputedStyle(this.filterBarRef);
      const parsed = parseFloat(computedStyle.fontSize);
      if (!isNaN(parsed)) fontSize = parsed;
    }
    const showInlineSearchOptions = width >= 24 * fontSize; // ~24em
    if (showInlineSearchOptions !== this.state.showInlineSearchOptions) {
      this.setState({ showInlineSearchOptions });
    }
  }

  private toggleTraditionalSimilarity = () => {
    const updater = this.props.updateSettingWithAutoSave;
    if (!updater) return;
    updater("useTextSimilarities", !(this.props.settings.useTextSimilarities ?? true));
  };

  private toggleTraditionalCaseSensitive = () => {
    const updater = this.props.updateSettingWithAutoSave;
    if (!updater) return;
    updater("traditionalSearchCaseSensitive", !(this.props.settings.traditionalSearchCaseSensitive ?? false));
  };

  private toggleTraditionalWholeWords = () => {
    const updater = this.props.updateSettingWithAutoSave;
    if (!updater) return;
    updater("traditionalSearchWholeWords", !(this.props.settings.traditionalSearchWholeWords ?? false));
  };

  // Expand the category — and the group folder — containing the given song, so a
  // programmatic selection is actually reachable in the tree.
  expandNodesForSong(song: Song) {
    this.setState((prevState) => {
      let needsCategoryExpand = false;
      let collapsedGroupId: string | null = null;

      for (const cat of prevState.categories) {
        if (!cat.songs.some((sf) => sf.song.Id === song.Id)) continue;
        if (!cat.expanded) needsCategoryExpand = true;
        for (const item of cat.items) {
          if (item.type !== "group" || item.folder.expanded) continue;
          if (item.folder.songs.some((sf) => sf.song.Id === song.Id)) {
            collapsedGroupId = item.folder.groupId;
          }
        }
      }

      if (!needsCategoryExpand && !collapsedGroupId) return null;

      const groupId = collapsedGroupId;
      const categories = prevState.categories.map((cat) => {
        const expanded = cat.expanded || cat.songs.some((sf) => sf.song.Id === song.Id);
        const items = groupId
          ? cat.items.map((item) =>
              item.type === "group" && item.folder.groupId === groupId ? { ...item, folder: { ...item.folder, expanded: true } } : item
            )
          : cat.items;
        return expanded === cat.expanded && items === cat.items ? cat : { ...cat, expanded, items };
      });

      return {
        categories,
        expandedGroups: groupId ? { ...prevState.expandedGroups, [groupId]: true } : prevState.expandedGroups,
      };
    });
  }

  handleFilterChange(event: React.ChangeEvent<HTMLInputElement>) {
    const oldFilter = this.state.filter.toLowerCase();
    const newFilter = event.target.value;
    // Use external handler if provided (controlled mode)
    if (this.props.onFilterChange) {
      this.props.onFilterChange(newFilter);
    }
    // Always update internal state for local rendering
    this.setState({ filter: newFilter }, () => {
      this.scheduleFilterDrivenUpdateCategories();
      this.scrollAfterFilterChange(oldFilter, newFilter.toLowerCase());
    });
  }

  private scheduleFilterDrivenUpdateCategories() {
    if (this.filterUpdateDebounceTimer !== null) {
      window.clearTimeout(this.filterUpdateDebounceTimer);
    }
    this.filterUpdateDebounceTimer = window.setTimeout(() => {
      this.filterUpdateDebounceTimer = null;
      void this.updateCategories();
    }, SongListPanel.FILTER_UPDATE_DEBOUNCE_MS);
  }

  /**
   * Scroll the song tree after a filter change.
   * Narrowing (user typed more / completely new query) → scroll to top to show most relevant.
   * Expanding (user deleted chars) → keep selected item visible.
   */
  private scrollAfterFilterChange(oldFilter: string, newFilter: string) {
    const isExpanding = oldFilter.startsWith(newFilter) && oldFilter !== newFilter;

    if (isExpanding) {
      // Keep selected item visible after list expands
      requestAnimationFrame(this.scrollSelectedSongIntoView);
    } else {
      // Narrowing or new search — scroll to top
      if (this.scrollContainerRef) {
        this.scrollContainerRef.scrollTop = 0;
      }
    }
  }

  handleSongClick(song: Song) {
    if (this.keyboardSelectionDebounceTimer !== null) {
      window.clearTimeout(this.keyboardSelectionDebounceTimer);
      this.keyboardSelectionDebounceTimer = null;
    }
    // Don't update local state immediately - let the parent decide via selectedSong prop
    // This allows the parent to show a confirmation dialog and cancel the selection if needed
    this.props.onSongSelected(song);
  }

  private queueKeyboardSongSelection(song: Song) {
    this.setState({ selectedSong: song }, () => {
      requestAnimationFrame(this.scrollSelectedSongIntoView);
    });

    if (this.keyboardSelectionDebounceTimer !== null) {
      window.clearTimeout(this.keyboardSelectionDebounceTimer);
    }

    this.keyboardSelectionDebounceTimer = window.setTimeout(() => {
      this.keyboardSelectionDebounceTimer = null;
      this.props.onSongSelected(song);
    }, SongListPanel.KEYBOARD_SELECTION_DEBOUNCE_MS);
  }

  private scheduleKeyboardNavigation(direction: number) {
    this.pendingKeyboardNavDelta += direction;

    if (this.keyboardNavRafId !== null) {
      return;
    }

    this.keyboardNavRafId = window.requestAnimationFrame(() => {
      this.keyboardNavRafId = null;

      const navDelta = this.pendingKeyboardNavDelta;
      this.pendingKeyboardNavDelta = 0;
      if (navDelta === 0) return;

      const visibleSongs = this.getFlatVisibleSongs();
      if (visibleSongs.length === 0) return;

      const { selectedSong } = this.state;
      const selectedIndex = selectedSong ? visibleSongs.findIndex((song) => song.Id === selectedSong.Id) : -1;

      let nextIndex: number;
      if (selectedIndex === -1) {
        nextIndex = navDelta < 0 ? visibleSongs.length - 1 : 0;
      } else {
        nextIndex = Math.max(0, Math.min(visibleSongs.length - 1, selectedIndex + navDelta));
      }

      const nextSong = visibleSongs[nextIndex];
      if (nextSong && nextSong.Id !== selectedSong?.Id) {
        this.queueKeyboardSongSelection(nextSong);
      }
    });
  }

  handleDoubleClick(song: Song) {
    SongListPanel.addSongToPlaylist(song);
  }

  async handleShowHistory() {
    const { selectedSong } = this.state;
    if (!selectedSong) return;

    this.setState({ isLoadingHistory: true });
    this.hideContextMenu();

    try {
      const historyEntries = await cloudApi.fetchSongHistory(selectedSong.Id);

      // Match C# logic: show CompareDialog if there are history versions
      if (historyEntries && historyEntries.length > 0) {
        // Reconstruct Song objects from history entries
        const historySongs = convertHistoryEntriesToSongsWithHistory(historyEntries);
        // In History mode, pass all versions (including current) to the dialog
        // The dialog will handle building the version selectors
        this.setState({
          historyOriginalSong: selectedSong,
          historyVersions: historySongs,
          showHistoryDialog: true,
          isLoadingHistory: false,
        });
        persistedHistoryDialogState = {
          historyOriginalSong: selectedSong,
          historyVersions: historySongs,
          showHistoryDialog: true,
        };
      } else {
        // No history available
        console.info("App", "This song has no history");
        this.setState({ isLoadingHistory: false });
      }
    } catch (error) {
      console.error("App", "Failed to fetch song history", error);
      this.setState({ isLoadingHistory: false });
    }
  }

  handleHistoryDialogClose() {
    persistedHistoryDialogState = null;
    this.setState({
      showHistoryDialog: false,
      historyOriginalSong: null,
      historyVersions: [],
    });
  }

  handleHeartClick(song: Song) {
    const leader = this.props.selectedLeader;
    if (!leader) return;

    const db = Database.getInstance();
    const pref = leader.getPreference(song.Id);
    // Toggle between neutral and preferred only; use context menu to set Ignore
    const newMode: "Preferred" | "" = pref?.type === "Preferred" ? "" : "Preferred";

    leader.updatePreference(song.Id, { type: newMode }, db);
    db.forceSave();
    this.updateCategories();
  }

  handleSetPreference(song: Song, type: "Preferred" | "Ignore" | "") {
    const leader = this.props.selectedLeader;
    if (!leader) return;

    const db = Database.getInstance();
    leader.updatePreference(song.Id, { type }, db);
    db.forceSave();
    this.updateCategories();
  }

  cyclePreferenceFilter() {
    this.setState(
      (prevState) => {
        const next =
          prevState.preferenceFilter === "all" ? "preferred-only" : prevState.preferenceFilter === "preferred-only" ? "show-ignored" : "all";
        this.props.updateSettingWithAutoSave?.("preferenceFilter", next);
        return { preferenceFilter: next };
      },
      () => this.updateCategories()
    );
  }

  toggleCategory(reason: FoundReason) {
    this.setState((prevState) => ({
      categories: prevState.categories.map((cat) => (cat.reason === reason ? { ...cat, expanded: !cat.expanded } : cat)),
    }));
  }

  getReasonName(reason: FoundReason): string {
    const { t } = this.props;
    switch (reason) {
      case FoundReason.None:
        return t?.("AllSongs") || "All Songs";
      case FoundReason.Title:
        return t?.("Title") || "Title";
      case FoundReason.Header:
        return t?.("Header") || "Header";
      case FoundReason.Lyrics:
        return t?.("Lyrics") || "Lyrics";
      case FoundReason.Words:
        return t?.("Words") || "Words";
      case FoundReason.Meta:
        return t?.("Meta") || "Meta";
      default:
        return t?.("Unknown") || "Unknown";
    }
  }

  handleContextMenu(event: React.MouseEvent) {
    event.preventDefault();

    // Raw click point; SongListContextMenuPanel measures the menu and keeps it
    // inside the client area.
    this.setState({
      contextMenuVisible: true,
      contextMenuX: event.clientX,
      contextMenuY: event.clientY,
    });
  }

  private openSongContextMenuAt(song: Song, clientX: number, clientY: number) {
    // Select the song and show the context menu
    this.setState({
      selectedSong: song,
      contextMenuVisible: true,
      contextMenuX: clientX,
      contextMenuY: clientY,
    });

    // Also notify parent about the selection
    this.props.onSongSelected(song);
  }

  // Handle right-click on a specific song item - selects the song and shows context menu
  handleSongContextMenu(event: React.MouseEvent, song: Song) {
    event.preventDefault();
    event.stopPropagation();
    this.openSongContextMenuAt(song, event.clientX, event.clientY);
  }

  hideContextMenu() {
    this.setState({ contextMenuVisible: false });
  }

  handleDeleteSong() {
    const song = this.state.selectedSong;
    if (!song) return;

    this.hideContextMenu();

    const { showConfirm } = this.props;
    if (!showConfirm) {
      // showConfirm not available, skip deletion
      console.warn("showConfirm not available, cannot delete song");
      return;
    }

    showConfirm(
      this.props.t?.("DeleteSong") || "Delete Song",
      (this.props.t?.("AskConfirmDeleteSong") || 'Are you sure you want to delete "{0}"? This action cannot be undone.').replace("{0}", song.Title),
      () => {
        this.performDeleteSong(song);
      },
      undefined,
      { confirmText: this.props.t?.("DeleteSongConfirm") || "Delete Song", confirmDanger: true }
    );
  }

  performDeleteSong(song: Song) {
    const db = Database.getInstance();
    db.removeSong(song.Id);
    db.forceSave();

    // Clear selection if the deleted song was selected
    if (this.state.selectedSong?.Id === song.Id) {
      this.setState({ selectedSong: null });
    }

    // Update categories to reflect the deletion
    this.updateCategories();

    console.info("Database", `Deleted song: ${song.Title} (${song.Id})`);
  }

  async updateCategories() {
    const requestSeq = ++this.updateCategoriesRequestSeq;
    const { filter, showSongs, showTextOnly, showScoreOnly, showMarked, preferenceFilter, orderMode } = this.state;
    const db = Database.getInstance();

    // Map orderMode to SongOrder enum
    let order = 0; // SongOrder.Alphabetical
    if (orderMode === "recent")
      order = 1; // SongOrder.MoreRecent
    else if (orderMode === "cost") order = 2; // SongOrder.LessCostMatch

    // Call Database.filter with all parameters matching C# implementation
    // filter, leader, includeItemsWithChords, includeItemsWithoutChords, includeScoreOnlyItems, includeItemsWithNotes, order
    const filteredSongs = await db.filter(
      filter,
      this.props.selectedLeader ?? null, // Pass selected leader for filtering
      showSongs, // includeItemsWithChords
      showTextOnly, // includeItemsWithoutChords
      showScoreOnly, // includeScoreOnlyItems
      showMarked, // includeItemsWithNotes
      order,
      this.props.settings // Pass settings for search configuration
    );

    // Ignore stale async results when a newer updateCategories() run has started.
    if (requestSeq !== this.updateCategoriesRequestSeq) {
      return;
    }

    // Filter to preferred-only songs if toggle is active
    let songsToGroup: SongFound[] = filteredSongs;
    if (this.props.selectedLeader) {
      songsToGroup = filteredSongs.filter((sf) =>
        preferenceFilter === "preferred-only"
          ? sf.preference.type === "Preferred"
          : preferenceFilter === "show-ignored"
            ? true
            : sf.preference.type !== "Ignore"
      );
    }

    // Defensive dedupe: ensure a song appears at most once in the rendered tree.
    songsToGroup = this.dedupeSongFoundById(songsToGroup);

    // Group by FoundReason
    const categoriesMap = new Map<FoundReason, SongFound[]>();

    songsToGroup.forEach((songFound) => {
      if (!categoriesMap.has(songFound.reason)) {
        categoriesMap.set(songFound.reason, []);
      }
      categoriesMap.get(songFound.reason)!.push(songFound);
    });

    // Sort reasons by priority
    const sortedReasons = Array.from(categoriesMap.keys()).sort((a, b) => a - b);

    const { expandedGroups } = this.state;

    const categories: CategoryNode[] = sortedReasons.map((reason) => {
      const songs = categoriesMap.get(reason)!;

      // Build items: group songs by GroupId only in the "All Songs" (None) category
      let items: CategoryItem[];
      if (reason === FoundReason.None) {
        items = this.buildGroupedItems(songs, expandedGroups);
      } else {
        items = songs.map((sf) => ({ type: "song" as const, songFound: sf }));
      }

      return { reason, songs, items, expanded: true };
    });

    if (requestSeq === this.updateCategoriesRequestSeq) {
      this.setState({ categories }, () => {
        // Filtering is asynchronous and the tree is virtualized. Scrolling while
        // the old categories are still rendered can leave the selected song
        // outside the viewport after the new result set replaces them.
        requestAnimationFrame(this.scrollSelectedSongIntoView);
      });
    }
  }

  private dedupeSongFoundById(items: SongFound[]): SongFound[] {
    const byId = new Map<string, SongFound>();

    for (const item of items) {
      const key = item.song.Id;
      const existing = byId.get(key);
      if (!existing) {
        byId.set(key, item);
        continue;
      }

      const shouldReplace =
        item.reason < existing.reason ||
        (item.reason === existing.reason && item.cost < existing.cost) ||
        (item.reason === existing.reason && item.cost === existing.cost && !!item.snippet && !existing.snippet);

      if (shouldReplace) {
        byId.set(key, item);
      }
    }

    return Array.from(byId.values());
  }

  // Build items with group folders for songs sharing a GroupId
  private buildGroupedItems(songs: SongFound[], expandedGroups: Record<string, boolean>): CategoryItem[] {
    const items: CategoryItem[] = [];
    const groupMap = new Map<string, SongFound[]>();
    const ungrouped: SongFound[] = [];

    for (const sf of songs) {
      const gid = sf.song.GroupId;
      if (gid) {
        if (!groupMap.has(gid)) groupMap.set(gid, []);
        groupMap.get(gid)!.push(sf);
      } else {
        ungrouped.push(sf);
      }
    }

    // Track which group IDs we've already emitted a folder for
    const emittedGroups = new Set<string>();

    // Walk original song order to preserve sort; emit folder at position of first song in each group
    for (const sf of songs) {
      const gid = sf.song.GroupId;
      if (!gid) {
        items.push({ type: "song", songFound: sf });
      } else if (!emittedGroups.has(gid)) {
        emittedGroups.add(gid);
        const groupSongs = groupMap.get(gid)!;
        if (groupSongs.length === 1) {
          // Only one song with this groupId visible — show as flat item
          items.push({ type: "song", songFound: groupSongs[0] });
        } else {
          items.push({
            type: "group",
            folder: {
              groupId: gid,
              songs: groupSongs,
              expanded: expandedGroups[gid] !== false, // default expanded
            },
          });
        }
      }
      // else: already emitted the folder for this group, skip
    }

    return items;
  }

  toggleGroupFolder(groupId: string) {
    this.setState((prev) => {
      const expandedGroups = { ...prev.expandedGroups };
      expandedGroups[groupId] = expandedGroups[groupId] === false; // toggle, default is expanded (true)
      return {
        expandedGroups,
        categories: prev.categories.map((cat) => ({
          ...cat,
          items: cat.items.map((item) =>
            item.type === "group" && item.folder.groupId === groupId
              ? { ...item, folder: { ...item.folder, expanded: expandedGroups[groupId] } }
              : item
          ),
        })),
      };
    });
  }

  handleDropSongOnSong(draggedSong: Song, targetSong: Song) {
    const { showConfirm, t } = this.props;
    if (!showConfirm) return;

    showConfirm(
      t?.("GroupSongs") || "Group Songs",
      (t?.("AskGroupSongsFormat") || 'Group "{0}" with "{1}"?').replace("{0}", draggedSong.Title).replace("{1}", targetSong.Title),
      () => {
        const db = Database.getInstance();
        db.MakeGroup(draggedSong, targetSong);
        this.updateCategories();
      },
      undefined,
      { confirmText: t?.("GroupSongsConfirm") || "Group Songs" }
    );
  }

  handleDropSongOnFolder(draggedSong: Song, groupId: string) {
    const { showConfirm, t } = this.props;
    if (!showConfirm) return;

    showConfirm(
      t?.("GroupSongs") || "Group Songs",
      (t?.("AskGroupSongWithFolder") || 'Add "{0}" to this group?').replace("{0}", draggedSong.Title),
      () => {
        const db = Database.getInstance();
        db.MakeGroup(draggedSong, groupId);
        this.updateCategories();
      },
      undefined,
      { confirmText: t?.("AddToGroupConfirm") || "Add to Group" }
    );
  }

  handleUngroupSong() {
    const { selectedSong } = this.state;
    if (!selectedSong || !selectedSong.GroupId) return;

    this.hideContextMenu();

    const { showConfirm, t } = this.props;
    if (!showConfirm) return;

    showConfirm(
      t?.("Ungroup") || "Ungroup",
      (t?.("AskUngroup") || 'Remove "{0}" from its group?').replace("{0}", selectedSong.Title),
      () => {
        const db = Database.getInstance();
        db.Ungroup(selectedSong);
        this.updateCategories();
      },
      undefined,
      { confirmText: t?.("RemoveFromGroupConfirm") || "Remove from Group" }
    );
  }

  private handleWindowFocus = () => {
    void this.checkClipboardForImportableData();
  };

  private async checkClipboardForImportableData(): Promise<void> {
    const CHORDPRO_TYPES = ["web text/chordpro", "text/chordpro", "text/html", "text/plain"];
    try {
      const items = await navigator.clipboard.read();
      const ppConvConfigured = !!normalizePpConvUrl(this.props.settings.ppConvUrl ?? "");
      const available = items.some(
        (item) =>
          CHORDPRO_TYPES.some((t) => item.types.includes(t)) ||
          (ppConvConfigured && item.types.some((type) => CLIPBOARD_PICTURE_SUFFIXES[type] || CLIPBOARD_RECORDING_TYPE.test(type)))
      );
      this.setState({ clipboardImportAvailable: available });
    } catch {
      // Fallback: try readText for browsers that don't support read()
      try {
        const text = await navigator.clipboard.readText();
        this.setState({ clipboardImportAvailable: !!text?.trim() });
      } catch {
        this.setState({ clipboardImportAvailable: false });
      }
    }
  }

  // Share the public link of the context-menu's selected song via the platform share dialog.
  private handleShareSong = () => {
    const song = this.state.selectedSong;
    this.hideContextMenu();
    if (!song) return;
    void sharePublicLink(buildSongShareUrl(song.Id), song.Title, this.props.t?.("ShareLinkCopied"));
  };

  private handleImportFromClipboard = async () => {
    this.hideContextMenu();
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        // Prefer ChordPro custom MIME — import directly as .chp
        for (const chpMime of ["web text/chordpro", "text/chordpro"]) {
          if (item.types.includes(chpMime)) {
            const blob = await item.getType(chpMime);
            const text = await blob.text();
            if (text?.trim()) {
              const file = new File([text], "clipboard-text.chp", { type: "text/plain" });
              this.props.onExternalFilesDropped?.([file]);
              return;
            }
          }
        }
        // Office applications put a picture of the copied text next to the text: the text wins.
        const mediaType = item.types.find((type) => CLIPBOARD_PICTURE_SUFFIXES[type] || CLIPBOARD_RECORDING_TYPE.test(type));
        if (mediaType && normalizePpConvUrl(this.props.settings.ppConvUrl ?? "") && !(await clipboardItemHasText(item))) {
          const blob = await item.getType(mediaType);
          const suffix = CLIPBOARD_PICTURE_SUFFIXES[mediaType];
          const name = suffix ? `clipboard-picture${suffix}` : "clipboard-recording";
          const file = new File([blob], name, { type: mediaType.replace(/^web /, "") });
          this.props.onExternalFilesDropped?.([file]);
          return;
        }
        if (item.types.includes("text/html")) {
          const blob = await item.getType("text/html");
          const html = await blob.text();
          if (html?.trim()) {
            const file = new File([html], "clipboard-text.html", { type: "text/html" });
            this.props.onExternalFilesDropped?.([file]);
            return;
          }
        }
        if (item.types.includes("text/plain")) {
          const blob = await item.getType("text/plain");
          const text = await blob.text();
          if (text?.trim()) {
            const file = new File([text], "clipboard-text.txt", { type: "text/plain" });
            this.props.onExternalFilesDropped?.([file]);
            return;
          }
        }
      }
    } catch {
      // Fallback: try readText for browsers that don't support read()
      try {
        const text = await navigator.clipboard.readText();
        if (!text?.trim()) return;
        const file = new File([text], "clipboard-text.txt", { type: "text/plain" });
        this.props.onExternalFilesDropped?.([file]);
      } catch {
        // Clipboard read failed or permission denied — nothing to do
      }
    }
  };

  private getFlatVisibleSongs(): Song[] {
    const { categories } = this.state;
    const songs: Song[] = [];

    for (const category of categories) {
      if (!category.expanded) continue;

      for (const item of category.items) {
        if (item.type === "song") {
          songs.push(item.songFound.song);
          continue;
        }

        if (!item.folder.expanded) continue;
        for (const groupedSong of item.folder.songs) {
          songs.push(groupedSong.song);
        }
      }
    }

    return songs;
  }

  handleKeyDown(event: React.KeyboardEvent) {
    const isSpaceKey = event.key === " " || event.key === "Spacebar";
    const pageStep = this.getPageNavigationStep();

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      this.scheduleKeyboardNavigation(event.key === "ArrowUp" ? -1 : 1);
      return;
    }

    if (event.key === "PageUp" && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      this.scheduleKeyboardNavigation(-pageStep);
      return;
    }

    if (event.key === "PageDown" && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      this.scheduleKeyboardNavigation(pageStep);
      return;
    }

    if (isSpaceKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      this.scheduleKeyboardNavigation(event.shiftKey ? -pageStep : pageStep);
      return;
    }

    if (event.key === "Home" && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const visibleSongs = this.getFlatVisibleSongs();
      if (visibleSongs.length === 0) return;
      const { selectedSong } = this.state;
      const selectedIndex = selectedSong ? visibleSongs.findIndex((song) => song.Id === selectedSong.Id) : -1;
      const baseIndex = selectedIndex >= 0 ? selectedIndex : visibleSongs.length - 1;
      this.scheduleKeyboardNavigation(-baseIndex);
      return;
    }

    if (event.key === "End" && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const visibleSongs = this.getFlatVisibleSongs();
      if (visibleSongs.length === 0) return;
      const { selectedSong } = this.state;
      const selectedIndex = selectedSong ? visibleSongs.findIndex((song) => song.Id === selectedSong.Id) : -1;
      const baseIndex = selectedIndex >= 0 ? selectedIndex : 0;
      this.scheduleKeyboardNavigation(visibleSongs.length - 1 - baseIndex);
      return;
    }

    if (event.key === "Enter") {
      const { selectedSong } = this.state;
      if (selectedSong) {
        event.preventDefault();
        this.handleDoubleClick(selectedSong);
      }
      return;
    }

    if (event.key === "Delete") {
      const { selectedSong } = this.state;
      if (selectedSong && selectedSong.GroupId) {
        event.preventDefault();
        this.handleUngroupSong();
      }
    }
    // Ctrl+V or Shift+Insert → import from clipboard
    if ((event.ctrlKey && event.key === "v") || (event.shiftKey && event.key === "Insert")) {
      event.preventDefault();
      void this.handleImportFromClipboard();
    }
  }

  private handleExternalDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (activeSongTreeDrag) return;

    const hasFiles = event.dataTransfer?.files && event.dataTransfer.files.length > 0;
    const hasText = event.dataTransfer?.types?.includes("text/plain");
    if (hasFiles || hasText) {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
    }
  };

  private handleExternalFileDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (activeSongTreeDrag) {
      activeSongTreeDrag = false;
      return;
    }

    const hasFiles = !!event.dataTransfer?.files?.length;
    const hasText = event.dataTransfer?.types?.includes("text/html") || event.dataTransfer?.types?.includes("text/plain");
    // Internal react-dnd song drops must keep bubbling to the HTML5 backend,
    // which listens above this container. Only consume actual external payloads.
    if (!hasFiles && !hasText) return;

    event.preventDefault();
    event.stopPropagation();
    if (hasFiles) {
      const files = Array.from(event.dataTransfer.files);
      this.props.onExternalFilesDropped?.(files);
      return;
    }
    const html = event.dataTransfer?.getData("text/html");
    let file: File | undefined;
    if (html?.trim()) file = new File([html], "dropped-text.html", { type: "text/html" });
    else {
      const text = event.dataTransfer?.getData("text/plain");
      if (text?.trim()) file = new File([text], "dropped-text.txt", { type: "text/plain" });
    }
    if (file) this.props.onExternalFilesDropped?.([file]);
  };

  private buildVirtualRows(hasLeader: boolean, selectedSong: Song | null): VirtualRow[] {
    const rows: VirtualRow[] = [];
    const selectedLeader = this.props.selectedLeader ?? null;

    for (const categoryNode of this.state.categories) {
      rows.push({
        key: `category-${categoryNode.reason}`,
        height: SongListPanel.VIRTUAL_HEADER_ROW_HEIGHT,
        render: () => (
          <div className="category-node">
            <div className="category-header user-select-none" onClick={() => this.toggleCategory(categoryNode.reason)}>
              <span className="category-icon me-1">
                <Icon type={IconType.FOLDER} />
              </span>
              <i className={`fa fa-chevron-${categoryNode.expanded ? "down" : "right"} me-1`}></i>
              {this.getReasonName(categoryNode.reason)} ({categoryNode.songs.length})
            </div>
          </div>
        ),
      });

      if (!categoryNode.expanded) continue;

      for (const item of categoryNode.items) {
        if (item.type === "group") {
          const groupId = item.folder.groupId;
          rows.push({
            key: `group-${groupId}`,
            height: SongListPanel.VIRTUAL_GROUP_ROW_HEIGHT,
            render: () => (
              <GroupFolderNode
                folder={item.folder}
                onToggle={() => this.toggleGroupFolder(groupId)}
                onDropSongOnFolder={this.handleDropSongOnFolder}
                onDropSongOnSong={this.handleDropSongOnSong}
                selectedSong={selectedSong}
                hasLeader={hasLeader}
                selectedLeader={selectedLeader}
                onSongClick={this.handleSongClick}
                onSongDoubleClick={this.handleDoubleClick}
                onSongContextMenu={this.handleSongContextMenu}
                onSongLongPressContextMenu={(song, clientX, clientY) => this.openSongContextMenuAt(song, clientX, clientY)}
                onHeartClick={this.handleHeartClick}
                onSelectedRefChange={(node) => {
                  this.selectedItemElement = node;
                }}
                renderChildren={false}
              />
            ),
          });

          if (!item.folder.expanded) continue;
          for (const groupedSong of item.folder.songs) {
            const songFound = groupedSong;
            const isSelected = selectedSong?.Id === songFound.song.Id;
            rows.push({
              key: `song-${songFound.song.Id}`,
              height: songFound.snippet ? SongListPanel.VIRTUAL_SONG_SNIPPET_ROW_HEIGHT : SongListPanel.VIRTUAL_SONG_ROW_HEIGHT,
              render: () => (
                <DraggableSongItem
                  songFound={songFound}
                  isSelected={isSelected}
                  preferenceType={songFound.preference.type}
                  hasLeader={hasLeader}
                  onHeartClick={() => this.handleHeartClick(songFound.song)}
                  onDoubleClick={() => this.handleDoubleClick(songFound.song)}
                  onClick={() => this.handleSongClick(songFound.song)}
                  onContextMenu={(e) => this.handleSongContextMenu(e, songFound.song)}
                  onLongPressContextMenu={(clientX, clientY) => this.openSongContextMenuAt(songFound.song, clientX, clientY)}
                  onDropSong={this.handleDropSongOnSong}
                  indented
                  onRefChange={
                    isSelected
                      ? (node) => {
                          this.selectedItemElement = node;
                        }
                      : undefined
                  }
                />
              ),
            });
          }
          continue;
        }

        const songFound = item.songFound;
        const isSelected = selectedSong?.Id === songFound.song.Id;
        rows.push({
          key: `song-${songFound.song.Id}`,
          height: songFound.snippet ? SongListPanel.VIRTUAL_SONG_SNIPPET_ROW_HEIGHT : SongListPanel.VIRTUAL_SONG_ROW_HEIGHT,
          render: () => (
            <DraggableSongItem
              songFound={songFound}
              isSelected={isSelected}
              preferenceType={songFound.preference.type}
              hasLeader={hasLeader}
              onHeartClick={() => this.handleHeartClick(songFound.song)}
              onDoubleClick={() => this.handleDoubleClick(songFound.song)}
              onClick={() => this.handleSongClick(songFound.song)}
              onContextMenu={(e) => this.handleSongContextMenu(e, songFound.song)}
              onLongPressContextMenu={(clientX, clientY) => this.openSongContextMenuAt(songFound.song, clientX, clientY)}
              onDropSong={this.handleDropSongOnSong}
              onRefChange={
                isSelected
                  ? (node) => {
                      this.selectedItemElement = node;
                    }
                  : undefined
              }
            />
          ),
        });
      }
    }

    return rows;
  }

  private renderVirtualizedSongTree(hasLeader: boolean, selectedSong: Song | null) {
    const rows = this.buildVirtualRows(hasLeader, selectedSong);
    if (rows.length === 0) return null;

    const positions: number[] = new Array(rows.length);
    let totalHeight = 0;
    for (let i = 0; i < rows.length; i++) {
      positions[i] = totalHeight;
      totalHeight += rows[i]!.height;
    }

    const overscan = SongListPanel.VIRTUAL_OVERSCAN_PX;
    const viewportStart = Math.max(0, this.state.virtualScrollTop - overscan);
    const viewportEnd = this.state.virtualScrollTop + Math.max(this.state.virtualViewportHeight, 1) + overscan;

    let startIndex = 0;
    while (startIndex < rows.length && positions[startIndex]! + rows[startIndex]!.height < viewportStart) {
      startIndex++;
    }

    let endIndex = startIndex;
    while (endIndex < rows.length && positions[endIndex]! < viewportEnd) {
      endIndex++;
    }

    const visibleRows = rows.slice(startIndex, endIndex);
    const topSpacerHeight = startIndex > 0 ? positions[startIndex]! : 0;
    const renderedRowsHeight = visibleRows.reduce((acc, row) => acc + row.height, 0);
    const bottomSpacerHeight = Math.max(0, totalHeight - topSpacerHeight - renderedRowsHeight);

    return (
      <>
        {topSpacerHeight > 0 && this.renderVirtualSpacer("top", topSpacerHeight)}
        {visibleRows.map((row) => (
          <React.Fragment key={row.key}>{row.render()}</React.Fragment>
        ))}
        {bottomSpacerHeight > 0 && this.renderVirtualSpacer("bottom", bottomSpacerHeight)}
      </>
    );
  }

  private renderVirtualSpacer(kind: "top" | "bottom", heightPx: number) {
    return (
      <div
        key={`virtual-spacer-${kind}`}
        className="songlist-virtual-spacer"
        aria-hidden="true"
        ref={(el) => {
          if (el) el.style.height = `${heightPx}px`;
        }}
      />
    );
  }

  renderContextMenu() {
    const { contextMenuVisible, contextMenuX, contextMenuY, showSongs, showTextOnly, showScoreOnly, showMarked, orderMode, selectedSong } =
      this.state;
    const { t } = this.props;
    const { tt } = this.props;

    if (!contextMenuVisible) return null;

    const leader = this.props.selectedLeader;
    const currentPref = leader && selectedSong ? leader.getPreference(selectedSong.Id) : null;

    const menu = (
      <>
        <div
          className="songlist-context-menu-overlay"
          onClick={this.hideContextMenu}
          onMouseDown={this.hideContextMenu}
          onTouchStart={this.hideContextMenu}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            this.hideContextMenu();
          }}
        />
        <SongListContextMenuPanel anchor={{ x: contextMenuX, y: contextMenuY }}>
          {/* Preference row — only shown when a leader and song are selected */}
          {leader && selectedSong && (
            <>
              <div className="songlist-context-menu-item songlist-context-menu-preference">
                <span className="preference-label me-2">{t?.("SongListPreferenceModeMenu")}</span>
                <button
                  className={`preference-option${!currentPref?.type || (currentPref.type !== "Preferred" && currentPref.type !== "Ignore") ? " active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    this.handleSetPreference(selectedSong, "");
                    this.hideContextMenu();
                  }}
                  title={tt?.("song_preference_neutral")}
                >
                  <Icon type={IconType.HEART_EMPTY} />
                </button>
                <button
                  className={`preference-option${currentPref?.type === "Preferred" ? " active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    this.handleSetPreference(selectedSong, "Preferred");
                    this.hideContextMenu();
                  }}
                  title={tt?.("song_preference_preferred")}
                >
                  <Icon type={IconType.HEART_FILLED} />
                </button>
                <button
                  className={`preference-option${currentPref?.type === "Ignore" ? " active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    this.handleSetPreference(selectedSong, "Ignore");
                    this.hideContextMenu();
                  }}
                  title={tt?.("song_preference_ignored")}
                >
                  <Icon type={IconType.HEART_IGNORED} />
                </button>
              </div>
              <div className="songlist-context-menu-divider"></div>
            </>
          )}
          <SongListSubmenu iconClass="fa fa-filter" label={t?.("SongListFilterMenu")}>
            <div
              className="songlist-context-menu-item"
              onClick={() => {
                this.setState({ showMarked: !showMarked }, () => this.updateCategories());
                this.hideContextMenu();
              }}
            >
              <i className={`fa fa-${showMarked ? "check-" : ""}square-o me-2`}></i>
              {t?.("SongListShowMarkedItems") || "Show marked items"}
            </div>
            <div
              className="songlist-context-menu-item"
              onClick={() => {
                this.setState({ showSongs: !showSongs }, () => this.updateCategories());
                this.hideContextMenu();
              }}
            >
              <i className={`fa fa-${showSongs ? "check-" : ""}square-o me-2`}></i>
              {t?.("SongListShowSongItems") || "Show song items"}
            </div>
            <div
              className="songlist-context-menu-item"
              onClick={() => {
                this.setState({ showTextOnly: !showTextOnly }, () => this.updateCategories());
                this.hideContextMenu();
              }}
            >
              <i className={`fa fa-${showTextOnly ? "check-" : ""}square-o me-2`}></i>
              {t?.("SongListShowTextOnlyItems") || "Show text-only items"}
            </div>
            <div
              className="songlist-context-menu-item"
              onClick={() => {
                this.setState({ showScoreOnly: !showScoreOnly }, () => this.updateCategories());
                this.hideContextMenu();
              }}
            >
              <i className={`fa fa-${showScoreOnly ? "check-" : ""}square-o me-2`}></i>
              {t?.("SongListShowScoreOnlyItems") || "Show score-only items"}
            </div>
          </SongListSubmenu>
          <div className="songlist-context-menu-divider"></div>
          <SongListSubmenu iconClass="fa fa-sort" label={t?.("SongListOrdering") || "Ordering"}>
            <div
              className="songlist-context-menu-item"
              onClick={() => {
                this.setState({ orderMode: "alphabetical" }, () => this.updateCategories());
                this.hideContextMenu();
              }}
            >
              <i className={`fa fa-${orderMode === "alphabetical" ? "check-" : ""}square-o me-2`}></i>
              <i className="fa fa-sort-alpha-asc me-2"></i>
              {t?.("SongListOrderAlphabetical") || "Alphabetical"}
            </div>
            <div
              className="songlist-context-menu-item"
              onClick={() => {
                this.setState({ orderMode: "recent" }, () => this.updateCategories());
                this.hideContextMenu();
              }}
            >
              <i className={`fa fa-${orderMode === "recent" ? "check-" : ""}square-o me-2`}></i>
              <i className="fa fa-clock-o me-2"></i>
              {t?.("SongListOrderMoreRecent") || "More recent"}
            </div>
            <div
              className="songlist-context-menu-item"
              onClick={() => {
                this.setState({ orderMode: "cost" }, () => this.updateCategories());
                this.hideContextMenu();
              }}
            >
              <i className={`fa fa-${orderMode === "cost" ? "check-" : ""}square-o me-2`}></i>
              <i className="fa fa-star-o me-2"></i>
              {t?.("SongListOrderMatchingValue") || "Matching value"}
            </div>
          </SongListSubmenu>
          <div className="songlist-context-menu-divider"></div>
          {!this.props.isGuest && (
            <div
              className={`songlist-context-menu-item ${!this.state.selectedSong || this.state.isLoadingHistory ? "disabled" : ""}`}
              onClick={this.state.selectedSong && !this.state.isLoadingHistory ? this.handleShowHistory : undefined}
            >
              <i className="fa fa-history me-2"></i>
              {this.state.isLoadingHistory ? this.props.t?.("LoadingEllipsis") : this.props.t?.("History")}
            </div>
          )}
          {/* Ungroup - visible when selected song is in a group */}
          {this.state.selectedSong && this.state.selectedSong.GroupId && (
            <>
              <div className="songlist-context-menu-divider"></div>
              <div className="songlist-context-menu-item" onClick={this.handleUngroupSong}>
                <i className="fa fa-chain-broken me-2"></i>
                {this.props.t?.("Ungroup") || "Ungroup"}
              </div>
            </>
          )}
          {/* Delete song - only visible in guest mode */}
          {this.props.isGuest && this.state.selectedSong && (
            <>
              <div className="songlist-context-menu-divider"></div>
              <div className="songlist-context-menu-item songlist-context-menu-item-danger" onClick={() => this.handleDeleteSong()}>
                <i className="fa fa-trash me-2"></i>
                {this.props.t?.("DeleteSong") || "Delete song"}
              </div>
            </>
          )}
          <div className="songlist-context-menu-divider"></div>
          <div
            className={`songlist-context-menu-item ${!this.state.clipboardImportAvailable ? "disabled" : ""}`}
            onClick={this.state.clipboardImportAvailable ? () => void this.handleImportFromClipboard() : undefined}
          >
            <i className="fa fa-clipboard me-2"></i>
            {this.props.t?.("SongListImportFromClipboard") || "Import from clipboard"}
          </div>
          {/* Share song — always available for the selected song (a song always has a public link) */}
          {selectedSong && (
            <>
              <div className="songlist-context-menu-divider"></div>
              <div className="songlist-context-menu-item" onClick={this.handleShareSong}>
                <i className="fa fa-share-alt me-2"></i>
                {this.props.t?.("ShareSong") || "Share song"}
              </div>
            </>
          )}
        </SongListContextMenuPanel>
      </>
    );

    return typeof document !== "undefined" ? createPortal(menu, document.body) : menu;
  }

  /** Restrictions that hide songs without showing up in the search box: the
   *  context-menu content toggles, the preferred-only mode and the song-language
   *  setting. They are easy to forget, so the tree shows a filter watermark. */
  private hasHiddenTreeFilter(hasLeader: boolean): boolean {
    const { showSongs, showTextOnly, showScoreOnly, showMarked, preferenceFilter } = this.state;
    return (
      !showSongs ||
      !showTextOnly ||
      !showScoreOnly ||
      !showMarked ||
      (hasLeader && preferenceFilter === "preferred-only") ||
      this.props.settings.songLanguageFilter != null
    );
  }

  render() {
    const { filter, selectedSong, preferenceFilter, showInlineSearchOptions } = this.state;
    const hasLeader = !!this.props.selectedLeader;
    const searchMethod = this.props.settings.searchMethod;
    const isTraditionalSearch = searchMethod === "traditional";
    const settingsUpdaterAvailable = !!this.props.updateSettingWithAutoSave;

    return (
      <div className="song-list-panel d-flex flex-column h-100" onClick={this.hideContextMenu}>
        <div className="input-group mb-2" ref={this.setFilterBarRef}>
          {hasLeader && (
            <div className="input-group-prepend">
              <button
                className={`btn btn-outline-secondary preferred-filter-btn${preferenceFilter === "preferred-only" ? " preferred-filter-active" : preferenceFilter === "show-ignored" ? " preferred-filter-show-ignored" : ""}`}
                type="button"
                aria-label={this.props.t?.("SongListPreferenceModeMenu")}
                title={
                  preferenceFilter === "preferred-only"
                    ? this.props.tt?.("song_filter_show_preferred_only") || "Showing preferred only"
                    : preferenceFilter === "show-ignored"
                      ? this.props.tt?.("song_filter_show_all_including_ignored") || "Showing all including ignored"
                      : this.props.tt?.("song_filter_show_all") || "Showing preferred and neutral songs"
                }
                onClick={this.cyclePreferenceFilter}
              >
                <Icon
                  type={
                    preferenceFilter === "preferred-only"
                      ? IconType.BIG_HEART_FILLED
                      : preferenceFilter === "show-ignored"
                        ? IconType.EYE
                        : IconType.BIG_HEART_EMPTY
                  }
                />
              </button>
            </div>
          )}
          <input
            type="text"
            className="form-control song-filter-input"
            placeholder={this.props.t?.("FilterSongsPlaceholder") || "Filter songs..."}
            value={filter}
            title={this.props.tt?.("song_filter")}
            onChange={this.handleFilterChange}
          />
          <div className="input-group-append">
            {showInlineSearchOptions && isTraditionalSearch && (
              <>
                <button
                  className={`btn btn-outline-secondary song-search-toggle-btn ${this.props.settings.useTextSimilarities ? "active" : ""}`}
                  type="button"
                  aria-label={this.props.t?.("EnableSimilarTextSearch")}
                  title={this.props.t?.("EnableSimilarTextSearch") || "Enable similar text search"}
                  onClick={this.toggleTraditionalSimilarity}
                  disabled={!settingsUpdaterAvailable}
                >
                  <Icon type={IconType.SEARCH_FUZZY} />
                </button>
                <button
                  className={`btn btn-outline-secondary song-search-toggle-btn ${this.props.settings.traditionalSearchCaseSensitive ? "active" : ""}`}
                  type="button"
                  aria-label={this.props.t?.("CaseSensitiveSearch")}
                  title={this.props.t?.("CaseSensitiveSearch") || "Case sensitive search"}
                  onClick={this.toggleTraditionalCaseSensitive}
                  disabled={!settingsUpdaterAvailable}
                >
                  <Icon type={IconType.SEARCH_CASE} />
                </button>
                <button
                  className={`btn btn-outline-secondary song-search-toggle-btn ${this.props.settings.traditionalSearchWholeWords ? "active" : ""}`}
                  type="button"
                  aria-label={this.props.t?.("MatchWholeWordsOnly")}
                  title={this.props.t?.("MatchWholeWordsOnly") || "Match whole words only"}
                  onClick={this.toggleTraditionalWholeWords}
                  disabled={!settingsUpdaterAvailable}
                >
                  <Icon type={IconType.SEARCH_WHOLE_WORD} />
                </button>
              </>
            )}
            <button
              className="btn btn-outline-secondary song-filter-clear-btn"
              type="button"
              aria-label={this.props.tl?.("song_filter_clear")}
              title={this.props.tt?.("song_filter_clear")}
              onClick={() => {
                const oldFilter = this.state.filter.toLowerCase();
                // Notify parent about filter change (controlled mode)
                if (this.props.onFilterChange) {
                  this.props.onFilterChange("");
                }
                this.setState({ filter: "" }, () => {
                  this.scheduleFilterDrivenUpdateCategories();
                  this.scrollAfterFilterChange(oldFilter, "");
                });
                // Focus the input after clearing
                setTimeout(() => {
                  const input = document.querySelector(".song-filter-input") as HTMLInputElement | null;
                  if (input) input.focus();
                }, 50);
              }}
            >
              <Icon type={IconType.CLEAR} />
            </button>
          </div>
        </div>
        <div className="song-tree-viewport">
          <div
            className="song-tree-scroll"
            ref={this.setScrollContainer}
            onScroll={this.handleTreeScroll}
            onContextMenu={this.handleContextMenu}
            onDragOver={this.handleExternalDragOver}
            onDrop={this.handleExternalFileDrop}
            onKeyDown={this.handleKeyDown}
            tabIndex={0}
          >
            {this.renderVirtualizedSongTree(hasLeader, selectedSong)}
          </div>
          {this.hasHiddenTreeFilter(hasLeader) && (
            <div className="song-tree-filter-watermark" aria-hidden="true">
              <i className="fa fa-filter"></i>
            </div>
          )}
        </div>
        {this.renderContextMenu()}

        {/* History Dialog */}
        {this.state.showHistoryDialog && this.state.historyOriginalSong && this.state.historyVersions.length > 0 && (
          <React.Suspense fallback={<div className="loading-overlay" />}>
            <CompareDialog
              originalSong={this.state.historyOriginalSong}
              songsToCompare={this.state.historyVersions}
              mode="History"
              onClose={this.handleHistoryDialogClose}
            />
          </React.Suspense>
        )}
      </div>
    );
  }
}

const SongListPanelWithSettings = React.forwardRef<
  SongListPanelMethods,
  Omit<SongListPanelProps, "tt" | "tl" | "t" | "settings" | "updateSettingWithAutoSave" | "authToken" | "isGuest" | "selectedLeader" | "showConfirm">
>((props, ref) => {
  const { tt, tl } = useTooltips();
  const { t } = useLocalization();
  const { settings, updateSettingWithAutoSave } = useSettings();
  const { token, isGuest } = useAuth();
  const { selectedLeader } = useLeader();
  const { showConfirm } = useMessageBox();
  const innerRef = React.useRef<SongListPanel>(null);

  // Forward the ref to expose the inner component's methods
  React.useImperativeHandle(ref, () => ({
    getSelectedSongId: () => innerRef.current?.getSelectedSongId() ?? null,
    getSongListState: () => innerRef.current?.getSongListState() ?? null,
    setSelectedSongId: (songId: string | null) => innerRef.current?.setSelectedSongId(songId),
    getAdjacentSong: (delta: 1 | -1) => innerRef.current?.getAdjacentSong(delta) ?? null,
    refreshLayout: () => innerRef.current?.refreshLayout(),
  }));

  if (!settings) {
    return <div>Loading settings...</div>;
  }

  return (
    <SongListPanel
      ref={innerRef}
      {...props}
      tt={tt}
      tl={tl}
      t={t}
      settings={settings}
      updateSettingWithAutoSave={updateSettingWithAutoSave}
      authToken={token}
      isGuest={isGuest}
      selectedLeader={selectedLeader}
      showConfirm={showConfirm}
    />
  );
});

export default SongListPanelWithSettings;
