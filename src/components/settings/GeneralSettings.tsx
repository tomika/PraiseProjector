import React from "react";
import { Settings } from "../../types";
import { useTheme, ThemeSetting } from "../../contexts/ThemeContext";
import { useLocalization, LanguageSetting } from "../../localization/LocalizationContext";
import { calculateAutoFontSize } from "../../hooks/useResponsiveFontSize";
import { requestTutorialStart } from "../../tutorial/tutorialEvents";
import { SONG_META_LAYOUT_CHOICES, type SongMetaLayout } from "../../shared/metaLayoutSetting";
import { normalizeInstructionsColourRailSide } from "../../../common/instructions-colour-rail-side";
import {
  normalizeTextColourContrast,
  TEXT_COLOUR_CONTRAST_MAX,
  TEXT_COLOUR_CONTRAST_MIN,
  TEXT_COLOUR_CONTRAST_STEP,
} from "../../../common/text-colour-contrast";
import { readableTextColour, textColourPalette } from "../../../chordpro/text-colour";
import "./GeneralSettings.css";
interface GeneralSettingsProps {
  settings: Settings;
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  /** The dialog edits an inactive settings profile: theme and language go to its draft, not to the live app. */
  editingOtherProfile?: boolean;
}

const GeneralSettings: React.FC<GeneralSettingsProps> = ({ settings, updateSetting, editingOtherProfile = false }) => {
  const theme = useTheme();
  const localization = useLocalization();
  const { t } = localization;
  const themeSetting = editingOtherProfile ? settings.theme : theme.themeSetting;
  const setThemeSetting = (value: ThemeSetting) => (editingOtherProfile ? updateSetting("theme", value) : theme.setThemeSetting(value));
  const languageSetting = editingOtherProfile ? settings.language : localization.languageSetting;
  const setLanguageSetting = (value: LanguageSetting) =>
    editingOtherProfile ? updateSetting("language", value) : localization.setLanguageSetting(value);
  const isManualFontSize = settings.fontSizeMode === "manual";
  const textColourContrast = normalizeTextColourContrast(settings.textColourContrast);
  const screenMajorSize = Math.max(window.screen.width || 0, window.screen.height || 0);
  const autoFontSizePreview =
    settings.fontSizeMode === "auto-resolution-dpi"
      ? calculateAutoFontSize(screenMajorSize, window.devicePixelRatio || 1, "auto-resolution-dpi")
      : calculateAutoFontSize(screenMajorSize, window.devicePixelRatio || 1, "auto-resolution");

  return (
    <div className="container-fluid general-settings-root">
      <div className="row">
        <div className="col-12">
          <div className="form-group">
            <label htmlFor="themeSelect">{t("Theme")}</label>
            <select id="themeSelect" className="form-control" value={themeSetting} onChange={(e) => setThemeSetting(e.target.value as ThemeSetting)}>
              <option value="auto">{t("ThemeAuto")}</option>
              <option value="light">{t("ThemeLight")}</option>
              <option value="dark">{t("ThemeDark")}</option>
            </select>
            <small className="form-text text-muted">{t("ThemeDescription")}</small>
          </div>
          <div className="form-group">
            <label htmlFor="languageSelect">{t("Language")}</label>
            <select
              id="languageSelect"
              className="form-control"
              value={languageSetting}
              onChange={(e) => setLanguageSetting(e.target.value as LanguageSetting)}
            >
              <option value="auto">{t("LanguageAuto")}</option>
              <option value="en">English</option>
              <option value="hu">Magyar</option>
            </select>
            <small className="form-text text-muted">{t("LanguageDescription")}</small>
          </div>
          <div className="form-check">
            <input
              className="form-check-input"
              type="checkbox"
              id="useFontAwesomeIcons"
              checked={settings.useFontAwesomeIcons}
              onChange={(e) => updateSetting("useFontAwesomeIcons", e.target.checked)}
            />
            <label className="form-check-label" htmlFor="useFontAwesomeIcons">
              {t("SettingsUseFontAwesomeIcons")}
            </label>
          </div>
          <div className="form-group">
            <label htmlFor="fontSizeMode">{t("SettingsUIFontSizeMode")}</label>
            <select
              id="fontSizeMode"
              className="form-control"
              value={settings.fontSizeMode}
              onChange={(e) => {
                const mode = e.target.value as Settings["fontSizeMode"];
                updateSetting("fontSizeMode", mode);
              }}
            >
              <option value="manual">{t("SettingsUIFontSizeModeManual")}</option>
              <option value="auto-resolution">{t("SettingsUIFontSizeModeAutoResolution")}</option>
              <option value="auto-resolution-dpi">{t("SettingsUIFontSizeModeAutoResolutionDpi")}</option>
            </select>
            <small className="form-text text-muted">{t("SettingsUIFontSizeModeDescription")}</small>
          </div>
          <div className={`form-group ${isManualFontSize ? "" : "disabled"}`}>
            <label htmlFor="baseFontSize">{t("SettingsUIFontSize")}</label>
            <select
              id="baseFontSize"
              className="form-control"
              value={isManualFontSize ? settings.baseFontSize : autoFontSizePreview}
              onChange={(e) => updateSetting("baseFontSize", parseInt(e.target.value))}
              disabled={!isManualFontSize}
            >
              <option value="10">{t("SettingsFontSizeExtraSmall")}</option>
              <option value="12">{t("SettingsFontSizeSmall")}</option>
              <option value="14">{t("SettingsFontSizeMedium")}</option>
              <option value="16">{t("SettingsFontSizeNormal")}</option>
              <option value="18">{t("SettingsFontSizeLarge")}</option>
              <option value="20">{t("SettingsFontSizeExtraLarge")}</option>
              <option value="22">{t("SettingsFontSizeXXLarge")}</option>
            </select>
            <small className="form-text text-muted">{t("SettingsUIFontSizeDescription")}</small>
          </div>
          <div className="form-group">
            <label htmlFor="editorChordSystem">{t("SettingsEditorChordSystem")}</label>
            <select
              id="editorChordSystem"
              className="form-control"
              value={settings.editorChordSystem}
              onChange={(e) => updateSetting("editorChordSystem", e.target.value === "S" ? "S" : "G")}
            >
              <option value="G">{t("SettingsChordSystemGerman")}</option>
              <option value="S">{t("SettingsChordSystemStandard")}</option>
            </select>
          </div>
          <div className="form-group" data-tutorial-id="settings-instructions-colour-rail-side">
            <label htmlFor="instructionsColourRailSide">{t("SettingsInstructionsColourRailSide")}</label>
            <select
              id="instructionsColourRailSide"
              className="form-control"
              value={settings.instructionsColourRailSide}
              onChange={(e) => updateSetting("instructionsColourRailSide", normalizeInstructionsColourRailSide(e.target.value))}
            >
              <option value="none">{t("SettingsInstructionsColourRailNone")}</option>
              <option value="left">{t("SettingsInstructionsColourRailLeft")}</option>
              <option value="right">{t("SettingsInstructionsColourRailRight")}</option>
            </select>
            <small className="form-text text-muted">{t("SettingsInstructionsColourRailSideDescription")}</small>
          </div>
          <div className="form-group" data-tutorial-id="settings-text-colour-contrast">
            <label htmlFor="textColourContrast">
              {t("SettingsTextColourContrast")}: {textColourContrast.toLocaleString(localization.language)}:1
            </label>
            <input
              id="textColourContrast"
              type="range"
              className="form-range"
              min={TEXT_COLOUR_CONTRAST_MIN}
              max={TEXT_COLOUR_CONTRAST_MAX}
              step={TEXT_COLOUR_CONTRAST_STEP}
              value={textColourContrast}
              onChange={(e) => updateSetting("textColourContrast", normalizeTextColourContrast(e.target.valueAsNumber))}
            />
            <div className="text-colour-contrast-preview" aria-hidden="true">
              {(["#000000", "#ffffff"] as const).map((background) => (
                <div key={background} className="text-colour-contrast-strip" style={{ backgroundColor: background }}>
                  {Object.entries(textColourPalette).map(([name, colour]) => (
                    <span key={name} style={{ color: readableTextColour(colour, background, background === "#000000", textColourContrast) }}>
                      Aa
                    </span>
                  ))}
                </div>
              ))}
            </div>
            <small className="form-text text-muted">{t("SettingsTextColourContrastDescription")}</small>
          </div>
          <div className="form-check">
            <input
              className="form-check-input"
              type="checkbox"
              id="keepAwake"
              checked={settings.keepAwake}
              onChange={(e) => updateSetting("keepAwake", e.target.checked)}
            />
            <label className="form-check-label" htmlFor="keepAwake">
              {t("SettingsKeepAwake")}
            </label>
          </div>
          {window.hostDevice && (
            <div className="form-check">
              <input
                className="form-check-input"
                type="checkbox"
                id="fullscreen"
                checked={settings.fullscreen}
                onChange={(e) => updateSetting("fullscreen", e.target.checked)}
              />
              <label className="form-check-label" htmlFor="fullscreen">
                {t("SettingsFullscreen")}
              </label>
            </div>
          )}
          <div className="form-check">
            <input
              className="form-check-input"
              type="checkbox"
              id="hideChordsInEditor"
              checked={settings.hideChordsInReadonlyEditor}
              onChange={(e) => updateSetting("hideChordsInReadonlyEditor", e.target.checked)}
            />
            <label className="form-check-label" htmlFor="hideChordsInEditor">
              {t("SettingsHideChordsInEditor")}
            </label>
          </div>
          <div className="form-group mt-2" data-tutorial-id="settings-readonly-meta-layout">
            <label htmlFor="metaLayoutInReadonlyEditor">{t("SettingsReadonlyMetaLayout")}</label>
            <select
              id="metaLayoutInReadonlyEditor"
              className="form-control"
              value={settings.metaLayoutInReadonlyEditor}
              onChange={(e) => updateSetting("metaLayoutInReadonlyEditor", e.target.value as SongMetaLayout)}
            >
              {SONG_META_LAYOUT_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {t(choice.label)}
                </option>
              ))}
            </select>
            <div className="form-check">
              <input
                className="form-check-input"
                type="checkbox"
                id="musicBesideTitleInReadonlyEditor"
                checked={settings.musicBesideTitleInReadonlyEditor}
                onChange={(e) => updateSetting("musicBesideTitleInReadonlyEditor", e.target.checked)}
              />
              <label className="form-check-label" htmlFor="musicBesideTitleInReadonlyEditor">
                {t("MetaMusicBesideTitle")}
              </label>
            </div>
            <div className="form-check">
              <input
                className="form-check-input"
                type="checkbox"
                id="hideMetaLabelsInReadonlyEditor"
                checked={settings.hideMetaLabelsInReadonlyEditor}
                onChange={(e) => updateSetting("hideMetaLabelsInReadonlyEditor", e.target.checked)}
              />
              <label className="form-check-label" htmlFor="hideMetaLabelsInReadonlyEditor">
                {t("MetaHideLabels")}
              </label>
            </div>
          </div>
          <div className="form-check">
            <input
              className="form-check-input"
              type="checkbox"
              id="showTooltips"
              checked={settings.showTooltips}
              onChange={(e) => updateSetting("showTooltips", e.target.checked)}
            />
            <label className="form-check-label" htmlFor="showTooltips">
              {t("SettingsShowTooltips")}
            </label>
          </div>
          <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
            <div className="form-check mb-0">
              <input
                id="suggestTutorialAtStartup"
                className="form-check-input"
                type="checkbox"
                checked={settings.suggestTutorialAtStartup ?? true}
                onChange={(event) => updateSetting("suggestTutorialAtStartup", event.target.checked)}
              />
              <label className="form-check-label" htmlFor="suggestTutorialAtStartup">
                {t("TutorialStartupSuggestCheckbox")}
              </label>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => requestTutorialStart("full")}>
              {t("TutorialStartupStart")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default GeneralSettings;
