/**
 * ClientView — root composition of the client view, mirroring the legacy
 * index.html layout (#mainView.split → options overlay + main table).
 *
 * Presentational only: it reads reactive state and composes the panels. All
 * behaviour lives in the controller; all data behind the ClientApi.
 *
 * `onHome` is supplied when the view is embedded in the desktop app so the
 * upper-left home button can switch back to the main UI.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { useClientViewState, useClientViewStore, useOptionsPanelPreferences } from "../controller/ClientViewContext";
import { activeZoomFontSize, canUseSessions, CHORD_MODES } from "../controller/ClientViewStore";
import { AboutDialog } from "./AboutDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { ChordTransitionDialog } from "./ChordTransitionDialog";
import { TextConfirmDialog } from "./TextConfirmDialog";
import { InstructionsEditorDialog } from "./InstructionsEditorDialog";
import { LoginDialog } from "./LoginDialog";
import { MainToolbar } from "./MainToolbar";
import { OptionsOverlay } from "./OptionsOverlay";
import { SessionsDialog } from "./SessionsDialog";
import { SettingsProfilesDialogCv } from "./SettingsProfilesDialogCv";
import { SettingsProfilesSyncNotices } from "./SettingsProfilesSyncNotices";
import { SongView, type SongViewHandle } from "./SongView";
import { StartupScanIndicator } from "./StartupScanIndicator";
import { PullRefreshSpinner } from "../../shared/PullRefreshSpinner";
import { usePullToRefresh } from "../../shared/usePullToRefresh";
import { UNIFORM_BUTTON_BORDERS } from "./uiConfig";
import { FloatingZoomPanel } from "./ZoomDialog";
import { useClientViewHardwareTarget } from "../input/useClientViewHardwareTarget";
import { TutorialHost } from "../../tutorial/TutorialHost";
import { registerTutorialDetailSurfaceOpener } from "../../tutorial/tutorialDetailSurfaces";
import { isClientSplitLayout } from "../../tutorial/tutorialDefinitionHelpers";
import type { TutorialCommand, TutorialDetailSurface } from "../../tutorial/tutorialTypes";
import { catalogFamily } from "../../../common/hardware-action-catalog";
import { useLocalization } from "../../localization/LocalizationContext";
import { SavePlaylistDialog } from "./SavePlaylistDialog";
import { useMessageUi } from "./message/useMessageUi";

/** How long (ms) after the window's last resize event the layout animates again. */
const RESIZE_QUIET_MS = 150;

