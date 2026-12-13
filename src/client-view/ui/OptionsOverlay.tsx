/**
 * OptionsOverlay — the slide-in panel (#options.overlay) holding the chord
 * options, search bar and song list. Visibility is driven by the controller's
 * `optionsOpen` flag (legacy openOptions/closeOptions). The close button and
 * picking a song both return to the song view.
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { installPinchZoomHandler } from "../../../common/utils";
import { useClientViewState, useClientViewStore, useOptionsPanelPreferences } from "../controller/ClientViewContext";
import { clientViewTodoBadge, isAppWatching, isFollowerView, isViewingRemoteDisplay, type OptionsStage } from "../controller/ClientViewStore";
import { TodoBadge } from "../../shared/TodoBadge";
import {
  BLIND_GRIP_HEIGHT,
  BLIND_TAP_SLOP,
  dragHeight,
  settleOptionsBlind,
  WIDE_TOOLBAR_WIDTH,
  showsSidePane,
  type BlindHeights,
} from "./optionsBlind";
import { shouldUsePagingLayout } from "../../utils/viewLayout";
import { icon } from "./assets";
import { LeaderPlaylistPicker } from "./LeaderPlaylistPicker";
import { canSwitchToFullView } from "./MoreMenu";
import { OptionsBar } from "./OptionsBar";
import { PlaylistEditor } from "./PlaylistEditor";
import { ReadonlyPlaylist } from "./ReadonlyPlaylist";
import { SearchBar } from "./SearchBar";
import { SongList } from "./SongList";
import { useLocalization } from "../../localization/LocalizationContext";
import {
  CLIENT_VIEW_LIST_ROW_FONT_SIZE_DEFAULT as LIST_ROW_FONT_SIZE_DEFAULT,
  clampClientViewListRowFontSize as clampListRowFontSize,
  readClientViewListRowFontSize,
  writeClientViewListRowFontSize,
} from "../../shared/listRowFontSize";

export function OptionsOverlay({ onHome }: { onHome?: () => void }) {
  const store = useClientViewStore();
  const { t } = useLocalization();
  const state = useClientViewState();
  const contentRef = useRef<HTMLDivElement>(null);
  const pinchBaselineRowFontSize = useRef(LIST_ROW_FONT_SIZE_DEFAULT);

  // Follower (Client mode, no control): no song browser — only the chord options
  // above and a single netdisplay button (legacy setLeader(false)).
  const follower = isFollowerView(state);
  // App mode while watching a session is view-only until the PPD host grants
  // display control. A granted leader uses the normal editable browser below.
  const appWatching = isAppWatching(state);
  const viewer = isViewingRemoteDisplay(state);
  const canEdit = state.capabilities.canEditWorkingPlaylist;
  const editingPlaylist = canEdit && state.listMode === "playlist";
  const leaderLists = canEdit && state.listMode === "leaderlists";

  useEffect(() => {
    if (!state.optionsOpen || !state.hotkeySongId) return;
    const frame = requestAnimationFrame(() => contentRef.current?.querySelector("#list tr.cv-hotkey-row")?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [state.hotkeySongId, state.hotkeyRowIndex, state.listMode, state.optionsOpen]);

  // Keep the active row visible in every list implementation (working playlist,
  // database, filtered database, archive and the read-only followed playlist).
  // Run once after the DOM update and once after the portrait overlay's opening
  // transition; the latter matters when its scroll viewport starts at height 0.
  useEffect(() => {
    if (!state.optionsOpen || state.hotkeySongId) return;
    let innerFrame = 0;
    const scrollSelected = () => {
      const content = contentRef.current;
      const list = content?.querySelector<HTMLElement>("#list");
      const selected = list?.querySelector<HTMLElement>("tr.selected");
      if (!list || !selected) return;

      selected.scrollIntoView({ block: "nearest" });
    };
    const frame = requestAnimationFrame(() => {
      innerFrame = requestAnimationFrame(scrollSelected);
    });
    const afterOpen = window.setTimeout(scrollSelected, 520);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(innerFrame);
      window.clearTimeout(afterOpen);
    };
  }, [
    appWatching,
    state.display.songId,
    state.display.playlistIndex,
    state.archiveIndex,
    state.hotkeySongId,
    state.leaderFilterText,
    state.leaderProfiles,
    state.listMode,
    state.lockedToSession,
    state.navigationMode,
    state.optionsOpen,
    state.playlist,
    state.playlistFilterText,
    state.playlistSearchResults,
    state.searchResults,
    state.searchText,
    state.songs,
  ]);

  useEffect(() => {
    const content = contentRef.current;
    const mainView = content?.closest<HTMLElement>("#mainView");
    if (!content || !mainView) return;

    // From pp-settings, again on every change (a settings profile switch, another window).
    const applyStored = () => mainView.style.setProperty("--cv-list-row-font-size", `${readClientViewListRowFontSize()}px`);
    applyStored();
    window.addEventListener("pp-settings-changed", applyStored);

    let cleanupPinch: (() => void) | undefined;
    let raf = 0;
    const readCurrentRowFontSize = () => {
      const styles = window.getComputedStyle(mainView);
      const list = content.querySelector<HTMLElement>("#list");
      const raw = styles.getPropertyValue("--cv-list-row-font-size") || (list ? window.getComputedStyle(list).fontSize : "");
      const parsed = Number.parseFloat(raw);
      return Number.isFinite(parsed) ? clampListRowFontSize(parsed) : LIST_ROW_FONT_SIZE_DEFAULT;
    };
    const install = () => {
      cleanupPinch?.();
      cleanupPinch = undefined;
      const list = content.querySelector<HTMLElement>("#list");
      if (!list) return;
      const pixelsPerStep = Math.max(20, Math.min(window.innerWidth, window.innerHeight) / 20);
      const cleanupTouch = installPinchZoomHandler(
        list,
        (steps, gestureStart) => {
          if (gestureStart) {
            pinchBaselineRowFontSize.current = readCurrentRowFontSize();
            return;
          }
          const next = Math.round(clampListRowFontSize(pinchBaselineRowFontSize.current + steps));
          mainView.style.setProperty("--cv-list-row-font-size", `${next}px`);
          writeClientViewListRowFontSize(next);
        },
        pixelsPerStep
      );
      // Ctrl+wheel mirrors the pinch gesture for desktop/mouse users (one row-size
      // step per notch, same clamp/persist path as the touch pinch above).
      const onWheel = (ev: WheelEvent) => {
        if (!ev.ctrlKey) return;
        ev.preventDefault();
        const current = readCurrentRowFontSize();
        const next = clampListRowFontSize(current + (ev.deltaY > 0 ? -1 : 1));
        if (next !== current) {
          mainView.style.setProperty("--cv-list-row-font-size", `${next}px`);
          writeClientViewListRowFontSize(next);
        }
      };
      list.addEventListener("wheel", onWheel, { passive: false });
      cleanupPinch = () => {
        cleanupTouch();
        list.removeEventListener("wheel", onWheel);
      };
    };
    const scheduleInstall = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(install);
    };
    scheduleInstall();
    const observer = new MutationObserver(scheduleInstall);
    observer.observe(content, { childList: true, subtree: true });
    return () => {
      window.removeEventListener("pp-settings-changed", applyStored);
      observer.disconnect();
      cancelAnimationFrame(raf);
      cleanupPinch?.();
    };
  }, []);

  const overlayRef = useRef<HTMLDivElement>(null);
  const blind = useOptionsBlind(overlayRef, contentRef, onHome);

  return (
    <>
      <div ref={overlayRef} id="options" className={`overlay${state.optionsOpen ? " open" : ""}${blind.className}`} data-list-mode={state.listMode}>
        <div ref={contentRef} className="overlay-content">
          <div className="options">
            {/* OptionsBar holds the chord controls plus the panel chrome: close ends
              its first row, the more-menu ends its second row. */}
            <div className="cv-options-header">
              <OptionsBar onHome={onHome} />
            </div>
            {!viewer && <SearchBar />}
          </div>
          {follower ? (
            <div className="cv-netdisplay-wrap">
              <button type="button" className="cv-netdisplay-btn" title={t("CvOpenNetDisplay")} onClick={() => store.openNetDisplay()}>
                <img className="cv-netdisplay-icon" src={icon("netdisplay.png")} alt="" />
                <span>{t("NetDisplay")}</span>
              </button>
            </div>
          ) : viewer && appWatching && !state.lockedToSession ? (
            <div className="cv-following-options">
              <ReadonlyPlaylist />
            </div>
          ) : viewer ? null : editingPlaylist ? (
            <PlaylistEditor />
          ) : leaderLists ? (
            <LeaderPlaylistPicker />
          ) : (
            <SongList />
          )}
        </div>
        {blind.enabled && (
          <button
            type="button"
            className="cv-blind-grip"
            data-tutorial-id="client-options-grip"
            title={t("CvOptionsGrip")}
            aria-label={t("CvOptionsGrip")}
            aria-expanded={blind.stage !== "closed"}
            {...blind.gripHandlers}
          >
            {blind.stage === "closed" && blind.badge && <TodoBadge kind={blind.badge} label={t("CvActionNeeded")} />}
          </button>
        )}
      </div>
    </>
  );
}

