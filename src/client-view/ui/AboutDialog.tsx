/**
 * AboutDialog — in-app About box for the client view.
 *
 * Mirrors the legacy praiseprojector.ts about box (app version + third-party
 * license references + a link to the project website) shown as a dismissible
 * modal, rather than navigating the user away to the website. Links are opened
 * through the host (device.openExternal) so native shells use the system browser.
 */

import { useEffect, useMemo, useState } from "react";
import { useClientViewStore } from "../controller/ClientViewContext";
import { getClientViewAboutLicenseSections, type LicenseSection } from "../../about-licenses";
import type { DeviceInfo } from "../api/ClientApi";
import { requestTutorialStart } from "../../tutorial/tutorialEvents";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { PRAISEPROJECTOR_WEBSITE_URL } from "../../../common/site-urls";
import { useBackLayer } from "../../utils/useBackLayer";

declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_SHOW_COMMIT__: boolean;

type DeviceInfoLine = { key: string; label: string; value: string };

function getDeviceInfoLines(info: DeviceInfo | null, t: (key: StringKey) => string): DeviceInfoLine[] {
  if (!info) return [];

  const lines: DeviceInfoLine[] = [];
  const { totalMemory, freeMemory } = info;
  const hasHostMemory = !!totalMemory && !!freeMemory;
  if (hasHostMemory) {
    const formatGb = (bytes: number) => (bytes / (1024 * 1024 * 1024)).toFixed(1).replace(/\.0+$/, "");
    lines.push({
      key: "freeMemory",
      label: t("CvFreeMemory"),
      value: `${formatGb(freeMemory)}/${formatGb(totalMemory)}G`,
    });
  }

  for (const [key, value] of Object.entries(info)) {
    if (typeof value === "string") {
      lines.push({ key, label: key.substring(0, 1).toUpperCase() + key.substring(1), value });
    }
  }

  if (!hasHostMemory && typeof info.deviceMemory === "number" && info.deviceMemory > 0) {
    lines.push({ key: "deviceMemory", label: t("CvDeviceMemory"), value: `${info.deviceMemory} GB` });
  }
  return lines;
}

export function AboutDialog() {
  const store = useClientViewStore();
  const { t } = useLocalization();
  useBackLayer(() => store.closeAbout());

  const version = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.0.0";
  const commit = typeof __APP_COMMIT__ !== "undefined" ? __APP_COMMIT__ : "";
  const showCommit = typeof __APP_SHOW_COMMIT__ !== "undefined" ? __APP_SHOW_COMMIT__ : false;
  const versionDisplay = showCommit && commit ? `${version} (${commit})` : version;
  const [hostSections, setHostSections] = useState<LicenseSection[]>([]);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const sections = useMemo(() => [...getClientViewAboutLicenseSections(), ...hostSections], [hostSections]);
  const [websiteSentenceBefore, websiteSentenceAfter = ""] = t("CvAboutMoreInfo").split("{link}");
  const deviceInfoLines = useMemo(() => getDeviceInfoLines(deviceInfo, t), [deviceInfo, t]);

  const openUrl = (url: string) => store.openExternalUrl(url);

  useEffect(() => {
    let cancelled = false;
    void store.getThirdPartyLicenseSections().then((sections) => {
      if (!cancelled) setHostSections(sections);
    });
    void store.getDeviceInfo().then((info) => {
      if (!cancelled) setDeviceInfo(info);
    });
    return () => {
      cancelled = true;
    };
  }, [store]);

  return (
    <div className="cv-modal-backdrop" onClick={() => store.closeAbout()}>
      <div className="cv-dialog cv-about-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="cv-dialog-head">
          <h2 className="cv-dialog-title">{t("CvAbout")}</h2>
          <button type="button" className="cv-dialog-x" aria-label={t("Close")} title={t("Close")} onClick={() => store.closeAbout()}>
            &times;
          </button>
        </div>

        <div className="cv-about-body">
          <p className="cv-about-version">
            {t("CvAppVersion")}: {versionDisplay}
          </p>

          <div className="cv-dialog-actions cv-about-tutorial-actions">
            <button type="button" className="cv-about-tutorial-button" onClick={() => requestTutorialStart("client")}>
              {t("TutorialStartupStart")}
            </button>
          </div>

          <p className="cv-about-section-title">{t("CvThirdPartyLicenses")}:</p>
          {sections.map((section) => (
            <div key={section.id} className="cv-about-section">
              <p className="cv-about-section-name">{section.title}:</p>
              <ul className="cv-about-list">
                {section.entries.map((entry) => (
                  <li key={entry.name}>
                    <button type="button" className="cv-about-link" onClick={() => openUrl(entry.url)}>
                      {entry.name}
                    </button>{" "}
                    (
                    <button type="button" className="cv-about-link" onClick={() => openUrl(entry.licenceUrl)}>
                      {entry.licence}
                    </button>
                    )
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <p className="cv-about-thanks">{t("CvAboutThanks")}</p>
          <p>
            {websiteSentenceBefore}
            <button type="button" className="cv-about-link" onClick={() => openUrl(PRAISEPROJECTOR_WEBSITE_URL)}>
              {t("CvAboutWebsite")}
            </button>
            {websiteSentenceAfter}
          </p>

          {deviceInfoLines.length > 0 && (
            <div className="cv-about-device-info">
              <p className="cv-about-section-title">{t("CvDeviceInfo")}:</p>
              {deviceInfoLines.map((line) => (
                <p key={line.key}>
                  {line.label}: {line.value}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
