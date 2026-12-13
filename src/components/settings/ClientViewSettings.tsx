import type { Settings } from "../../types";
import { useLocalization } from "../../localization/LocalizationContext";
import {
  CHORD_TRANSITION_STYLES,
  MAX_CHORD_TRANSITION_MINI_OPACITY,
  MAX_CHORD_TRANSITION_RECOMMENDATIONS,
  MAX_CHORD_TRANSITION_SECONDS,
  MAX_CHORD_TRANSITION_STEPS,
  MIN_CHORD_TRANSITION_MINI_OPACITY,
  normalizeChordTransitionSettings,
} from "../../../common/chord-transition-settings";
import {
  normalizeOptionsGripActiveOpacity,
  normalizeOptionsGripOpacity,
  normalizeOptionsPanelOpacity,
  OPTIONS_GRIP_OPACITY_MIN,
  OPTIONS_PANEL_OPACITY_MAX,
  OPTIONS_PANEL_OPACITY_MIN,
} from "../../shared/optionsPanelOpacity";
import "./ClientViewSettings.css";
type OpacityKey =
  | "clientViewOptionsBarOpacity"
  | "clientViewOptionsPanelOpacity"
  | "clientViewOptionsGripOpacity"
  | "clientViewOptionsGripActiveOpacity";
type OpacityLabel =
  | "SettingsClientViewOptionsBarOpacity"
  | "SettingsClientViewOptionsPanelOpacity"
  | "SettingsClientViewOptionsGripOpacity"
  | "SettingsClientViewOptionsGripActiveOpacity";
