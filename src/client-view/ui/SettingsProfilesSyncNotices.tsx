/**
 * Client view reactions to the settings profile synchronization:
 *  - the followed host shares profiles (once per connection): the tablet may have
 *    changed hands, so the profiles dialog opens to pick whose settings to use;
 *  - the host stopped sharing the active profile: it stays as a local copy, and a
 *    short notice says so.
 */

import { useEffect, useState } from "react";
import { useLocalization } from "../../localization/LocalizationContext";
import { readSettingsProfiles } from "../../services/settingsProfiles";
import {
  SETTINGS_PROFILES_HOST_JOINED_EVENT,
  SETTINGS_PROFILE_DETACHED_EVENT,
  type SettingsProfileDetachedDetail,
} from "../../services/settingsProfileSync/clientSync";
import { clientModalOpen } from "../controller/ClientViewStore";
import { useClientViewStore } from "../controller/ClientViewContext";

const NOTICE_MS = 6000;

export function SettingsProfilesSyncNotices() {
  const { t } = useLocalization();
  const store = useClientViewStore();
  const [detached, setDetached] = useState<{ hostName: string; seq: number } | null>(null);

  useEffect(() => {
    const onJoined = () => {
      if (readSettingsProfiles().profiles.length < 2 || clientModalOpen(store.getSnapshot())) return;
      store.openSettingsProfiles();
    };
    let seq = 0;
    const onDetached = (event: Event) => {
      const detail = (event as CustomEvent<SettingsProfileDetachedDetail>).detail;
      setDetached({ hostName: detail?.hostName ?? "", seq: ++seq });
    };
    window.addEventListener(SETTINGS_PROFILES_HOST_JOINED_EVENT, onJoined);
    window.addEventListener(SETTINGS_PROFILE_DETACHED_EVENT, onDetached);
    return () => {
      window.removeEventListener(SETTINGS_PROFILES_HOST_JOINED_EVENT, onJoined);
      window.removeEventListener(SETTINGS_PROFILE_DETACHED_EVENT, onDetached);
    };
  }, [store]);

  useEffect(() => {
    if (!detached) return;
    const timer = window.setTimeout(() => setDetached(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [detached]);

  if (!detached) return null;
  return (
    <div key={detached.seq} className="cv-profile-notice" role="status" onClick={() => setDetached(null)}>
      {t("SettingsProfileDetachedNotice").replace("{0}", detached.hostName)}
    </div>
  );
}