/**
 * The options panel as a pull-down blind (setting `clientViewOptionsPullDown`).
 * It hangs from the toolbar's top (setting `clientViewOptionsGripOverToolbar`) or
 * from the song area's top edge, measured into CSS variables on #mainView; its grip
 * sits under its bottom edge, flipped inside it once the whole panel is down. The
 * grip follows the finger and settles by {@link settleOptionsBlind};
 * a tap (or a keyboard click) advances closed → button rows → whole panel → closed.
 */
function useOptionsBlind(overlayRef: RefObject<HTMLDivElement>, contentRef: RefObject<HTMLDivElement>, onHome?: () => void) {
  const store = useClientViewStore();
  const state = useClientViewState();
  const { pullDown: enabled, gripOverToolbar } = useOptionsPanelPreferences();
  const stage: OptionsStage = state.optionsOpen ? "full" : state.optionsStrip ? "strip" : "closed";
  const drag = useRef<{
    pointerId: number;
    startY: number;
    from: OptionsStage;
    heights: BlindHeights;
    /** The wide layout, where the whole panel is the side pane on the right half. */
    wide: boolean;
    moved: boolean;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  // The button rows' own popups (more menu, chord-box picker) may only reach out of
  // the strip once it has rolled down; while it moves, its content is clipped.
  const [settled, setSettled] = useState(false);
  const [settledStage, setSettledStage] = useState(stage);
  if (settledStage !== stage) {
    setSettledStage(stage);
    setSettled(false);
  }

  // The blind turned off: no strip without it.
  useEffect(() => {
    if (!enabled && state.optionsStrip) store.setOptionsStage("closed");
  }, [enabled, state.optionsStrip, store]);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!enabled || stage !== "strip" || !overlay) return;
    const settle = () => setSettled(true);
    const onEnd = (event: TransitionEvent) => {
      if (event.target === overlay && event.propertyName === "height") settle();
    };
    overlay.addEventListener("transitionend", onEnd);
    const fallback = window.setTimeout(settle, 600);
    return () => {
      overlay.removeEventListener("transitionend", onEnd);
      window.clearTimeout(fallback);
    };
  }, [enabled, overlayRef, stage]);

  // How tall the button rows are: the strip's height and where the panel's
  // background turns from the rows' opacity to the rest's (also without the blind).
  useEffect(() => {
    const mainView = overlayRef.current?.closest<HTMLElement>("#mainView");
    const header = contentRef.current?.querySelector<HTMLElement>(".cv-options-header");
    if (!mainView || !header) return;
    const measure = () => mainView.style.setProperty("--cv-strip-height", `${header.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => {
      observer.disconnect();
      mainView.style.removeProperty("--cv-strip-height");
    };
  }, [contentRef, overlayRef]);

  // Where the blind hangs: from the top of the toolbar (covering it) or from the
  // song area's top edge (below the horizontal toolbar, left of the vertical one).
  useEffect(() => {
    const overlay = overlayRef.current;
    const mainView = overlay?.closest<HTMLElement>("#mainView");
    const table = mainView?.querySelector<HTMLElement>(".mainTable");
    const toolbar = mainView?.querySelector<HTMLElement>("#mainToolbar");
    const header = contentRef.current?.querySelector<HTMLElement>(".cv-options-header");
    if (!enabled || !mainView || !table || !toolbar || !header) return;
    const measure = () => {
      const area = table.getBoundingClientRect();
      const bar = toolbar.getBoundingClientRect();
      let songTop: number, top: number, left: number, width: number;
      if (!shouldUsePagingLayout(window.innerWidth, window.innerHeight)) {
        // Wide layout: the blind rolls up into the closed layout (song over the whole
        // view, toolbar column on the right), even while the side pane still shapes
        // the page, so pushing the side pane back into button rows never measures it.
        const view = mainView.getBoundingClientRect();
        songTop = top = view.top;
        left = view.left;
        width = view.width - (gripOverToolbar ? 0 : WIDE_TOOLBAR_WIDTH);
      } else {
        songTop = bar.bottom;
        top = gripOverToolbar ? area.top : songTop;
        left = area.left;
        width = area.width;
      }
      mainView.style.setProperty("--cv-blind-top", `${Math.round(top)}px`);
      mainView.style.setProperty("--cv-blind-left", `${Math.round(left)}px`);
      mainView.style.setProperty("--cv-blind-width", `${Math.round(width)}px`);
      // How far the button rows reach into the song, which they may push down instead.
      mainView.style.setProperty("--cv-strip-push", `${Math.max(0, Math.round(top + header.offsetHeight - songTop))}px`);
      mainView.style.setProperty("--cv-blind-grip", `${BLIND_GRIP_HEIGHT}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    observer.observe(toolbar);
    observer.observe(header);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      for (const name of ["--cv-blind-top", "--cv-blind-left", "--cv-blind-width", "--cv-strip-push", "--cv-blind-grip"])
        mainView.style.removeProperty(name);
    };
  }, [contentRef, enabled, gripOverToolbar, overlayRef]);

  // The released blind takes its stage's height from CSS again, after the render
  // that set that stage: removing the dragged height earlier would let it jump.
  useLayoutEffect(() => {
    if (!dragging) overlayRef.current?.style.removeProperty("height");
  }, [dragging, overlayRef, stage]);

  const heights = (): BlindHeights => {
    const overlay = overlayRef.current;
    const header = contentRef.current?.querySelector<HTMLElement>(".cv-options-header");
    const top = overlay ? overlay.getBoundingClientRect().top : 0;
    // The whole panel reaches the bottom of the screen; its grip flips inside it.
    const full = Math.max(0, window.innerHeight - top);
    return { strip: Math.min(full, header?.offsetHeight ?? 0), full };
  };

  const finish = (event: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (cancelled) return;
    if (!current.moved) {
      store.advanceOptionsStage();
      return;
    }
    const height = dragHeight(current.from, event.clientY - current.startY, current.heights);
    store.setOptionsStage(settleOptionsBlind(current.from, height, current.heights));
  };

  const gripHandlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        from: stage,
        heights: heights(),
        wide: !shouldUsePagingLayout(window.innerWidth, window.innerHeight),
        moved: false,
      };
      setDragging(true);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => {
      const current = drag.current;
      const overlay = overlayRef.current;
      if (!current || current.pointerId !== event.pointerId || !overlay) return;
      const dy = event.clientY - current.startY;
      if (!current.moved && Math.abs(dy) < BLIND_TAP_SLOP) return;
      current.moved = true;
      const height = dragHeight(current.from, dy, current.heights);
      overlay.style.height = `${height}px`;
      // Wide layout: below the button rows the layout turns into the side pane (the
      // real one: song on the left half, toolbar on top of it) and the panel follows
      // the finger down on the right; back up at the rows it turns back. The release
      // still settles from where the drag started.
      if (!current.wide) return;
      const showing = store.getSnapshot().optionsOpen;
      const sidePane = showsSidePane(height, current.heights, showing);
      if (sidePane !== showing) store.setOptionsStage(sidePane ? "full" : "strip");
    },
    onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => finish(event, false),
    onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => finish(event, true),
    // Pointer taps are handled on release; a click without a pointer (keyboard,
    // the tutorial's preparation) advances the blind here.
    onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (event.detail === 0) store.advanceOptionsStage();
    },
  };

  const className = !enabled
    ? ""
    : ` cv-blind${stage === "strip" ? " strip" : ""}${stage === "strip" && settled && !dragging ? " cv-blind-settled" : ""}${dragging ? " cv-blind-dragging" : ""}`;
  return { enabled, stage, className, gripHandlers, badge: clientViewTodoBadge(state, canSwitchToFullView(state, onHome)) };
}
