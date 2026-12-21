/**
 * PlaylistEditor — the working-playlist editor shown in the options panel when
 * list mode is "playlist" (and the working playlist is editable). It reuses the
 * dark `#list` table look but makes the rows the editable working list:
 *
 *   - drag a row to REORDER it (native HTML5 DnD, like legacy updateTableFromEntries);
 *   - drag a row onto the trash bar to REMOVE it (legacy #trashCan droptarget);
 *   - tap a row to project that song;
 *   - double-click the title to edit it inline;
 *   - edit row transpose/capo via the shared WheelPicker popup (see MainToolbar),
 *     committed once (a single updatePlaylistEntry) when the wheel closes rather
 *     than per detent, since these edits don't need a live song-view preview.
 *
 * Songs are ADDED from the database (SongList's add toggle); this component is
 * the reorder/remove half of the same working playlist. Native DnD matches the
 * legacy behaviour and keeps the heavyweight react-dnd library out of this
 * bundle (a Phase-C bundle-diet constraint).
 */

import { useRef, useState, type MouseEvent as ReactMouseEvent, type TouchEvent as ReactTouchEvent } from "react";
import type { SongFound } from "../api/ClientApi";
import { useClientViewPitchPicker, useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { cursorRowIndex, shownPlaylistRow, visibleListRows } from "../controller/preselectionCommands";
import { icon } from "./assets";
import { markerStyle, TitleCell } from "./SongList";
import { useWheelDragOpen, type WheelDragOpenPayload } from "./useWheelDragOpen";
import { WheelPicker } from "./WheelPicker";
import { ValueListPicker } from "./ValueListPicker";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { useLocalization } from "../../localization/LocalizationContext";
import { foundTypeTitle } from "./foundTypeTitle";
import { TitleWithRevisionMark } from "./PlaylistRevisionMark";

const SHARP = "♯";
const FLAT = "♭";
const TRANSPOSE_RANGE = Array.from({ length: 23 }, (_, i) => i - 11);
const CAPO_RANGE = Array.from({ length: 13 }, (_, i) => i - 1);
const SINGLE_CLICK_DELAY_MS = 250;

const transposeOption = (v: number) => (v === 0 ? "0" : v < 0 ? `${Math.abs(v)}${FLAT}` : `${v}${SHARP}`);
const transposeLabel = (v: number | undefined) => {
  const value = v ?? 0;
  return value === 0 ? "" : value < 0 ? `${Math.abs(value)}${FLAT}` : `${value}${SHARP}`;
};
const capoLabel = (v: number | undefined) => {
  if (v == null) return "";
  const value = v;
  return value >= 0 ? String(value) : "";
};
export function PlaylistEditor() {
  const store = useClientViewStore();
  const { t } = useLocalization();
  const state = useClientViewState();
  const playlist = state.playlist;
  const playlistFilter = state.playlistFilterText.trim();
  const playlistSearchById = new Map(state.playlistSearchResults.map((entry) => [entry.songId, entry]));
  const showFilteredRows = !!playlistFilter && (!state.playlistSearching || state.playlistSearchResults.length > 0);
  const visibleRows = playlist
    .map((entry, index) => ({ entry, index, found: playlistSearchById.get(entry.songId) }))
    .filter(({ found }) => !showFilteredRows || found);
  // Rows, not songs: one song may be listed more than once.
  const shownRow = state.navigationMode === "playlist" ? shownPlaylistRow(state) : -1;
  const hotkeyEntry = state.optionsOpen && state.hotkeySongId ? visibleListRows(state)[cursorRowIndex(state)] : undefined;

  // Native-DnD scratch state. dragIndex is the row being dragged; overIndex
  // drives the insertion indicator; overTrash flags the trash drop target.
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [overTrash, setOverTrash] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const confirmingTitleEditRef = useRef(false);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragging = dragIndex !== null;

  // Which row's transpose/capo wheel is open, its live (uncommitted) value,
  // and the DOM anchor it's popped over. wheelAnchor is state (not a ref) so
  // that attaching it as the ref callback on the newly-active cell — which
  // happens during the SAME commit that opens the wheel — schedules the
  // extra render WheelPicker needs to actually appear (a plain ref mutation
  // wouldn't trigger one).
  const [wheel, setWheel] = useState<null | { index: number; kind: "transpose" | "capo" }>(null);
  useUnsavedChanges(editingIndex !== null || wheel !== null);
  const [pendingValue, setPendingValue] = useState(0);
  const pendingValueRef = useRef(0);
  const [wheelAnchor, setWheelAnchor] = useState<HTMLElement | null>(null);
  const [wheelSelectionAnchor, setWheelSelectionAnchor] = useState<HTMLElement | null>(null);

  // Drag-to-open (see useWheelDragOpen): a vertical drag off a row's transpose/
  // capo cell (those wheels are vertical) opens the wheel already turning under
  // the finger. Only one pointer is active at a time, so a single origin ref
  // records which cell the gesture began on for the shared handlers below.
  const [wheelDrag, setWheelDrag] = useState<WheelDragOpenPayload | null>(null);
  // Settings → Client view: the drop-down list has no drag-to-open.
  const pitchPicker = useClientViewPitchPicker();
  const ValuePicker = pitchPicker === "list" ? ValueListPicker : WheelPicker;
  const dragOriginRef = useRef<{ index: number; kind: "transpose" | "capo"; value: number } | null>(null);
  const cellDrag = useWheelDragOpen({
    orientation: "vertical",
    enabled: pitchPicker === "wheel",
    onOpen: (drag) => {
      const origin = dragOriginRef.current;
      dragOriginRef.current = null;
      if (!origin) return;
      setWheelDrag(drag);
      setWheel({ index: origin.index, kind: origin.kind });
      pendingValueRef.current = origin.value;
      setPendingValue(origin.value);
    },
  });
  // Per-cell trigger props: record the origin cell on pointerdown and clear it on
  // release. Native row reorder is suppressed for gestures that begin on these
  // cells — the row's onDragStart checks dragOriginRef (see below).
  const wheelCellHandlers = (index: number, kind: "transpose" | "capo", value: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      dragOriginRef.current = { index, kind, value };
      cellDrag.handlers.onPointerDown(e);
    },
    onPointerMove: cellDrag.handlers.onPointerMove,
    onPointerUp: (e: React.PointerEvent) => {
      dragOriginRef.current = null;
      cellDrag.handlers.onPointerUp(e);
    },
    onPointerCancel: (e: React.PointerEvent) => {
      dragOriginRef.current = null;
      cellDrag.handlers.onPointerCancel(e);
    },
  });

  const clearClickTimer = () => {
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  };

  const startTitleEdit = (index: number) => {
    confirmingTitleEditRef.current = false;
    setEditingIndex(index);
    setEditingTitle(playlist[index]?.title ?? "");
  };

  const cancelTitleEdit = () => {
    setEditingIndex(null);
    setEditingTitle("");
  };

  const commitTitleEdit = () => {
    if (editingIndex == null) return;
    const current = playlist[editingIndex];
    const nextTitle = editingTitle.trim();
    setEditingIndex(null);
    if (!current || !nextTitle || nextTitle === current.title) return;
    void store.updatePlaylistEntry(editingIndex, { title: nextTitle });
  };

  const confirmTitleEdit = () => {
    // Clicking the confirm button moves focus away from the input first. Mark
    // that blur as a confirmation, so its delayed handler does not discard the
    // just-approved edit.
    confirmingTitleEditRef.current = true;
    commitTitleEdit();
  };

  const handleTitleEditBlur = () => {
    // Match the full-view editor: title changes are only saved explicitly.
    // Delay lets the confirmation button's click run after the input blurs.
    setTimeout(() => {
      if (!confirmingTitleEditRef.current) cancelTitleEdit();
      confirmingTitleEditRef.current = false;
    }, 100);
  };

  const reset = () => {
    setDragIndex(null);
    setOverIndex(null);
    setOverTrash(false);
  };

  // Explicit target args (not the async state) so the drop acts on what was
  // actually under the pointer at release.
  const finishDrop = (toTrash: boolean, dropIndex: number | null) => {
    if (dragIndex !== null) {
      if (toTrash) void store.removeFromPlaylist(dragIndex);
      else if (dropIndex !== null && dropIndex !== dragIndex) void store.reorderPlaylist(dragIndex, dropIndex);
    }
    reset();
  };

  const stopRowClick = (e: ReactMouseEvent | ReactTouchEvent) => {
    e.stopPropagation();
  };

  // Commits the open wheel's pending value (a single updatePlaylistEntry, not
  // one per detent) and closes it. Shared by WheelPicker's own onClose (outside
  // click / Escape) and by re-tapping an already-open trigger.
  const closeWheel = () => {
    if (!wheel) return;
    const { index, kind } = wheel;
    setWheel(null);
    setWheelDrag(null);
    void store.updatePlaylistEntry(index, kind === "transpose" ? { transpose: pendingValueRef.current } : { capo: pendingValueRef.current });
  };

  const toggleWheel = (index: number, kind: "transpose" | "capo", currentValue: number) => {
    if (wheel && wheel.index === index && wheel.kind === kind) {
      closeWheel();
      return;
    }
    setWheelDrag(null);
    setWheel({ index, kind });
    pendingValueRef.current = currentValue;
    setPendingValue(currentValue);
  };

  if (playlist.length === 0) {
    return (
      <div className="cv-playlist-empty">
        <p className="cv-playlist-empty-title">{t("CvPlaylistEmpty")}</p>
        <p className="cv-playlist-empty-hint">{t("CvPlaylistEmptyHint")}</p>
      </div>
    );
  }

  if (visibleRows.length === 0) {
    return (
      <div className="cv-playlist-empty">
        <p className="cv-playlist-empty-title">{t("CvNoMatchingSongs")}</p>
        <p className="cv-playlist-empty-hint">{t("CvClearFilterHint")}</p>
      </div>
    );
  }

  return (
    <>
      <div className="cv-list-wrap">
        <table
          className="flexy cv-playlist"
          id="list"
          cellSpacing={0}
          cellPadding={0}
          // Dragging over the empty area below the rows drops at the end.
          onDragOver={(e) => {
            if (dragging) {
              e.preventDefault();
              setOverIndex(visibleRows[visibleRows.length - 1]?.index ?? playlist.length - 1);
              setOverTrash(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            finishDrop(false, visibleRows[visibleRows.length - 1]?.index ?? playlist.length - 1);
          }}
        >
          <tbody>
            {visibleRows.map(({ entry, index, found }) => {
              // While this row's own wheel is open, show its live (uncommitted)
              // value; otherwise the entry's actual committed value.
              const wheelOpenHere = (kind: "transpose" | "capo") => wheel?.index === index && wheel.kind === kind;
              const transposeValue = wheelOpenHere("transpose") ? pendingValue : (entry.transpose ?? 0);
              const capoValue = wheelOpenHere("capo") ? pendingValue : (entry.capo ?? 0);
              const titleEntry: SongFound | typeof entry = found ? { ...entry, title: found.title || entry.title, found: found.found } : entry;
              const rowClass = [
                index === shownRow ? "selected" : "",
                entry === hotkeyEntry ? "cv-hotkey-row" : "",
                index === dragIndex ? "cv-dragging" : "",
                dragging && index === overIndex && index !== dragIndex ? "cv-drag-over" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <tr
                  key={`${entry.songId}-${index}`}
                  draggable={editingIndex == null}
                  className={rowClass}
                  onClick={() => {
                    if (editingIndex != null) return;
                    clearClickTimer();
                    clickTimerRef.current = setTimeout(() => {
                      void store.selectPlaylistEntry(entry, undefined, index);
                      clickTimerRef.current = null;
                    }, SINGLE_CLICK_DELAY_MS);
                  }}
                  onDragStart={(e) => {
                    if (editingIndex != null) {
                      e.preventDefault();
                      return;
                    }
                    // A gesture that began on a transpose/capo cell drives that
                    // cell's wheel, not a row reorder — suppress the native drag.
                    if (dragOriginRef.current) {
                      e.preventDefault();
                      return;
                    }
                    setDragIndex(index);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", String(index));
                  }}
                  onDragOver={(e) => {
                    if (dragging) {
                      e.preventDefault();
                      e.stopPropagation();
                      setOverIndex(index);
                      setOverTrash(false);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    finishDrop(false, index);
                  }}
                  onDragEnd={reset}
                >
                  <td
                    className="cv-song-title"
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      clearClickTimer();
                      startTitleEdit(index);
                    }}
                  >
                    {editingIndex === index ? (
                      <div className="cv-pl-title-edit-container">
                        <input
                          className="cv-pl-title-edit"
                          autoFocus
                          aria-label={t("PlaylistEditTitle")}
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onClick={stopRowClick}
                          onDoubleClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onBlur={handleTitleEditBlur}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              confirmTitleEdit();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              cancelTitleEdit();
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="cv-pl-title-confirm"
                          onClick={confirmTitleEdit}
                          title={t("ConfirmChanges")}
                          aria-label={t("ConfirmChanges")}
                        >
                          ✓
                        </button>
                      </div>
                    ) : (
                      <TitleWithRevisionMark entry={entry}>
                        <TitleCell entry={titleEntry} />
                      </TitleWithRevisionMark>
                    )}
                  </td>
                  {playlistFilter ? (
                    <td className="cv-found-marker" style={markerStyle(found?.found)} title={foundTypeTitle(t, found?.found.type)} />
                  ) : (
                    <>
                      <td
                        className="transposeColumn"
                        ref={wheelOpenHere("transpose") ? setWheelAnchor : undefined}
                        {...wheelCellHandlers(index, "transpose", entry.transpose ?? 0)}
                        onClick={(e) => {
                          stopRowClick(e);
                          // Swallow the click that trails a drag-open so it does
                          // not immediately toggle the freshly-opened wheel shut.
                          if (cellDrag.consumeDragOpenClick()) return;
                          toggleWheel(index, "transpose", entry.transpose ?? 0);
                        }}
                      >
                        <span ref={wheelOpenHere("transpose") ? setWheelSelectionAnchor : undefined}>{transposeLabel(transposeValue)}</span>
                        {transposeValue === 0 ? <img className="cv-pl-select-icon btnImg" src={icon("transpose.svg")} alt={t("Transpose")} /> : null}
                      </td>
                      <td
                        className="capoColumn"
                        ref={wheelOpenHere("capo") ? setWheelAnchor : undefined}
                        {...wheelCellHandlers(index, "capo", entry.capo ?? 0)}
                        onClick={(e) => {
                          stopRowClick(e);
                          if (cellDrag.consumeDragOpenClick()) return;
                          toggleWheel(index, "capo", entry.capo ?? 0);
                        }}
                      >
                        <span ref={wheelOpenHere("capo") ? setWheelSelectionAnchor : undefined}>{capoLabel(capoValue)}</span>
                        <img className="cv-pl-select-icon btnImg" src={icon("capo.svg")} alt={t("Capo")} />
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {playlistFilter && state.playlistSearching && (
          <div className="cv-list-search-overlay" role="status" aria-label={t("CvSearching")}>
            <span className="cv-list-search-spinner" aria-hidden="true" />
          </div>
        )}
      </div>

      <div
        id="trashCan"
        className={`${dragging ? "" : "hidden"}${overTrash ? " droptarget" : ""}`}
        onDragOver={(e) => {
          if (dragging) {
            e.preventDefault();
            setOverTrash(true);
          }
        }}
        onDragEnter={() => {
          if (dragging) setOverTrash(true);
        }}
        onDragLeave={() => setOverTrash(false)}
        onDrop={(e) => {
          e.preventDefault();
          finishDrop(true, null);
        }}
      >
        <img src={icon("trashcan.svg")} alt={t("CvRemoveFromList")} />
      </div>

      {wheel && wheelAnchor && wheelSelectionAnchor && (
        <ValuePicker
          values={wheel.kind === "transpose" ? TRANSPOSE_RANGE : CAPO_RANGE}
          value={pendingValue}
          format={wheel.kind === "transpose" ? transposeOption : (v) => (v >= 0 ? String(v) : "—")}
          valueText={wheel.kind === "capo" ? (v) => (v >= 0 ? String(v) : t("CvNoCapo")) : undefined}
          onChange={(value) => {
            pendingValueRef.current = value;
            setPendingValue(value);
          }}
          onClose={closeWheel}
          anchor={wheelAnchor}
          selectionAnchor={wheelSelectionAnchor}
          initialDrag={wheelDrag ?? undefined}
          ariaLabel={t(wheel.kind === "transpose" ? "Transpose" : "Capo")}
          dark={state.isDark}
        />
      )}
    </>
  );
}