interface Props {
  settings: Settings;
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}
export default function ClientViewSettings({ settings, updateSetting }: Props) {
  const { t } = useLocalization();
  const transitions = settings.clientViewChordTransitions;
  const updateTransitions = (patch: Partial<typeof transitions>) =>
    updateSetting("clientViewChordTransitions", normalizeChordTransitionSettings({ ...transitions, ...patch }));
  // A percentage slider (whole percents); the grip's own ones (lower minimum) belong to the pull-down blind.
  const opacitySlider = (key: OpacityKey, label: OpacityLabel, normalize: (value: unknown) => number, blindOnly = false) => (
    <div className={`form-group mt-2${blindOnly ? " ms-4" : ""}`}>
      <label className="form-label mb-0" htmlFor={key}>
        {t(label)}: {settings[key]}%
      </label>
      <input
        id={key}
        type="range"
        className="form-range"
        min={blindOnly ? OPTIONS_GRIP_OPACITY_MIN : OPTIONS_PANEL_OPACITY_MIN}
        max={OPTIONS_PANEL_OPACITY_MAX}
        step={1}
        disabled={blindOnly && !settings.clientViewOptionsPullDown}
        value={settings[key]}
        onChange={(event) => updateSetting(key, normalize(event.target.valueAsNumber))}
      />
      <small className="form-text text-muted">{t(`${label}Description`)}</small>
    </div>
  );
  return (
    <div className="client-view-settings">
      <div className="form-group">
        <label htmlFor="automaticViewSwitch">{t("SettingsAutomaticViewSwitch")}</label>
        <select
          id="automaticViewSwitch"
          className="form-control"
          value={settings.automaticViewSwitch}
          onChange={(e) => updateSetting("automaticViewSwitch", e.target.value as Settings["automaticViewSwitch"])}
        >
          <option value="none">{t("SettingsAutomaticViewSwitchNone")}</option>
          <option value="portraitToClient">{t("SettingsAutomaticViewSwitchPortraitToClient")}</option>
          <option value="orientation">{t("SettingsAutomaticViewSwitchOrientation")}</option>
        </select>
        <small className="form-text text-muted">{t("SettingsAutomaticViewSwitchDescription")}</small>
      </div>
      <div className="form-group mt-2">
        <label className="d-flex align-items-center gap-2 mb-0" htmlFor="clientViewKeepOptionsOpenInLandscape">
          <input
            id="clientViewKeepOptionsOpenInLandscape"
            type="checkbox"
            checked={settings.clientViewKeepOptionsOpenInLandscape}
            onChange={(event) => updateSetting("clientViewKeepOptionsOpenInLandscape", event.target.checked)}
          />
          {t("SettingsClientViewKeepOptionsOpenInLandscape")}
        </label>
        <small className="form-text text-muted">{t("SettingsClientViewKeepOptionsOpenInLandscapeDescription")}</small>
      </div>
      <div className="form-group mt-2">
        <label className="d-flex align-items-center gap-2 mb-0" htmlFor="clientViewCloseOptionsOnPortrait">
          <input
            id="clientViewCloseOptionsOnPortrait"
            type="checkbox"
            checked={settings.clientViewCloseOptionsOnPortrait}
            onChange={(event) => updateSetting("clientViewCloseOptionsOnPortrait", event.target.checked)}
          />
          {t("SettingsClientViewCloseOptionsOnPortrait")}
        </label>
        <small className="form-text text-muted">{t("SettingsClientViewCloseOptionsOnPortraitDescription")}</small>
      </div>
      <div className="form-group mt-2">
        <label className="d-flex align-items-center gap-2 mb-0" htmlFor="clientViewOptionsPullDown">
          <input
            id="clientViewOptionsPullDown"
            type="checkbox"
            checked={settings.clientViewOptionsPullDown}
            onChange={(event) => updateSetting("clientViewOptionsPullDown", event.target.checked)}
          />
          {t("SettingsClientViewOptionsPullDown")}
        </label>
        <small className="form-text text-muted">{t("SettingsClientViewOptionsPullDownDescription")}</small>
      </div>
      {/* Only the pull-down blind has a grip and a button-rows-only state. */}
      <div className="form-group mt-2 ms-4">
        <label className="d-flex align-items-center gap-2 mb-0" htmlFor="clientViewOptionsGripOverToolbar">
          <input
            id="clientViewOptionsGripOverToolbar"
            type="checkbox"
            disabled={!settings.clientViewOptionsPullDown}
            checked={settings.clientViewOptionsGripOverToolbar}
            onChange={(event) => updateSetting("clientViewOptionsGripOverToolbar", event.target.checked)}
          />
          {t("SettingsClientViewOptionsGripOverToolbar")}
        </label>
        <small className="form-text text-muted">{t("SettingsClientViewOptionsGripOverToolbarDescription")}</small>
      </div>
      <div className="form-group mt-2 ms-4">
        <label className="d-flex align-items-center gap-2 mb-0" htmlFor="clientViewOptionsStripCoversSong">
          <input
            id="clientViewOptionsStripCoversSong"
            type="checkbox"
            disabled={!settings.clientViewOptionsPullDown}
            checked={settings.clientViewOptionsStripCoversSong}
            onChange={(event) => updateSetting("clientViewOptionsStripCoversSong", event.target.checked)}
          />
          {t("SettingsClientViewOptionsStripCoversSong")}
        </label>
        <small className="form-text text-muted">{t("SettingsClientViewOptionsStripCoversSongDescription")}</small>
      </div>
      {opacitySlider("clientViewOptionsGripOpacity", "SettingsClientViewOptionsGripOpacity", normalizeOptionsGripOpacity, true)}
      {opacitySlider("clientViewOptionsGripActiveOpacity", "SettingsClientViewOptionsGripActiveOpacity", normalizeOptionsGripActiveOpacity, true)}
      {opacitySlider("clientViewOptionsBarOpacity", "SettingsClientViewOptionsBarOpacity", normalizeOptionsPanelOpacity)}
      {opacitySlider("clientViewOptionsPanelOpacity", "SettingsClientViewOptionsPanelOpacity", normalizeOptionsPanelOpacity)}

      <hr />
      <label className="d-flex align-items-center gap-2 mb-2" data-settings-search-id="ChordTransitionsEnabled">
        <input type="checkbox" checked={transitions.enabled} onChange={(event) => updateTransitions({ enabled: event.target.checked })} />
        {t("ChordTransitionsEnabled")}
      </label>
      {transitions.enabled && (
        <div className="d-grid gap-2">
          <label className="d-flex align-items-center gap-2">
            <input type="checkbox" checked={transitions.autoClose} onChange={(event) => updateTransitions({ autoClose: event.target.checked })} />
            {t("ChordTransitionsAutoClose")}
          </label>
          {transitions.autoClose && (
            <label>
              {t("ChordTransitionsSeconds")}
              <input
                className="form-control"
                type="number"
                min={1}
                max={MAX_CHORD_TRANSITION_SECONDS}
                value={transitions.seconds}
                onChange={(event) => updateTransitions({ seconds: Math.min(MAX_CHORD_TRANSITION_SECONDS, Math.max(1, +event.target.value)) })}
              />
            </label>
          )}
          <div>
            <label className="d-flex align-items-center gap-2 mb-0" data-settings-search-id="ChordTransitionsMinimized">
              <input type="checkbox" checked={transitions.minimized} onChange={(event) => updateTransitions({ minimized: event.target.checked })} />
              {t("ChordTransitionsMinimized")}
            </label>
            <small className="form-text text-muted">{t("ChordTransitionsMinimizedDescription")}</small>
          </div>
          <div data-settings-search-id="ChordTransitionsMiniOpacity">
            <label className="form-label mb-0" htmlFor="chordTransitionsMiniOpacity">
              {t("ChordTransitionsMiniOpacity")}: {transitions.miniOpacity}%
            </label>
            <input
              id="chordTransitionsMiniOpacity"
              type="range"
              className="form-range"
              min={MIN_CHORD_TRANSITION_MINI_OPACITY}
              max={MAX_CHORD_TRANSITION_MINI_OPACITY}
              step={5}
              value={transitions.miniOpacity}
              onChange={(event) => updateTransitions({ miniOpacity: event.target.valueAsNumber })}
            />
            <small className="form-text text-muted">{t("ChordTransitionsMiniOpacityDescription")}</small>
          </div>
          <fieldset>
            <legend className="fs-6 mb-1">{t("ChordTransitionsStyles")}</legend>
            <div className="d-flex gap-3">
              {CHORD_TRANSITION_STYLES.map((style) => {
                const selected = transitions.styles.includes(style);
                return (
                  <label key={style} className="d-flex align-items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={selected && transitions.styles.length === 1}
                      onChange={() =>
                        updateTransitions({ styles: selected ? transitions.styles.filter((item) => item !== style) : [...transitions.styles, style] })
                      }
                    />
                    {t(style === "pop" ? "ChordTransitionsPop" : "ChordTransitionsCadential")}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="row g-2">
            <label className="col">
              {t("ChordTransitionsMinSteps")}
              <input
                className="form-control"
                type="number"
                min={0}
                max={transitions.maxSteps}
                value={transitions.minSteps}
                onChange={(event) => updateTransitions({ minSteps: Math.max(0, Math.min(transitions.maxSteps, +event.target.value)) })}
              />
            </label>
            <label className="col">
              {t("ChordTransitionsMaxSteps")}
              <input
                className="form-control"
                type="number"
                min={transitions.minSteps}
                max={MAX_CHORD_TRANSITION_STEPS}
                value={transitions.maxSteps}
                onChange={(event) =>
                  updateTransitions({ maxSteps: Math.max(transitions.minSteps, Math.min(MAX_CHORD_TRANSITION_STEPS, +event.target.value)) })
                }
              />
            </label>
          </div>
          <label>
            {t("ChordTransitionsMaxRecommendations")}
            <input
              className="form-control"
              type="number"
              min={1}
              max={MAX_CHORD_TRANSITION_RECOMMENDATIONS}
              step={1}
              value={transitions.maxRecommendations}
              onChange={(event) => updateTransitions({ maxRecommendations: event.target.valueAsNumber })}
            />
          </label>
          <label>
            {t("ChordTransitionsOrder")}
            <select
              className="form-control"
              value={transitions.order}
              onChange={(event) => updateTransitions({ order: event.target.value as typeof transitions.order })}
            >
              <option value="quality">{t("ChordTransitionsByQuality")}</option>
              <option value="steps">{t("ChordTransitionsBySteps")}</option>
            </select>
          </label>
          <label>
            {t("ChordTransitionsPlacement")}
            <select
              className="form-control"
              value={transitions.placement}
              onChange={(event) => updateTransitions({ placement: event.target.value as typeof transitions.placement })}
            >
              <option value="next">{t("ChordTransitionsNext")}</option>
              <option value="previous">{t("ChordTransitionsPrevious")}</option>
            </select>
          </label>
          <label>
            {t("ChordTransitionsCapo")}
            <select
              className="form-control"
              value={transitions.capo}
              onChange={(event) => updateTransitions({ capo: event.target.value as typeof transitions.capo })}
            >
              <option value="skip">{t("ChordTransitionsCapoSkip")}</option>
              <option value="none">{t("ChordTransitionsCapoIgnore")}</option>
              <option value="previous">{t("ChordTransitionsCapoPreviousSong")}</option>
              <option value="next">{t("ChordTransitionsCapoNextSong")}</option>
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
