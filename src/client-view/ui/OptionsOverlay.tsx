/**
 * OptionsOverlay — the slide-in panel (#options.overlay) holding the chord
 * options, search bar and song list. Visibility is driven by the controller's
 * `optionsOpen` flag (legacy openOptions/closeOptions). The close button and
 * picking a song both return to the song view.
 */

import { useEffect, useRef } from "react";
import { installPinchZoomHandler } from "../../../common/utils";
import { useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { isAppWatching, isFollowerView, isViewingRemoteDisplay } from "../controller/ClientViewStore";
import { icon } from "./assets";
import { LeaderPlaylistPicker } from "./LeaderPlaylistPicker";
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

  return (
    <div id="options" className={`overlay${state.optionsOpen ? " open" : ""}`} data-list-mode={state.listMode}>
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
    </div>
  );
}
