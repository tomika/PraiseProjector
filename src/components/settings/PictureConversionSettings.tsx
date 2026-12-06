import React, { useEffect, useState } from "react";
import { normalizePpConvUrl, PP_CONV_DEFAULT_URL } from "../../../common/pp-conv";
import { useMessageBox } from "../../contexts/MessageBoxContext";
import { usePpConvService } from "../../hooks/usePpConvService";
import { useLocalization } from "../../localization/LocalizationContext";
import { ppConvStatusText } from "../../services/ppConv/ppConvStatusText";
import { Settings } from "../../types";
import SongLanguageSelect from "../SongLanguageSelect";
import { frequentSongLanguagesOf } from "../../../common/song-language";
import PictureConversionInstaller from "./PictureConversionInstaller";

interface PictureConversionSettingsProps {
  settings: Settings;
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  isActive: boolean;
}

const CHECK_DELAY_MS = 600;

/** Settings → New songs and importing, including setup of the pp-conv service. */
const PictureConversionSettings: React.FC<PictureConversionSettingsProps> = ({ settings, updateSetting, isActive }) => {
  const { t } = useLocalization();
  const { showMessage } = useMessageBox();
  const [showToken, setShowToken] = useState(false);
  // The service is asked only after typing pauses.
  const [checked, setChecked] = useState({ url: settings.ppConvUrl, token: settings.ppConvToken });
  useEffect(() => {
    const timer = window.setTimeout(() => setChecked({ url: settings.ppConvUrl, token: settings.ppConvToken }), CHECK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [settings.ppConvUrl, settings.ppConvToken]);
  const { status, check } = usePpConvService(checked.url, checked.token, isActive);
  const baseUrl = normalizePpConvUrl(checked.url) ?? checked.url;
  const statusText = ppConvStatusText(status, t, baseUrl);
  const pageUrl = normalizePpConvUrl(settings.ppConvUrl);
  const viaBrowser = typeof window !== "undefined" && !window.electronAPI?.ppConv;
  const installer = typeof window !== "undefined" ? window.electronAPI?.ppConvInstaller : undefined;

  return (
    <div className="settings-page">
      <div className="song-language-settings-row">
        <label htmlFor="defaultSongLanguage">{t("DefaultSongLanguage")}</label>
        <SongLanguageSelect
          id="defaultSongLanguage"
          label={t("DefaultSongLanguage")}
          value={settings.defaultSongLanguage}
          frequent={frequentSongLanguagesOf(settings)}
          onChange={(value) => updateSetting("defaultSongLanguage", value)}
        />
      </div>
      <hr />
      <h5 data-settings-search-id="SettingsPicturePdfImport">{t("SettingsPicturePdfImport")}</h5>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
        <p className="text-muted small mb-0">{t("PpConvIntro")}</p>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => showMessage(t("PpConvInfoTitle"), t("PpConvInfo"))}>
          <i className="fa fa-info-circle me-1" aria-hidden="true" />
          {t("PpConvInfoButton")}
        </button>
      </div>

      <label htmlFor="ppConvUrl" className="mb-1">
        {t("PpConvUrl")}
      </label>
      <input
        type="url"
        className="form-control form-control-sm mb-1"
        id="ppConvUrl"
        placeholder={PP_CONV_DEFAULT_URL}
        spellCheck={false}
        autoComplete="off"
        value={settings.ppConvUrl}
        onChange={(event) => updateSetting("ppConvUrl", event.target.value)}
        onBlur={() => {
          const normalized = normalizePpConvUrl(settings.ppConvUrl);
          if (normalized && normalized !== settings.ppConvUrl) updateSetting("ppConvUrl", normalized);
        }}
      />
      <div className="text-muted small mb-3">{t("PpConvUrlHint")}</div>

      <label htmlFor="ppConvToken" className="mb-1">
        {t("PpConvToken")}
      </label>
      <div className="input-group input-group-sm mb-1">
        <input
          type={showToken ? "text" : "password"}
          className="form-control"
          id="ppConvToken"
          data-settings-search-private
          spellCheck={false}
          autoComplete="off"
          value={settings.ppConvToken}
          onChange={(event) => updateSetting("ppConvToken", event.target.value)}
        />
        <button className="btn btn-outline-secondary" type="button" onClick={() => setShowToken((shown) => !shown)}>
          {showToken ? t("McpHide") : t("McpShow")}
        </button>
      </div>
      <div className="text-muted small mb-3">{t("PpConvTokenHint")}</div>

      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm"
          disabled={status.state === "checking" || !settings.ppConvUrl.trim()}
          onClick={() => {
            setChecked({ url: settings.ppConvUrl, token: settings.ppConvToken });
            void check();
          }}
        >
          {t("PpConvCheck")}
        </button>
        {pageUrl && (
          <a className="btn btn-outline-secondary btn-sm" href={`${pageUrl}/`} target="_blank" rel="noreferrer">
            {t("PpConvOpenPage")}
          </a>
        )}
      </div>
      <div
        role="status"
        className={`small mb-3 ${statusText.tone === "danger" ? "text-danger" : statusText.tone === "success" ? "text-success" : "text-muted"}`}
      >
        {statusText.text}
      </div>

      <div className="text-muted small mb-2">{t("PpConvOpenPageHint")}</div>
      {viaBrowser && <div className="text-muted small">{t("PpConvBrowserHint")}</div>}

      {installer && (
        <PictureConversionInstaller
          installer={installer}
          isActive={isActive}
          autoStart={settings.ppConvAutoStart === true}
          onAutoStartChange={(enabled) => updateSetting("ppConvAutoStart", enabled)}
          onServiceReady={(url) => {
            // A new address is checked by its own client; the same one is asked again.
            const same = normalizePpConvUrl(settings.ppConvUrl) === url;
            if (!same) updateSetting("ppConvUrl", url);
            setChecked({ url, token: settings.ppConvToken });
            if (same) void check();
          }}
        />
      )}
    </div>
  );
};

export default PictureConversionSettings;
