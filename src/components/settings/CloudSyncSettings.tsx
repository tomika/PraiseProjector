import { useCallback, useEffect, useRef, useState } from "react";
import type { Settings } from "../../types";
import { useLocalization } from "../../localization/LocalizationContext";
import { useAuth } from "../../contexts/AuthContext";
import { useMessageBox } from "../../contexts/MessageBoxContext";
import { cloudApi } from "../../../common/cloudApi";
import { Database } from "../../../db-common/Database";
import { canOfferStorageConversion, requestStorageChoiceOnReload } from "../../services/storageRuntime";

/** Android pushes native events by calling this global directly. */
type GlobalWindowWithHandler = { handleDeviceMessage?: (raw: string) => void };

interface CloudSyncSettingsProps {
  settings: Settings;
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}

export default function CloudSyncSettings({ settings, updateSetting }: CloudSyncSettingsProps) {
  const { t } = useLocalization();
  const isElectronRuntime = !!window.electronAPI;
  const { token, isAuthenticated } = useAuth();
  const notificationHost = window.hostDevice;
  const canManageNotifications =
    typeof notificationHost?.enableNotification === "function" &&
    typeof notificationHost.isNotificationEnabled === "function" &&
    typeof notificationHost.disableNotification === "function" &&
    typeof notificationHost.retrievePreference === "function" &&
    typeof notificationHost.storePreference === "function";
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [canTestNotifications, setCanTestNotifications] = useState(false);
  const [notificationBusy, setNotificationBusy] = useState(canManageNotifications);
  const [notificationStatus, setNotificationStatus] = useState("");
  // Set while an explicit user-driven toggle is in flight, so an incidental
  // refresh cannot overwrite the optimistic state it is about to produce.
  const notificationOperationRef = useRef(false);

  const refreshNotificationState = useCallback(async () => {
    if (!canManageNotifications || !notificationHost || notificationOperationRef.current) return;
    try {
      const optedOut = (await Promise.resolve(notificationHost.retrievePreference!("notifsEnabled"))) === "false";
      const nativeEnabled = await Promise.resolve(notificationHost.isNotificationEnabled!());
      if (!notificationOperationRef.current) setNotificationsEnabled(!optedOut && nativeEnabled);
    } catch (error) {
      console.error("Notifications", "Failed to read native notification state", error);
    }
  }, [canManageNotifications, notificationHost]);

  useEffect(() => {
    if (!canManageNotifications) return;
    let active = true;
    void refreshNotificationState().then(() => {
      if (active) setNotificationBusy(false);
    });
    return () => {
      active = false;
    };
  }, [canManageNotifications, refreshNotificationState]);

  // The Android runtime-permission prompt is answered long after
  // enableNotification() returned, and the permission can also be revoked from
  // Android settings while the app sits in the background. Neither shows up in
  // the value the toggle optimistically stored, so re-read the native state on
  // the host's "notify" event and whenever the window comes back to the front.
  useEffect(() => {
    if (!canManageNotifications) return;
    let active = true;
    const refresh = () => {
      if (active) void refreshNotificationState();
    };
    const onVisibilityChange = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibilityChange);

    // Chain rather than replace: other modules install their own handler the
    // same way (see hostDevicePpd.initHostDevicePpd).
    const globalWin = window as unknown as GlobalWindowWithHandler;
    const previous = globalWin.handleDeviceMessage;
    const ourHandler = (raw: string) => {
      previous?.(raw);
      try {
        if ((JSON.parse(raw) as { op?: string })?.op === "notify") refresh();
      } catch {
        /* malformed payloads are intentionally ignored */
      }
    };
    globalWin.handleDeviceMessage = ourHandler;

    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (globalWin.handleDeviceMessage === ourHandler) globalWin.handleDeviceMessage = previous;
    };
  }, [canManageNotifications, refreshNotificationState]);

  useEffect(() => {
    let active = true;
    void Promise.resolve(notificationHost?.isDebugBuild?.())
      .then((isDebugBuild) => {
        if (active) setCanTestNotifications(isDebugBuild === true);
      })
      .catch(() => {
        if (active) setCanTestNotifications(false);
      });
    return () => {
      active = false;
    };
  }, [notificationHost]);

  const updateNotificationsEnabled = async (enabled: boolean) => {
    if (!canManageNotifications || !notificationHost || notificationBusy) return;
    notificationOperationRef.current = true;
    setNotificationBusy(true);
    setNotificationStatus("");
    try {
      if (enabled) {
        if (!token) return;
        // Publish the opt-in before native registration so a simultaneous
        // token refresh cannot observe the old opt-out and skip configuration.
        await Promise.resolve(notificationHost.storePreference!("notifsEnabled", "true"));
        const configured = await Promise.resolve(
          notificationHost.enableNotification!(token, "PraiseProjector", "PraiseProjector Notifications", 60, true)
        );
        if (!configured) await Promise.resolve(notificationHost.storePreference!("notifsEnabled", "false"));
        // Optimistic: with a permission prompt still open the native side cannot
        // report the outcome yet. The refresh effect above corrects this once the
        // user answers.
        setNotificationsEnabled(configured);
      } else {
        // Publish the opt-out first so no concurrent login/token refresh can
        // recreate the registration while native cleanup is running.
        await Promise.resolve(notificationHost.storePreference!("notifsEnabled", "false"));
        const disabled = await Promise.resolve(notificationHost.disableNotification!());
        if (!disabled) throw new Error("Native host rejected notification disable");
        setNotificationsEnabled(false);
      }
    } catch (error) {
      try {
        await Promise.resolve(notificationHost.storePreference!("notifsEnabled", enabled ? "false" : "true"));
      } catch {
        // Keep the original native operation error as the useful diagnostic.
      }
      console.error("Notifications", "Failed to update native notification state", error);
      setNotificationStatus(t("SettingsNotificationsFailed"));
    } finally {
      notificationOperationRef.current = false;
      setNotificationBusy(false);
    }
  };

  const sendTestNotification = async () => {
    setNotificationBusy(true);
    setNotificationStatus("");
    try {
      let result = await cloudApi.sendFcmTestNotification();
      if (result.attempted === 0 && token && notificationHost) {
        await Promise.resolve(notificationHost.enableNotification!(token, "PraiseProjector", "PraiseProjector Notifications", 60, false));
        for (let attempt = 0; attempt < 8 && result.attempted === 0; attempt += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 750));
          result = await cloudApi.sendFcmTestNotification();
        }
      }
      setNotificationStatus(result.sent > 0 ? t("SettingsNotificationTestSent") : t("SettingsNotificationTestUnavailable"));
    } catch (error) {
      console.error("Notifications", "FCM test request failed", error);
      setNotificationStatus(t("SettingsNotificationsFailed"));
    } finally {
      setNotificationBusy(false);
    }
  };

  // Electron that kept the old storage format can open the storage choice again.
  const { showConfirm } = useMessageBox();
  const [canConvertStorage, setCanConvertStorage] = useState(false);
  useEffect(() => {
    if (!isElectronRuntime) return;
    let cancelled = false;
    canOfferStorageConversion()
      .then((offer) => {
        if (!cancelled) setCanConvertStorage(offer);
      })
      .catch((error) => console.warn("Cannot read the storage format", error));
    return () => {
      cancelled = true;
    };
  }, [isElectronRuntime]);
  const openStorageChoice = () =>
    showConfirm(
      t("StorageConversionTitle"),
      t("StorageConversionRestart"),
      () => {
        void (async () => {
          // A save still running would be cut off by the reload; a failed one reports itself.
          await Database.getInstance().forceSaveAsync();
          if (requestStorageChoiceOnReload()) window.location.reload();
          else console.warn("Cannot request the storage choice for the next start");
        })().catch((error) => console.error("Storage choice reload", error));
      },
      undefined,
      { confirmText: t("StorageConversionRestartConfirm") }
    );

  return (
    <div className="container-fluid">
      <div className="form-group">
        <label htmlFor="serverPeekIntervalMinutes">{t("SettingsPeekIntervalMinutes")}</label>
        <input
          id="serverPeekIntervalMinutes"
          className="form-control"
          type="number"
          min={1}
          max={1440}
          step={1}
          value={settings.serverPeekIntervalMinutes}
          onChange={(e) => updateSetting("serverPeekIntervalMinutes", Math.max(1, parseInt(e.target.value || "0", 10) || 1))}
        />
        <small className="form-text text-muted">{t("SettingsPeekIntervalMinutesDescription")}</small>
      </div>
      <div className="form-check">
        <input
          className="form-check-input"
          type="checkbox"
          id="showHeldSongs"
          checked={settings.showHeldSongs}
          onChange={(e) => updateSetting("showHeldSongs", e.target.checked)}
        />
        <label className="form-check-label" htmlFor="showHeldSongs">
          {t("SettingsShowHeldSongs")}
        </label>
        <small className="form-text text-muted d-block">{t("SettingsShowHeldSongsDescription")}</small>
      </div>
      <div className="form-group">
        <label htmlFor="syncDeclineTimeoutMinutes">{t("SettingsSyncDeclineTimeoutMinutes")}</label>
        <input
          id="syncDeclineTimeoutMinutes"
          className="form-control"
          type="number"
          min={0}
          max={1440}
          step={1}
          value={settings.syncDeclineTimeoutMinutes}
          onChange={(e) => updateSetting("syncDeclineTimeoutMinutes", Math.max(0, Math.min(1440, parseInt(e.target.value || "0", 10) || 0)))}
        />
        <small className="form-text text-muted">{t("SettingsSyncDeclineTimeoutMinutesDescription")}</small>
      </div>
      <div className="form-check">
        <input
          className="form-check-input"
          type="checkbox"
          id="showCloudNetworkErrorToasts"
          checked={settings.showCloudNetworkErrorToasts}
          onChange={(e) => updateSetting("showCloudNetworkErrorToasts", e.target.checked)}
        />
        <label className="form-check-label" htmlFor="showCloudNetworkErrorToasts">
          {t("SettingsShowCloudNetworkErrorToasts")}
        </label>
      </div>
      {canManageNotifications && (
        <div className="form-group">
          <div className="form-check">
            <input
              className="form-check-input"
              type="checkbox"
              id="notificationsEnabled"
              checked={notificationsEnabled}
              disabled={notificationBusy || !isAuthenticated || !token}
              onChange={(event) => void updateNotificationsEnabled(event.target.checked)}
            />
            <label className="form-check-label" htmlFor="notificationsEnabled">
              {t("SettingsNotifications")}
            </label>
          </div>
          <small className="form-text text-muted">{t("SettingsNotificationsDescription")}</small>
          {canTestNotifications && notificationsEnabled && (
            <div className="mt-2">
              <button
                type="button"
                className="btn btn-outline-secondary btn-sm"
                disabled={notificationBusy}
                onClick={() => void sendTestNotification()}
              >
                {t("SettingsNotificationTest")}
              </button>
            </div>
          )}
          {notificationStatus && <small className="form-text text-muted">{notificationStatus}</small>}
        </div>
      )}
      {canConvertStorage && (
        <section className="mt-4">
          <h5>{t("SettingsLocalStorage")}</h5>
          <p className="mb-1">{t("StorageConversionAbout")}</p>
          <button type="button" className="btn btn-outline-primary btn-sm" onClick={openStorageChoice}>
            {t("StorageConversionOpen")}
          </button>
        </section>
      )}
    </div>
  );
}
