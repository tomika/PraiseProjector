/**
 * OptionsBar — the two-row control strip at the top of the options panel. It
 * holds the chord-display controls (which drive `displaySettings` → SongView's
 * `setDisplayMode()`, exactly like praiseprojector.ts `displayChanged()`) plus
 * the panel chrome: the close button ends the FIRST row, the more-menu ends the
 * SECOND row, so the two line up at the right edge. (Renamed from ChordOptionsBar
 * since it is no longer only chord options.)
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { isAbcjsLoaded, loadAbcjs } from "../../../chordpro/abcjs-lazy";
import { ChordProAbc, ChordProDocument, getChordSystem } from "../../../chordpro/chordpro_base";
import { analyzeDocumentKeys } from "../../../chordpro/key-analysis";
import { CHORDFORMAT_ROMAN_MASK } from "../../../chordpro/render/chord-visual";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { useClientViewState, useClientViewStore, useOptionsPanelPreferences } from "../controller/ClientViewContext";
import { canUseHighlightLamp, CHORD_MODES, type ChordBoxKind, type DarkMode } from "../controller/ClientViewStore";
import { HighlightOpacityDialog } from "./HighlightOpacityDialog";
import { canSwitchToFullView, MoreMenu, switchToFullView } from "./MoreMenu";
import { TodoBadge } from "../../shared/TodoBadge";
import { todoBadgeKind } from "../../state/syncStatusStore";
import { ZoomPanel } from "./ZoomDialog";
import { icon } from "./assets";
import { useAutoFitScale } from "./useAutoFitScale";
import { useLongPress } from "./useLongPress";

const CHORD_BOX_ICON: Record<ChordBoxKind, string> = {
  "": "am.svg",
  GUITAR: "guitarchord.svg",
  PIANO: "pianochord.svg",
  NO_CHORDS: "nochordbox.svg",
};

const CHORD_BOX_OPTIONS: Array<{ value: ChordBoxKind; label: StringKey }> = [
  { value: "", label: "CvChordsInline" },
  { value: "GUITAR", label: "CvChordsGuitar" },
  { value: "PIANO", label: "CvChordsPiano" },
  { value: "NO_CHORDS", label: "CvChordsNone" },
];

const DARK_ICON: Record<DarkMode, string> = {
  auto: "autolight.svg",
  light: "day.svg",
  dark: "night.svg",
};

export function OptionsBar({ onHome }: { onHome?: () => void }) {
  const { t } = useLocalization();
  const store = useClientViewStore();
  const state = useClientViewState();
  const s = state.displaySettings;
  const { optionsOpen, display } = state;
  const pullDown = useOptionsPanelPreferences().pullDown;
  const syncBadge = todoBadgeKind(state.syncStatus);
  // The pull-down blind's button rows show this bar too.
  const barShown = optionsOpen || state.optionsStrip;
  const { song, system } = display;
  const songWithoutKey = useMemo(() => {
    if (!barShown || !song) return null;
    const document = new ChordProDocument(getChordSystem(system), song);
    return document.system.getKey(document.key) ? null : document;
  }, [barShown, song, system]);
  const hasUnkeyedScore = songWithoutKey?.lines.some((line) => line instanceof ChordProAbc) ?? false;
  const [abcReady, setAbcReady] = useState(isAbcjsLoaded);
  useEffect(() => {
    if (!hasUnkeyedScore || abcReady) return;
    let cancelled = false;
    void loadAbcjs().then(
      () => {
        if (!cancelled) setAbcReady(true);
      },
      () => undefined
    );
    return () => {
      cancelled = true;
    };
  }, [hasUnkeyedScore, abcReady]);
  const inferredKey = useMemo(() => {
    if (!songWithoutKey) return false;
    const document = hasUnkeyedScore && abcReady ? songWithoutKey.expandAbc() : songWithoutKey;
    return analyzeDocumentKeys(document).key !== null;
  }, [songWithoutKey, hasUnkeyedScore, abcReady]);
  const notationLabel = t("ClientViewChordNotation");
  const notationHint = inferredKey ? `${notationLabel}. ${t("ClientViewEstimatedKeyMarker")}` : notationLabel;
  const hotkeyClass = (control: string) => (state.hotkeyActiveControl === control ? " cv-hotkey-active" : "");
  const [chordBoxMenuOpen, setChordBoxMenuOpen] = useState(false);
  // Narrow panel: shrink the bar (both rows by ONE shared factor, so they keep
  // matching) until every chord option fits, instead of letting the row ends —
  // Close and the more-menu — overflow the panel's right edge.
  const optionsBarRef = useRef<HTMLDivElement>(null);
  useAutoFitScale(optionsBarRef, { rowSelector: ".cv-options-row" });
  const chordBoxWrapRef = useRef<HTMLDivElement>(null);
  const lampWrapRef = useRef<HTMLDivElement>(null);
  const zoomWrapRef = useRef<HTMLDivElement>(null);

  // Close the chord-box picker when the user clicks/taps outside its wrapper.
  useEffect(() => {
    if (!chordBoxMenuOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (!chordBoxWrapRef.current?.contains(e.target as Node)) {
        setChordBoxMenuOpen(false);
      }
    };
    const timerId = setTimeout(() => document.addEventListener("pointerdown", onOutside), 0);
    return () => {
      clearTimeout(timerId);
      document.removeEventListener("pointerdown", onOutside);
    };
  }, [chordBoxMenuOpen]);

  // Close the opacity popup when the user clicks/taps outside the lamp wrapper.
  useEffect(() => {
    if (!state.highlightOpacityDialogOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (!lampWrapRef.current?.contains(e.target as Node)) {
        store.closeHighlightOpacityDialog();
      }
    };
    const timerId = setTimeout(() => document.addEventListener("pointerdown", onOutside), 0);
    return () => {
      clearTimeout(timerId);
      document.removeEventListener("pointerdown", onOutside);
    };
  }, [state.highlightOpacityDialogOpen, store]);

  // Close the zoom panel when the user clicks/taps outside the zoom wrapper. With
  // the options panel closed the panel floats over the song instead
  // (FloatingZoomPanel), which owns its own outside-click handling.
  const anchoredZoomOpen = state.zoomDialogOpen && optionsOpen;
  useEffect(() => {
    if (!anchoredZoomOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (!zoomWrapRef.current?.contains(e.target as Node)) {
        store.closeZoomDialog();
      }
    };
    const timerId = setTimeout(() => document.addEventListener("pointerdown", onOutside), 0);
    return () => {
      clearTimeout(timerId);
      document.removeEventListener("pointerdown", onOutside);
    };
  }, [anchoredZoomOpen, store]);

  const lampClickCount = useRef(0);
  const lampLastClick = useRef(0);
  const onLampShortPress = () => {
    const now = Date.now();
    lampClickCount.current = now - lampLastClick.current > 250 ? 1 : lampClickCount.current + 1;
    lampLastClick.current = now;
    if (lampClickCount.current >= 4) {
      lampClickCount.current = 0;
      lampLastClick.current = 0;
      store.toggleHighlightControl();
    } else if (lampClickCount.current === 1) {
      store.toggleHighlight();
    }
  };
  const lampPress = useLongPress(onLampShortPress, () => store.openHighlightOpacityDialog());

  const chordBoxPress = useLongPress(
    () => {
      setChordBoxMenuOpen(false);
      store.cycleChordBox();
    },
    () => setChordBoxMenuOpen(true)
  );

  // Long-press for the zoom (maxText) button: short = toggle, long = settings panel.
  const zoomPress = useLongPress(
    () => store.setDisplaySetting("maxText", !s.maxText),
    () => store.openZoomDialog()
  );

  // Show the lamp button when the user has display control (leader/host) or
  // when following an online session where permission can be requested.
  const showLampButton = canUseHighlightLamp(state);

  const highlightIcon = state.highlightControl ? "hand.svg" : "lamp.svg";
  const highlightTitle = t(state.highlightControl ? "CvHighlightControlOn" : state.highlightOn ? "CvHighlightOn" : "CvHighlightOff");

  return (
    <div className="cv-options-bar" ref={optionsBarRef}>
      <div className="cv-options-row">
        <div ref={chordBoxWrapRef} className={`cv-chordbox-wrap${hotkeyClass("chord-box")}`} data-tutorial-id="client-chord-box">
          <button
            type="button"
            className={`cv-iconbtn${chordBoxMenuOpen ? " cv-toolbtn-on" : ""}`}
            title={t("CvChordBoxHint")}
            aria-haspopup="menu"
            aria-expanded={chordBoxMenuOpen}
            {...chordBoxPress}
          >
            <img className="btnImg" src={icon(CHORD_BOX_ICON[s.chordBoxType])} alt={t("CvChordBox")} />
          </button>
          {chordBoxMenuOpen && (
            <div className="cv-chordbox-menu" role="menu" aria-label={t("CvChordBoxOptions")} onPointerDown={(e) => e.stopPropagation()}>
              {CHORD_BOX_OPTIONS.map((option) => (
                <button
                  key={option.value || "inline"}
                  type="button"
                  role="menuitemradio"
                  aria-checked={s.chordBoxType === option.value}
                  className={`cv-chordbox-option${s.chordBoxType === option.value ? " active" : ""}`}
                  title={t(option.label)}
                  onClick={() => {
                    store.setDisplaySetting("chordBoxType", option.value);
                    setChordBoxMenuOpen(false);
                  }}
                >
                  <img className="btnImg" src={icon(CHORD_BOX_ICON[option.value])} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>

        <select
          data-tutorial-id="client-chord-mode"
          className={`cv-select${hotkeyClass("chord-mode")}`}
          title={notationHint}
          aria-label={notationHint}
          value={s.chordMode}
          onChange={(e) => {
            const mode = CHORD_MODES[e.currentTarget.selectedIndex];
            if (mode) store.setDisplaySetting("chordMode", mode.value);
          }}
        >
          {CHORD_MODES.map((mode) => (
            <option key={mode.value} value={mode.value}>
              {inferredKey && (mode.value & CHORDFORMAT_ROMAN_MASK) !== 0 ? `${mode.label}*` : mode.label}
            </option>
          ))}
        </select>

        <label
          className={`cv-opt cv-secdup-opt${hotkeyClass("no-sec-chord-dup")}`}
          title={t("CvNoSectionChordRepeat")}
          data-tutorial-id="client-section-chord-repeat"
        >
          <input type="checkbox" checked={s.noSecChordDup} onChange={(e) => store.setDisplaySetting("noSecChordDup", e.target.checked)} />
          {/* "V1 Am / V2 Am(struck)" — sits side-by-side on wide screens, stacks on
            narrow ones (see .cv-secdup), exactly like the original. */}
          <span className="cv-secdup">
            <span>V1&nbsp;Am</span>
            <span>
              V2&nbsp;<s>Am</s>
            </span>
          </span>
        </label>

        <label className={`cv-opt${hotkeyClass("subscript")}`} title={t("CvSubscriptModifiers")} data-tutorial-id="client-subscript">
          <input type="checkbox" checked={s.subscript} onChange={(e) => store.setDisplaySetting("subscript", e.target.checked)} />
          <span>
            A<sup>m7</sup>
          </span>
        </label>

        <label className={`cv-opt${hotkeyClass("auto-tone")}`} title={t("ClientViewChordSpellingForKey")} data-tutorial-id="client-auto-tone">
          <input type="checkbox" checked={s.autoTone} onChange={(e) => store.setDisplaySetting("autoTone", e.target.checked)} />
          <span>Ab</span>
        </label>

        {/* Close ends the first row (lines up with the more-menu below it). The
            pull-down blind rolls up by its grip, so there the switch to full view
            (About where there is none) takes its place and leaves the more-menu. */}
        {!pullDown ? (
          <button type="button" id="closeOptions" className="cv-iconbtn" title={t("Close")} onClick={() => store.toggleOptions(false)}>
            <img className="btnImg cv-opt-icon" src={icon("close-up.svg")} alt={t("Close")} />
          </button>
        ) : canSwitchToFullView(state, onHome) ? (
          <button
            type="button"
            className="cv-iconbtn cv-row-end-btn"
            data-tutorial-id="client-options-full-view"
            title={t("CvSwitchUi")}
            onClick={() => switchToFullView(store, onHome)}
          >
            <img className="btnImg cv-opt-icon" src={icon("full-ui.svg")} alt={t("CvSwitchUi")} />
            {syncBadge && <TodoBadge kind={syncBadge} label={t("CvActionNeeded")} />}
          </button>
        ) : (
          <button
            type="button"
            className="cv-iconbtn cv-row-end-btn"
            data-tutorial-id="client-options-about"
            title={t("CvAbout")}
            onClick={() => store.openAbout()}
          >
            <img className="btnImg cv-opt-icon" src={icon("about.svg")} alt={t("CvAbout")} />
          </button>
        )}
      </div>

      <div className="cv-options-row">
        {showLampButton && (
          <div ref={lampWrapRef} className={`cv-lamp-wrap${hotkeyClass("highlight")}`} data-tutorial-id="client-highlight">
            <button type="button" className="cv-iconbtn" title={highlightTitle} {...lampPress}>
              {state.highlightPending ? (
                <img className="cv-opt-icon cv-toggle-icon cv-highlight-loader" src={icon("gear.svg")} alt={t("CvWaitingForPermission")} />
              ) : (
                <img
                  className={`btnImg cv-opt-icon cv-toggle-icon ${state.highlightOn ? "cv-color-icon" : "cv-mono-icon"}`}
                  src={icon(highlightIcon)}
                  alt={t("CvHighlight")}
                />
              )}
            </button>
            {state.highlightOpacityDialogOpen && <HighlightOpacityDialog />}
          </div>
        )}

        <label className={`cv-opt${hotkeyClass("bb")}`} title={t("CvNoteNamesHint")} data-tutorial-id="client-b-flat">
          <input type="checkbox" checked={s.bb} onChange={(e) => store.setDisplaySetting("bb", e.target.checked)} />
          <span>Bb</span>
        </label>

        <label className={`cv-opt${hotkeyClass("simplified")}`} title={t("CvSimplifyChords")} data-tutorial-id="client-simplified">
          <input type="checkbox" checked={s.simplified} onChange={(e) => store.setDisplaySetting("simplified", e.target.checked)} />
          <span>
            A
            <sup>
              m<s>7#5</s>
            </sup>
          </span>
        </label>

        {/* Zoom (maxText): short press toggles; long press / right-click opens the
            inline settings panel below. Use a button (like highlight) so pointer
            handling is consistent across click/tap devices. */}
        <div ref={zoomWrapRef} className="cv-zoom-wrap" data-tutorial-id="client-zoom">
          <button
            type="button"
            className={`cv-iconbtn cv-zoom-btn${s.maxText ? " cv-zoom-btn-on" : ""}${hotkeyClass("max-text")}`}
            title={t("CvMaxTextHint")}
            aria-pressed={s.maxText}
            {...zoomPress}
          >
            <img className="btnImg cv-opt-icon cv-toggle-icon" src={icon("zoom.svg")} alt={t("CvZoom")} />
          </button>
          {anchoredZoomOpen && <ZoomPanel />}
        </div>

        <button
          type="button"
          data-tutorial-id="client-theme"
          className={`cv-iconbtn${hotkeyClass("theme")}`}
          title={t("CvDarkModeHint")}
          onClick={() => store.cycleDarkMode()}
        >
          <img className="btnImg cv-opt-icon" src={icon(DARK_ICON[state.themeSetting])} alt={t("CvDarkMode")} />
        </button>

        {/* Leader-mode switch (legacy chkAdmin): only offered where the backend
            grants the right to lead. On = this client controls/edits; off = plain
            follower. Sits to the left of the more-menu. */}
        {state.capabilities.leaderModeAvailable && (
          <button
            type="button"
            data-tutorial-id="client-leader-mode"
            className={`cv-iconbtn cv-leaderbtn${state.leaderMode ? " cv-toolbtn-on" : ""}`}
            title={t(state.leaderMode ? "LeaderModeOnHint" : "LeaderModeOffHint")}
            aria-pressed={state.leaderMode}
            onClick={() => store.toggleLeaderMode()}
          >
            <img className="btnImg cv-opt-icon cv-toggle-icon" src={icon("leader.svg")} alt={t("LeaderMode")} />
          </button>
        )}

        {/* More-menu ends the second row, directly under the close button. */}
        <MoreMenu onHome={onHome} />
      </div>
    </div>
  );
}
