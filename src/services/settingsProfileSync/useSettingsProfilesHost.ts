import { useEffect } from "react";
import { useLocalization } from "../../localization/LocalizationContext";
import { getWebServerInterface } from "../webServerBridge";
import {
  configureSettingsProfilesHost,
  getPublishedSettingsProfilesRev,
  startSettingsProfilesHost,
  subscribePublishedSettingsProfiles,
} from "./hostPublisher";

/**
 * Runs the host side of the settings profile synchronization in the full app:
 * publishes the shared profiles and announces their revision to the webserver
 * (HTTP followers). The PPD host reads the revision itself.
 */
export function useSettingsProfilesHost(): void {
  const { t } = useLocalization();

  useEffect(() => startSettingsProfilesHost(), []);

  useEffect(() => {
    configureSettingsProfilesHost({ defaultProfileName: t("SettingsProfileDefaultName") });
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    const hostDevice = typeof window !== "undefined" ? window.hostDevice : undefined;
    void Promise.resolve(hostDevice?.getName?.())
      .catch(() => "")
      .then((name) => {
        if (!cancelled && typeof name === "string" && name.trim()) configureSettingsProfilesHost({ hostName: name.trim() });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const webServer = getWebServerInterface();
    if (!webServer) return;
    const announce = (rev: string) => {
      void webServer.sync({ kind: "settingsProfilesRev", rev }).catch(() => undefined);
    };
    announce(getPublishedSettingsProfilesRev());
    return subscribePublishedSettingsProfiles(announce);
  }, []);
}
