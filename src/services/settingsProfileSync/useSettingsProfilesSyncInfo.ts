import { useEffect, useState } from "react";
import type { ProfileClientRight } from "../../../common/settings-profiles-sync";
import { SETTINGS_PROFILES_CHANGED_EVENT } from "../settingsProfiles";
import { readPersistedSettings } from "../settingsStore";
import {
  SETTINGS_PROFILES_SYNC_CHANGED_EVENT,
  connectedSettingsProfilesHost,
  hasLocalProfileChanges,
  isSettingsProfilesSyncEnabled,
} from "./clientSync";

export interface SettingsProfilesSyncInfo {
  /** The followed host that shares profiles or lets this device create them, with this device's rights; null when none. */
  host: { hostId: string; hostName: string; rights: ProfileClientRight[] } | null;
  /** The device level "synchronize with the host" setting. */
  enabled: boolean;
  showDisconnectedGuests: boolean;
  /** Whether a mirrored profile holds changes not on its host. */
  hasLocalChanges: (profileId: string) => boolean;
}

/** The client side synchronization state for the profile UIs; re-renders when it changes. */
export function useSettingsProfilesSyncInfo(): SettingsProfilesSyncInfo {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => setTick((tick) => tick + 1);
    const events = [SETTINGS_PROFILES_SYNC_CHANGED_EVENT, SETTINGS_PROFILES_CHANGED_EVENT, "pp-settings-changed", "storage"];
    for (const event of events) window.addEventListener(event, refresh);
    refresh();
    return () => {
      for (const event of events) window.removeEventListener(event, refresh);
    };
  }, []);
  return {
    host: connectedSettingsProfilesHost(),
    enabled: isSettingsProfilesSyncEnabled(),
    showDisconnectedGuests: readPersistedSettings().showDisconnectedGuestProfiles === true,
    hasLocalChanges: hasLocalProfileChanges,
  };
}