export function ClientView({ onHome }: { onHome?: () => void }) {
  const state = useClientViewState();
  const store = useClientViewStore();
  const message = useMessageUi();
  const stopTransitionPlayback = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      stopTransitionPlayback.current?.();
      stopTransitionPlayback.current = null;
    },
    [state.display.songId]
  );
  // The toolbar Prev/Next buttons drive the same animated page-turn as a swipe,
  // which lives in SongView — reached here through an imperative handle.
  const songViewRef = useRef<SongViewHandle>(null);
  // While a message stands in the song's place, the one who leads steps through its parts instead.
  const { projected } = message;
  const messageUi = projected && message.ui;
  const messageShown = !!messageUi && !projected.songShown;
  // Nothing for a viewer: the song under the message would change unseen
  const messageSteps = messageShown
    ? { previous: projected.leads && projected.part > 0, next: projected.leads && projected.part < projected.parts - 1 }
    : null;
  const navigate = (next: boolean) => {
    if (!messageSteps) songViewRef.current?.navigate(next);
    else if (next ? messageSteps.next : messageSteps.previous) projected?.send({ op: "step", by: next ? 1 : -1 });
  };
  const latestNavigate = useRef(navigate);
  useLayoutEffect(() => {
    latestNavigate.current = navigate;
  });
  const navigateSong = useCallback((next: boolean) => latestNavigate.current(next), []);
  const feedback = useClientViewHardwareTarget(store, navigateSong);
  const { t } = useLocalization();
  const feedbackValues: Record<string, unknown> = {
    "chord-mode": t(
      (
        {
          "": "HardwareChordModeInline",
          GUITAR: "HardwareChordModeGuitar",
          PIANO: "HardwareChordModePiano",
          NO_CHORDS: "HardwareChordModeHidden",
        } as const
      )[state.displaySettings.chordBoxType]
    ),
    "chord-diagram": t(
      (
        {
          "": "HardwareChordModeInline",
          GUITAR: "HardwareChordModeGuitar",
          PIANO: "HardwareChordModePiano",
          NO_CHORDS: "HardwareChordModeHidden",
        } as const
      )[state.displaySettings.chordBoxType]
    ),
    "chord-visibility": t(
      (
        {
          "": "HardwareChordModeInline",
          GUITAR: "HardwareChordModeGuitar",
          PIANO: "HardwareChordModePiano",
          NO_CHORDS: "HardwareChordModeHidden",
        } as const
      )[state.displaySettings.chordBoxType]
    ),
    simplified: state.displaySettings.simplified,
    "omit-repeated-chords": state.displaySettings.noSecChordDup,
    superscript: state.displaySettings.subscript,
    "minor-notation": CHORD_MODES.find((mode) => mode.value === state.displaySettings.chordMode)?.label,
    "note-names": t(state.displaySettings.bb ? "HardwareNoteNamesEnglish" : "HardwareNoteNamesGerman"),
    "auto-tone": state.displaySettings.autoTone,
    transpose: state.transpose,
    capo: state.capo,
    "capo-apply": state.capo,
    "capo-use": state.displaySettings.useCapo,
    zoom: state.displaySettings.maxText,
    "zoom-mode": state.displaySettings.maxText
      ? t(
          ({ FIT_PAGE: "HardwareZoomFitPage", FIT_WIDTH: "HardwareZoomFitWidth", MANUAL: "HardwareZoomManual" } as const)[
            state.displaySettings.zoomSizingMode
          ]
        )
      : false,
    "zoom-font": activeZoomFontSize(state.displaySettings, state.songViewContext),
    instructions: state.showInstructions,
  };
  const feedbackValue = feedback ? (feedback.value ?? feedbackValues[feedback.command.action]) : null;
  // A playlist add/remove reports whether the song is in the playlist now.
  const feedbackText =
    typeof feedbackValue !== "boolean"
      ? String(feedbackValue)
      : feedback?.command.action === "preselected-song"
        ? t(feedbackValue ? "HardwarePreselectedAdded" : "HardwarePreselectedRemoved")
        : t(feedbackValue ? "HardwareOpOn" : "HardwareOpOff");
  const prepareClientTutorial = useCallback(() => {
    const previousOptionsOpen = state.optionsOpen;
    const previousListViewState = {
      listMode: state.listMode,
      navigationMode: state.navigationMode,
      leaderFilterText: state.leaderFilterText,
      selectedLeaderId: state.selectedLeaderId,
      selectedPlaylistLabel: state.selectedPlaylistLabel,
    };
    const previousZoomOpen = state.zoomDialogOpen;
    store.closeAbout();
    store.closeMessageDialog();
    store.closeInstructionsEditor();
    store.closeLoginDialog();
    store.closeSessionsDialog();
    store.closeZoomDialog();
    // The split layout shows the options panel beside the song: keep it as it is.
    if (!isClientSplitLayout()) store.toggleOptions(false);
    return () => {
      store.restoreListViewState(previousListViewState);
      store.toggleOptions(previousOptionsOpen);
      if (previousZoomOpen) store.openZoomDialog();
      else store.closeZoomDialog();
    };
  }, [
    state.leaderFilterText,
    state.listMode,
    state.navigationMode,
    state.optionsOpen,
    state.selectedLeaderId,
    state.selectedPlaylistLabel,
    state.zoomDialogOpen,
    store,
  ]);
  const handleTutorialCommand = useCallback(
    (command: TutorialCommand) => {
      if (command !== "switch-full") return;
      if (onHome) {
        store.syncHostSelectionToFullView();
        onHome();
      } else {
        store.openFullEditor();
      }
    },
    [onHome, store]
  );
  // Detail surfaces the tutorial (and the MCP spotlight) opens to point at their
  // controls. showSessionsDialog() is used instead of openSessionsDialog() on
  // purpose: the Sessions menu item stops following first, but explaining the
  // dialog must never end a followed session. Without sessions support nothing
  // opens, and the tutorial skips the then-missing targets. The returned cleanup
  // closes the dialog again when the tour leaves the step's details.
  useEffect(
    () =>
      registerTutorialDetailSurfaceOpener("client", (surface: TutorialDetailSurface) => {
        if (surface === "sessions" && canUseSessions(store.getSnapshot())) {
          store.showSessionsDialog();
          return () => store.closeSessionsDialog();
        }
      }),
    [store]
  );
  // Pull-down-from-the-toolbar refresh: a released pull just reloads the page
  // (database synchronization is a full-view-only concern now — see ClientViewStore
  // pullRefresh). A single level, so no escalation.
  const pull = usePullToRefresh({ maxLevel: store.maxPullLevel(), onRelease: (level) => store.pullRefresh(level) });

  // The bordered/flat button look is a single build-time switch (see uiConfig).
  const bordered = UNIFORM_BUTTON_BORDERS ? " cv-bordered" : "";
  // The pull-down blind's button rows may move the song down instead of covering its
  // top: slid as it is (no re-layout) or laid out again in the smaller area.
  const optionsPanel = useOptionsPanelPreferences();
  const stripPush =
    state.optionsStrip && optionsPanel.stripPlacement !== "cover"
      ? optionsPanel.stripPlacement === "shift"
        ? " cv-strip-shift"
        : " cv-strip-push"
      : "";
  // Only the background: the panel's text and buttons stay solid (see #options.overlay).
  const panelOpacity = {
    "--cv-options-bar-opacity": `${optionsPanel.barOpacity}%`,
    "--cv-options-panel-opacity": `${optionsPanel.panelOpacity}%`,
    "--cv-grip-idle-opacity": `${optionsPanel.gripOpacity}%`,
    "--cv-grip-active-opacity": `${optionsPanel.gripActiveOpacity}%`,
  } as CSSProperties;

  // While the window is being resized nothing animates: the panel, its grip and
  // the song area follow the window at once instead of sliding after it (the
  // transitions are for opening, closing and dragging the panel). An attribute,
  // not a class: React rewrites className whenever the layout state changes.
  const mainViewRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const view = mainViewRef.current;
    if (!view) return;
    let quiet = 0;
    const onResize = () => {
      view.setAttribute("data-resizing", "");
      window.clearTimeout(quiet);
      quiet = window.setTimeout(() => view.removeAttribute("data-resizing"), RESIZE_QUIET_MS);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.clearTimeout(quiet);
      view.removeAttribute("data-resizing");
    };
  }, []);

  return (
    <div
      ref={mainViewRef}
      id="mainView"
      aria-busy={!state.ready}
      className={`split${state.optionsOpen ? " options-open" : ""}${state.isDark ? " dark" : ""}${bordered}${stripPush}`}
      style={panelOpacity}
    >
      <TutorialHost view="client" onBeforeStart={prepareClientTutorial} onCommand={handleTutorialCommand} />
      {feedback && (
        <div className="cv-hardware-feedback" role="status">
          {t(catalogFamily("client-view", feedback.command.action)!.labelKey as never)}: {feedbackText}
        </div>
      )}
      <OptionsOverlay onHome={onHome} />
      <div className="mainTable">
        <MainToolbar pullRef={pull.containerRef} onPrev={() => navigateSong(false)} onNext={() => navigateSong(true)} messageSteps={messageSteps} />
        <PullRefreshSpinner phase={pull.phase} offset={pull.offset} progress={pull.progress} level={pull.level} />
        <div className="cv-song-area" data-message={messageShown || undefined}>
          {messageUi && <messageUi.MessageBar projected={projected} />}
          {/* Stays laid out under the message, so that it is there at once when it comes back. */}
          <SongView ref={songViewRef} display={state.display} settings={state.displaySettings} dark={state.isDark} />
          {messageShown && <messageUi.MessageView projected={projected} />}
        </div>
        {/* Here, not beside the zoom panel: minimized, it is a button in the song view's corner (the modal is in the top layer). */}
        {state.transitionDialog && (
          <ChordTransitionDialog
            key={JSON.stringify(state.transitionDialog.pair)}
            dialog={state.transitionDialog}
            stopPlayback={stopTransitionPlayback}
          />
        )}
      </div>
      <FloatingZoomPanel />
      {state.loginDialogOpen && state.capabilities.canLogin && <LoginDialog />}
      {state.sessionsDialogOpen && canUseSessions(state) && <SessionsDialog />}
      {state.instructionsEditorOpen && <InstructionsEditorDialog />}
      {state.aboutOpen && <AboutDialog />}
      {state.settingsProfilesOpen && <SettingsProfilesDialogCv onHome={onHome} />}
      {state.saveDialog && <SavePlaylistDialog />}
      {message.ui && message.dialog && <message.ui.MessageDialog />}
      <SettingsProfilesSyncNotices />
      {state.confirmAnim && <ConfirmDialog />}
      {state.confirmText && <TextConfirmDialog />}
      {state.startupSessionScan && <StartupScanIndicator address={state.startupSessionScan.address} />}
    </div>
  );
}
